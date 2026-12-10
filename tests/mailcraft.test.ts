import { createHmac } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';
import {
  ControlError,
  DEFAULT_CONTROL_PORT,
  NotRunningError,
  callControl,
  controlKeyPath,
  executableCandidates,
  openMailcraft,
  settingsDir,
  startOnce,
} from '../src/main/mailcraft';

describe('settingsDir', () => {
  test('on Windows it is MailCraft under the roaming app data folder', () => {
    expect(settingsDir('win32', { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'C:\\Users\\me')).toBe(
      'C:\\Users\\me\\AppData\\Roaming\\MailCraft',
    );
  });
  test('on macOS it is MailCraft under Application Support', () => {
    expect(settingsDir('darwin', {}, '/Users/me')).toBe('/Users/me/Library/Application Support/MailCraft');
  });
  test('on Linux it is mailcraft under the config folder', () => {
    expect(settingsDir('linux', {}, '/home/me')).toBe('/home/me/.config/mailcraft');
  });
  test('on Linux it follows XDG_CONFIG_HOME when that is set', () => {
    expect(settingsDir('linux', { XDG_CONFIG_HOME: '/cfg' }, '/home/me')).toBe('/cfg/mailcraft');
  });
  test.each(['darwin', 'linux', 'win32'] as const)(
    'on %s a folder named in SLINGIN_HUB_MAILCRAFT_SETTINGS is used as it is',
    (platform) => {
      const env = { SLINGIN_HUB_MAILCRAFT_SETTINGS: '/elsewhere/mc', XDG_CONFIG_HOME: '/cfg', APPDATA: 'C:\\Roaming' };
      expect(settingsDir(platform, env, '/home/me')).toBe('/elsewhere/mc');
    },
  );
  test('an empty SLINGIN_HUB_MAILCRAFT_SETTINGS is ignored', () => {
    expect(settingsDir('darwin', { SLINGIN_HUB_MAILCRAFT_SETTINGS: '' }, '/Users/me')).toBe(
      '/Users/me/Library/Application Support/MailCraft',
    );
  });
});

test('the key file is named after the port', () => {
  expect(controlKeyPath('/home/me/.config/mailcraft', 7991, 'linux')).toBe(
    '/home/me/.config/mailcraft/control-key.local-7991',
  );
});

describe('executableCandidates', () => {
  test('on Windows it looks in Program Files', () => {
    expect(executableCandidates('win32', { ProgramFiles: 'C:\\Program Files' })).toContain(
      'C:\\Program Files\\MailCraft\\mailcraft.exe',
    );
  });
  test('on macOS it looks in Applications', () => {
    expect(executableCandidates('darwin', {})).toContain('/Applications/MailCraft.app/Contents/MacOS/MailCraft');
  });
  test('a path the owner set comes first', () => {
    expect(executableCandidates('darwin', { SLINGIN_HUB_MAILCRAFT: '/opt/mc' })[0]).toBe('/opt/mc');
  });
});

/** A stand-in for MailCraft's control port: real sockets, the documented line protocol. */
interface Fake {
  port: number;
  received: Array<Record<string, unknown>>;
  close(): Promise<void>;
}

const KEY = 'a'.repeat(64);

function proofFor(key: string, nonce: string): string {
  return createHmac('sha256', key).update(`mailcraft-control-v1 ${nonce}`).digest('hex');
}

async function fakeMailcraft(
  opts: {
    proofKey?: string;
    reply?: (req: Record<string, unknown>) => object;
    /** The exact text to send back when asked for proof, in place of an honest answer. */
    answerChallenge?: (nonce: string) => string;
    /** How an honest answer is put on the wire, in place of sending it whole. */
    write?: (socket: Socket, text: string) => void;
  } = {},
): Promise<Fake> {
  const received: Array<Record<string, unknown>> = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        const req = JSON.parse(line) as Record<string, unknown>;
        received.push(req);
        let res: object;
        if (req.method === 'auth.challenge') {
          const nonce = (req.params as { nonce: string }).nonce;
          if (opts.answerChallenge) {
            socket.write(opts.answerChallenge(nonce));
            continue;
          }
          res = { id: req.id, ok: true, result: { proof: proofFor(opts.proofKey ?? KEY, nonce) } };
        } else if (req.key !== KEY) {
          res = { id: req.id, ok: false, error: 'unauthorized' };
        } else {
          res = opts.reply ? { id: req.id, ...opts.reply(req) } : { id: req.id, ok: true, result: {} };
        }
        const text = `${JSON.stringify(res)}\n`;
        if (opts.write) opts.write(socket, text);
        else socket.write(text);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return {
    port: address.port,
    received,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}

let fake: Fake | undefined;
afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

describe('callControl', () => {
  test('returns the result of a command MailCraft accepted', async () => {
    fake = await fakeMailcraft({ reply: () => ({ ok: true, result: { mailbox: 'open' } }) });
    await expect(callControl({ port: fake.port, key: KEY, method: 'app.status' })).resolves.toEqual({ mailbox: 'open' });
  });

  test('sends the method, its parameters and the key', async () => {
    fake = await fakeMailcraft();
    await callControl({ port: fake.port, key: KEY, method: 'ui.resize', params: { width: 800, height: 600 } });
    expect(fake.received.at(-1)).toMatchObject({ method: 'ui.resize', params: { width: 800, height: 600 }, key: KEY });
  });

  test('fails with MailCraft’s own message when a command is refused', async () => {
    fake = await fakeMailcraft({ reply: () => ({ ok: false, error: 'the mailbox is still opening' }) });
    await expect(callControl({ port: fake.port, key: KEY, method: 'ui.focus' })).rejects.toThrow(
      'the mailbox is still opening',
    );
  });

  test('never sends the key to a program that cannot prove it is MailCraft', async () => {
    fake = await fakeMailcraft({ proofKey: 'b'.repeat(64) });
    await expect(callControl({ port: fake.port, key: KEY, method: 'ui.focus' })).rejects.toBeInstanceOf(ControlError);
    expect(JSON.stringify(fake.received)).not.toContain(KEY);
  });

  test('fails when nothing is listening on the port', async () => {
    const gone = await fakeMailcraft();
    const port = gone.port;
    await gone.close();
    await expect(callControl({ port, key: KEY, method: 'ui.focus' })).rejects.toBeInstanceOf(ControlError);
  });

  test('says MailCraft is not running when nothing is listening on the port', async () => {
    const gone = await fakeMailcraft();
    const port = gone.port;
    await gone.close();
    await expect(callControl({ port, key: KEY, method: 'ui.focus' })).rejects.toBeInstanceOf(NotRunningError);
  });

  test('does not take a refused command for MailCraft being closed', async () => {
    fake = await fakeMailcraft({ reply: () => ({ ok: false, error: 'unknown command `nope`' }) });
    const failure = await callControl({ port: fake.port, key: KEY, method: 'nope' }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ControlError);
    expect(failure).not.toBeInstanceOf(NotRunningError);
  });
});

describe('openMailcraft', () => {
  test('brings MailCraft forward when it is already running', async () => {
    fake = await fakeMailcraft();
    const started: string[] = [];
    const result = await openMailcraft({
      port: fake.port,
      readKey: async () => KEY,
      candidates: ['/opt/mailcraft'],
      exists: async () => true,
      launch: (exe) => void started.push(exe),
    });
    expect(result).toEqual({ state: 'focused' });
    expect(fake.received.at(-1)).toMatchObject({ method: 'ui.focus' });
    expect(started).toEqual([]);
  });

  test('starts MailCraft with its control port when it is not running', async () => {
    const started: Array<{ exe: string; args: string[] }> = [];
    const result = await openMailcraft({
      port: 1,
      readKey: async () => null,
      candidates: ['/missing/mailcraft', '/opt/mailcraft'],
      exists: async (p) => p === '/opt/mailcraft',
      launch: (exe, args) => void started.push({ exe, args }),
    });
    expect(result).toEqual({ state: 'started', executable: '/opt/mailcraft' });
    expect(started).toEqual([{ exe: '/opt/mailcraft', args: ['--control', '1'] }]);
  });

  test('starts it so that nothing is sent, deleted or saved through that port without the owner being asked', async () => {
    const settings: Array<Record<string, string>> = [];
    await openMailcraft({
      port: 1,
      readKey: async () => null,
      candidates: ['/opt/mailcraft'],
      exists: async () => true,
      launch: (_exe, _args, env) => void settings.push(env),
    });
    // MailCraft's own setting for a control port that takes requests only as an assistant's:
    // reading is free, anything that changes or sends is put to the owner in MailCraft's window.
    // It is given as a setting, not a flag, so a MailCraft too old to know it still starts.
    expect(settings).toEqual([{ MAILCRAFT_CONTROL_AGENTS_ONLY: '1' }]);
  });

  test('says where it looked when MailCraft is not installed', async () => {
    const result = await openMailcraft({
      port: 1,
      readKey: async () => null,
      candidates: ['/a', '/b'],
      exists: async () => false,
      launch: () => {
        throw new Error('must not launch');
      },
    });
    expect(result).toEqual({ state: 'not-found', looked: ['/a', '/b'] });
  });

  test('starts MailCraft when a key file is left over but nothing answers', async () => {
    const started: string[] = [];
    const gone = await fakeMailcraft();
    const port = gone.port;
    await gone.close();
    const result = await openMailcraft({
      port,
      readKey: async () => KEY,
      candidates: ['/opt/mailcraft'],
      exists: async () => true,
      launch: (exe) => void started.push(exe),
    });
    expect(result.state).toBe('started');
    expect(started).toEqual(['/opt/mailcraft']);
  });
});

describe('callControl, line by line', () => {
  const line = (reply: object): string => `${JSON.stringify(reply)}\n`;
  const nonceOf = (request: Record<string, unknown> | undefined): string => (request?.params as { nonce: string }).nonce;

  test('first asks for proof, with a fresh random number each time, and only then sends the request', async () => {
    fake = await fakeMailcraft();
    await callControl({ port: fake.port, key: KEY, method: 'app.status' });
    await callControl({ port: fake.port, key: KEY, method: 'app.status' });
    const [first, second, third] = fake.received;
    expect(first).toMatchObject({ id: 0, method: 'auth.challenge' });
    expect(first).not.toHaveProperty('key');
    expect(second).toEqual({ id: 1, key: KEY, method: 'app.status', params: {} });
    expect(nonceOf(first)).toMatch(/^[0-9a-f]{64}$/);
    expect(nonceOf(third)).toMatch(/^[0-9a-f]{64}$/);
    expect(nonceOf(third)).not.toBe(nonceOf(first));
  });

  test('reads two answers that arrive in one piece', async () => {
    fake = await fakeMailcraft({
      answerChallenge: (nonce) =>
        line({ id: 0, ok: true, result: { proof: proofFor(KEY, nonce) } }) + line({ id: 1, ok: true, result: { mailbox: 'open' } }),
    });
    await expect(callControl({ port: fake.port, key: KEY, method: 'app.status' })).resolves.toEqual({ mailbox: 'open' });
  });

  test('takes an empty line for an answer it cannot read, rather than wait for a better one', async () => {
    fake = await fakeMailcraft({ answerChallenge: () => '\n' });
    await expect(callControl({ port: fake.port, key: KEY, method: 'app.status', timeoutMs: 400 })).rejects.toThrow(
      'MailCraft sent an answer that could not be read',
    );
  });

  test.each([
    ['is not text', 1234],
    ['is the wrong length', 'abcd'],
    ['is not written in hexadecimal', 'z'.repeat(64)],
    ['is missing', undefined],
  ])('refuses a proof that %s, and keeps the key to itself', async (_what, proof) => {
    fake = await fakeMailcraft({ answerChallenge: () => line({ id: 0, ok: true, result: { proof } }) });
    const failure = await callControl({ port: fake.port, key: KEY, method: 'app.status' }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ControlError);
    expect((failure as Error).message).toContain('could not prove it is MailCraft');
    expect(JSON.stringify(fake.received)).not.toContain(KEY);
  });

  test('refuses a right proof that comes marked as a failure', async () => {
    fake = await fakeMailcraft({
      answerChallenge: (nonce) => line({ id: 0, ok: false, result: { proof: proofFor(KEY, nonce) } }),
    });
    await expect(callControl({ port: fake.port, key: KEY, method: 'app.status' })).rejects.toThrow(
      'could not prove it is MailCraft',
    );
    expect(JSON.stringify(fake.received)).not.toContain(KEY);
  });
});

test('MailCraft is looked for on port 7991 unless the owner names another', () => {
  expect(DEFAULT_CONTROL_PORT).toBe(7991);
});

describe('callControl, when an answer arrives in pieces', () => {
  /** Sends a line in two parts, cut one byte into its first letter that takes more than one byte. */
  const cutInsideALetter = (socket: Socket, text: string): void => {
    const bytes = Buffer.from(text, 'utf8');
    const cut = bytes.findIndex((byte) => byte >= 0xc0) + 1;
    if (cut === 0) {
      socket.write(bytes);
      return;
    }
    socket.write(bytes.subarray(0, cut));
    setTimeout(() => socket.write(bytes.subarray(cut)), 40);
  };

  test.each([
    ['the dash in an order’s subject', 'NEW ORDER SL-1000 — $110.00 — John Sample'],
    ['an accented letter in a customer’s name', 'Quote request: Zoë Example (2 items)'],
  ])('puts %s back together when it is split between two pieces', async (_what, subject) => {
    fake = await fakeMailcraft({ reply: () => ({ ok: true, result: { subject } }), write: cutInsideALetter });
    await expect(callControl({ port: fake.port, key: KEY, method: 'mail.get' })).resolves.toEqual({ subject });
  });

  test('takes an answer that is not an object for one it cannot read', async () => {
    fake = await fakeMailcraft({ answerChallenge: () => 'null\n' });
    const failure = await callControl({ port: fake.port, key: KEY, method: 'app.status' }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ControlError);
    expect((failure as Error).message).toBe('MailCraft sent an answer that could not be read');
  });
});

// Anything can be listening on the port when MailCraft is not, and the hub reads what it sends
// before that program has proved anything. Unbounded, a few seconds of it fills the hub's memory.
describe('callControl, when far too much comes back', () => {
  const TOO_LONG = 'MailCraft sent a longer answer than the hub will read';

  test('gives up on a proof that never ends, without waiting for the time limit', async () => {
    fake = await fakeMailcraft({ answerChallenge: () => 'x'.repeat(5_000) });
    const started = Date.now();
    const failure = await callControl({ port: fake.port, key: KEY, method: 'app.status', timeoutMs: 3_000, maxAnswerBytes: 1_000 }).catch(
      (e: unknown) => e,
    );
    expect(failure).toBeInstanceOf(ControlError);
    expect((failure as Error).message).toBe(TOO_LONG);
    expect(Date.now() - started).toBeLessThan(1_500);
    // The key is only ever sent after the proof.
    expect(fake.received.some((request) => 'key' in request)).toBe(false);
  });

  test('gives up on an answer that is longer than it will read', async () => {
    fake = await fakeMailcraft({ reply: () => ({ ok: true, result: { text: 'x'.repeat(5_000) } }) });
    const failure = await callControl({ port: fake.port, key: KEY, method: 'mail.get', maxAnswerBytes: 1_000 }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ControlError);
    expect((failure as Error).message).toBe(TOO_LONG);
  });

  test('counts the proof and the answer together', async () => {
    // The proof line is about 100 bytes, so 600 more is within 1,000 and 950 more is not.
    fake = await fakeMailcraft({ reply: (request) => ({ ok: true, result: { text: 'x'.repeat((request.params as { size: number }).size) } }) });
    const ask = (size: number): Promise<unknown> =>
      callControl({ port: fake!.port, key: KEY, method: 'mail.get', params: { size }, maxAnswerBytes: 1_000 });
    await expect(ask(600)).resolves.toEqual({ text: 'x'.repeat(600) });
    await expect(ask(950)).rejects.toThrow(TOO_LONG);
  });

  test('reads an answer of several megabytes when not told a limit', async () => {
    const text = 'Quote request: Zoë Example (2 items) — '.repeat(100_000);
    fake = await fakeMailcraft({ reply: () => ({ ok: true, result: { text } }) });
    await expect(callControl({ port: fake.port, key: KEY, method: 'mail.get' })).resolves.toEqual({ text });
  });
});

describe('startOnce', () => {
  /** A made-up way of starting programs that notes each start and can be told one has ended. */
  function setUp(allowanceMs?: number) {
    const started: string[] = [];
    const endings: Array<() => void> = [];
    let now = 1_800_000_000_000;
    const start = startOnce(
      (executable, args, env) => {
        started.push([...Object.entries(env).map(([name, value]) => `${name}=${value}`), executable, ...args].join(' '));
        return { ended: (then) => endings.push(then) };
      },
      () => now,
      allowanceMs,
    );
    return { start, started, endings, wait: (ms: number) => (now += ms) };
  }

  test('starts the program, with what it was given', () => {
    const { start, started } = setUp();
    start('/opt/mc', ['--control', '7991'], { SETTING: 'on' });
    expect(started).toEqual(['SETTING=on /opt/mc --control 7991']);
  });

  test('does not start it again while it is still coming up', () => {
    const { start, started, wait } = setUp();
    start('/opt/mc', [], {});
    wait(500);
    start('/opt/mc', [], {});
    wait(15_000);
    start('/opt/mc', [], {});
    expect(started).toHaveLength(1);
  });

  test('starts it again once the one it started has ended', () => {
    const { start, started, endings, wait } = setUp();
    start('/opt/mc', [], {});
    wait(500);
    endings[0]?.();
    start('/opt/mc', [], {});
    expect(started).toHaveLength(2);
  });

  test('gives a start twenty seconds to come up, and no longer', () => {
    const { start, started, wait } = setUp();
    start('/opt/mc', [], {});
    wait(19_999);
    start('/opt/mc', [], {});
    expect(started).toHaveLength(1);
    wait(1);
    start('/opt/mc', [], {});
    expect(started).toHaveLength(2);
  });

  test('is not thrown by an old start ending late, after a newer one has begun', () => {
    const { start, started, endings, wait } = setUp(1000);
    start('/opt/mc', [], {});
    wait(1000);
    start('/opt/mc', [], {});
    endings[0]?.();
    start('/opt/mc', [], {});
    expect(started).toHaveLength(2);
  });
});
