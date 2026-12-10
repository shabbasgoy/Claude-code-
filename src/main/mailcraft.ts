/**
 * Starting MailCraft and talking to its control port.
 *
 * MailCraft is a separate native program. Started with `--control <port>` it listens on
 * 127.0.0.1 and takes one JSON object per line, each answered with one line. Every request
 * carries a key that MailCraft writes to a file in its settings folder while it runs.
 * See docs/control-protocol.md in github.com/UCSLabs/mailcraft.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createConnection, type Socket } from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import nodePath from 'node:path';

export const DEFAULT_CONTROL_PORT = 7991;

type Env = Record<string, string | undefined>;

function pathFor(platform: NodeJS.Platform): typeof nodePath.posix {
  return platform === 'win32' ? nodePath.win32 : nodePath.posix;
}

/**
 * The folder MailCraft keeps its preferences and its control key in.
 * SLINGIN_HUB_MAILCRAFT_SETTINGS names it outright, for a MailCraft that keeps them somewhere else.
 */
export function settingsDir(platform: NodeJS.Platform, env: Env, home: string): string {
  if (env.SLINGIN_HUB_MAILCRAFT_SETTINGS) return env.SLINGIN_HUB_MAILCRAFT_SETTINGS;
  const p = pathFor(platform);
  if (platform === 'win32') return p.join(env.APPDATA ?? p.join(home, 'AppData', 'Roaming'), 'MailCraft');
  if (platform === 'darwin') return p.join(home, 'Library', 'Application Support', 'MailCraft');
  return p.join(env.XDG_CONFIG_HOME ?? p.join(home, '.config'), 'mailcraft');
}

export function controlKeyPath(dir: string, port: number, platform: NodeJS.Platform): string {
  return pathFor(platform).join(dir, `control-key.local-${port}`);
}

/** Where MailCraft's program file may be, most likely first. `mailcraft` alone means "on the PATH". */
export function executableCandidates(platform: NodeJS.Platform, env: Env): string[] {
  const p = pathFor(platform);
  const found: string[] = [];
  if (env.SLINGIN_HUB_MAILCRAFT) found.push(env.SLINGIN_HUB_MAILCRAFT);
  if (platform === 'win32') {
    for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && p.join(env.LOCALAPPDATA, 'Programs')]) {
      if (root) found.push(p.join(root, 'MailCraft', 'mailcraft.exe'));
    }
  } else if (platform === 'darwin') {
    found.push('/Applications/MailCraft.app/Contents/MacOS/MailCraft');
    if (env.HOME) found.push(p.join(env.HOME, 'Applications', 'MailCraft.app', 'Contents', 'MacOS', 'MailCraft'));
  } else {
    found.push('/usr/bin/mailcraft', '/usr/local/bin/mailcraft');
    if (env.HOME) found.push(p.join(env.HOME, '.local', 'bin', 'mailcraft'));
  }
  return [...new Set(found)];
}

export class ControlError extends Error {
  override name = 'ControlError';
}

/** Nothing answered on the control port at all: MailCraft is closed, or was started without the port. */
export class NotRunningError extends ControlError {
  override name = 'NotRunningError';
}

export interface ControlCall {
  port: number;
  key: string;
  method: string;
  params?: Record<string, unknown>;
  timeoutMs?: number;
  /** The most the hub will read back over one connection, in bytes. */
  maxAnswerBytes?: number;
}

/**
 * MailCraft's longest answers (ten thousand list rows, or one large email) are a few megabytes.
 * Whatever is on the port is read before it has proved anything, so there has to be an end to it.
 */
const LONGEST_ANSWER_BYTES = 64 * 1024 * 1024;

interface Reply {
  ok?: boolean;
  result?: unknown;
  error?: unknown;
}

/** Reads the socket one line at a time, and gives up once more than `longest` bytes have come. */
function lineReader(socket: Socket, longest: number): () => Promise<string> {
  /** Whole lines that have arrived and not yet been asked for. */
  const lines: string[] = [];
  /** The pieces so far of the line still arriving. */
  let pieces: string[] = [];
  let received = 0;
  let waiting: { resolve: (line: string) => void; reject: (e: Error) => void } | undefined;
  let failure: Error | undefined;

  const pump = (): void => {
    if (!waiting) return;
    const line = lines.shift();
    if (line !== undefined) {
      const w = waiting;
      waiting = undefined;
      w.resolve(line);
    } else if (failure) {
      const w = waiting;
      waiting = undefined;
      w.reject(failure);
    }
  };
  const fail = (e: Error): void => {
    failure ??= e;
    pump();
  };
  // A long answer arrives in pieces, and a piece can end part-way through a letter.
  const decoder = new StringDecoder('utf8');
  socket.on('data', (chunk: Buffer) => {
    if (failure) return;
    received += chunk.length;
    if (received > longest) {
      pieces = [];
      fail(new ControlError('MailCraft sent a longer answer than the hub will read'));
      socket.destroy();
      return;
    }
    let text = decoder.write(chunk);
    for (let nl = text.indexOf('\n'); nl >= 0; nl = text.indexOf('\n')) {
      pieces.push(text.slice(0, nl));
      lines.push(pieces.join(''));
      pieces = [];
      text = text.slice(nl + 1);
    }
    if (text) pieces.push(text);
    pump();
  });
  socket.on('error', (e: NodeJS.ErrnoException) => {
    const message = `MailCraft's control port: ${e.message}`;
    fail(e.code === 'ECONNREFUSED' ? new NotRunningError(message) : new ControlError(message));
  });
  socket.on('close', () => fail(new ControlError('MailCraft closed the connection')));

  return () =>
    new Promise<string>((resolve, reject) => {
      waiting = { resolve, reject };
      pump();
    });
}

