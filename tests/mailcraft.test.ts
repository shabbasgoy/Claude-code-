import { createHmac } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, test } from 'vitest';
import {
  ControlError,
  NotRunningError,
  callControl,
  controlKeyPath,
  executableCandidates,
  openMailcraft,
  settingsDir,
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

async function fakeMailcraft(opts: { proofKey?: string; reply?: (req: Record<string, unknown>) => object } = {}): Promise<Fake> {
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
          res = { id: req.id, ok: true, result: { proof: proofFor(opts.proofKey ?? KEY, nonce) } };
        } else if (req.key !== KEY) {
          res = { id: req.id, ok: false, error: 'unauthorized' };
        } else {
          res = opts.reply ? { id: req.id, ...opts.reply(req) } : { id: req.id, ok: true, result: {} };
        }
        socket.write(`${JSON.stringify(res)}\n`);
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
