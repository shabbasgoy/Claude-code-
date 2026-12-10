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
}

interface Reply {
  ok?: boolean;
  result?: unknown;
  error?: unknown;
}

/** Reads the socket one line at a time. */
function lineReader(socket: Socket): () => Promise<string> {
  let buffer = '';
  let waiting: { resolve: (line: string) => void; reject: (e: Error) => void } | undefined;
  let failure: Error | undefined;

  const pump = (): void => {
    if (!waiting) return;
    const nl = buffer.indexOf('\n');
    if (nl >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      const w = waiting;
      waiting = undefined;
      w.resolve(line);
    } else if (failure) {
      const w = waiting;
      waiting = undefined;
      w.reject(failure);
    }
  };
  // A long answer arrives in pieces, and a piece can end part-way through a letter.
  const decoder = new StringDecoder('utf8');
  socket.on('data', (chunk: Buffer) => {
    buffer += decoder.write(chunk);
    pump();
  });
  const fail = (e: Error): void => {
    failure ??= e;
    pump();
  };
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
  const readLine = lineReader(socket);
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
  launch: (executable: string, args: string[]) => void;
}

/** How long a MailCraft that was just started is given to come up before it may be started again. */
const STARTING_ALLOWANCE_MS = 20_000;

/**
 * Makes a way of starting a program that starts it once at a time. MailCraft takes some seconds
 * to come up, and until then looks exactly like a MailCraft that is not running; asked again in
 * that time (another click, another choice of the Mail tab), this starts nothing. It starts the
 * program again once the one it started has ended, or has had its time to come up.
 */
export function startOnce(
  start: (executable: string, args: string[]) => { ended: (then: () => void) => void },
  now: () => number,
  allowanceMs = STARTING_ALLOWANCE_MS,
): (executable: string, args: string[]) => void {
  let comingUp: { since: number } | undefined;
  return (executable, args) => {
    if (comingUp && now() - comingUp.since < allowanceMs) return;
    const mine = { since: now() };
    comingUp = mine;
    start(executable, args).ended(() => {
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
      deps.launch(candidate, ['--control', String(deps.port)]);
      return { state: 'started', executable: candidate };
    }
  }
  return { state: 'not-found', looked: [...deps.candidates] };
}