function parseReply(line: string): Reply {
  let reply: unknown;
  try {
    reply = JSON.parse(line);
  } catch {
    reply = undefined;
  }
  if (typeof reply !== 'object' || reply === null) throw new ControlError('MailCraft sent an answer that could not be read');
  return reply as Reply;
}

/**
 * Sends one request to a running MailCraft and gives back its result.
 * The program on the port must first prove it holds the key; the key is sent only after that.
 */
export async function callControl(call: ControlCall): Promise<unknown> {
  const socket = createConnection({ host: '127.0.0.1', port: call.port });
  const timeoutMs = call.timeoutMs ?? 5000;
  const timer = setTimeout(() => socket.destroy(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
  const readLine = lineReader(socket, call.maxAnswerBytes ?? LONGEST_ANSWER_BYTES);
  try {
    const nonce = randomBytes(32).toString('hex');
    socket.write(`${JSON.stringify({ id: 0, method: 'auth.challenge', params: { nonce } })}\n`);
    const challenge = parseReply(await readLine());
    const proof = (challenge.result as { proof?: unknown } | undefined)?.proof;
    const expected = createHmac('sha256', call.key).update(`mailcraft-control-v1 ${nonce}`).digest();
    const given = typeof proof === 'string' && /^[0-9a-f]+$/i.test(proof) ? Buffer.from(proof, 'hex') : Buffer.alloc(0);
    if (challenge.ok !== true || given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new ControlError('The program on MailCraft’s control port could not prove it is MailCraft');
    }

    socket.write(`${JSON.stringify({ id: 1, key: call.key, method: call.method, params: call.params ?? {} })}\n`);
    const reply = parseReply(await readLine());
    if (reply.ok !== true) throw new ControlError(typeof reply.error === 'string' ? reply.error : 'MailCraft refused the request');
    return reply.result;
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}

export type OpenResult =
  | { state: 'focused' }
  | { state: 'started'; executable: string }
  | { state: 'not-found'; looked: string[] };

export interface OpenDeps {
  port: number;
  /** The control key of a running MailCraft, or null when there is no key file. */
  readKey: () => Promise<string | null>;
  candidates: readonly string[];
  exists: (path: string) => Promise<boolean>;
  /** Starts the program with these arguments and these settings added to its environment. */
  launch: (executable: string, args: string[], env: Record<string, string>) => void;
}

/**
 * Settings MailCraft is started with. This one makes its control port take every request as an
 * assistant's: reading, selecting and marking read (all the hub does) go ahead, while sending,
 * deleting, saving to a file and the like are put to the owner in MailCraft's own window. So a
 * program that got hold of the key file cannot do those behind the owner's back. It is a setting
 * rather than a flag so that a MailCraft too old to know it starts as before.
 */
const START_SETTINGS = { MAILCRAFT_CONTROL_AGENTS_ONLY: '1' } as const;

/** How long a MailCraft that was just started is given to come up before it may be started again. */
const STARTING_ALLOWANCE_MS = 20_000;

/**
 * Makes a way of starting a program that starts it once at a time. MailCraft takes some seconds
 * to come up, and until then looks exactly like a MailCraft that is not running; asked again in
 * that time (another click, another choice of the Mail tab), this starts nothing. It starts the
 * program again once the one it started has ended, or has had its time to come up.
 */
export function startOnce(
  start: (executable: string, args: string[], env: Record<string, string>) => { ended: (then: () => void) => void },
  now: () => number,
  allowanceMs = STARTING_ALLOWANCE_MS,
): (executable: string, args: string[], env: Record<string, string>) => void {
  let comingUp: { since: number } | undefined;
  return (executable, args, env) => {
    if (comingUp && now() - comingUp.since < allowanceMs) return;
    const mine = { since: now() };
    comingUp = mine;
    start(executable, args, env).ended(() => {
      if (comingUp === mine) comingUp = undefined;
    });
  };
}

/** Brings MailCraft's window forward, starting the program first when it is not running. */
export async function openMailcraft(deps: OpenDeps): Promise<OpenResult> {
  const key = await deps.readKey();
  if (key) {
    try {
      await callControl({ port: deps.port, key, method: 'ui.focus', timeoutMs: 2000 });
      return { state: 'focused' };
    } catch {
      // Not running on this port (a key file can be left behind after a crash): start it below.
    }
  }
  for (const candidate of deps.candidates) {
    if (await deps.exists(candidate)) {
      deps.launch(candidate, ['--control', String(deps.port)], { ...START_SETTINGS });
      return { state: 'started', executable: candidate };
    }
  }
  return { state: 'not-found', looked: [...deps.candidates] };
}
