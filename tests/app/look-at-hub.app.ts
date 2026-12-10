// scripts/look-at-hub.mjs is what the automatic build uses to see whether the app from the install
// file really shows its window. Here it is pointed at the built hub, at a hub whose tab strip is
// broken, and at nothing.
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { TABS } from '../../src/main/tabs';
import { eventually } from './hub';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ELECTRON = createRequire(import.meta.url)('electron') as unknown as string;
const SCRIPT = path.join(ROOT, 'scripts', 'look-at-hub.mjs');

interface Look {
  status: number;
  output: string;
}

function look(port: number): Promise<Look> {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, String(port)], { timeout: 20_000 }, (error, stdout, stderr) => {
      const status = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolve({ status, output: `${stdout}${stderr}` });
    });
  });
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

let running: ChildProcess | undefined;
let folder: string | undefined;

afterEach(async () => {
  if (running && running.exitCode === null) {
    const gone = new Promise<void>((resolve) => running?.once('exit', () => resolve()));
    running.kill();
    await gone;
  }
  running = undefined;
  if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 3 });
  folder = undefined;
});

/** Starts a hub from `appFolder` with its own empty profile, the way the build's check does. */
async function start(appFolder: string): Promise<number> {
  folder ??= await mkdtemp(path.join(tmpdir(), 'look-at-hub-'));
  const port = await freePort();
  running = spawn(
    ELECTRON,
    [
      ...(process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      `--user-data-dir=${path.join(folder, 'profile')}`,
      `--remote-debugging-port=${port}`,
      appFolder,
    ],
    {
      stdio: 'ignore',
      env: {
        ...process.env,
        SLINGIN_HUB_START_MAILCRAFT: '0',
        SLINGIN_HUB_MAILCRAFT_SETTINGS: path.join(folder, 'no-mailcraft-here'),
      },
    },
  );
  return port;
}

test('look-at-hub.mjs sees the tab strip and the Dashboard of a running hub', async () => {
  const port = await start(ROOT);

  const seen = await eventually(async () => {
    const result = await look(port);
    expect(result.status, result.output).toBe(0);
    return result;
  }, 30_000, 500);

  expect(seen.output).toContain(`Tab strip: ${TABS.map((tab) => tab.label).join(', ')}`);
  expect(seen.output).toContain(`Dashboard: ${TABS.length - 1} programs to open`);
});

test('look-at-hub.mjs says no while the tab strip has no tabs in it', async () => {
  // The same hub, with the script that fills the tab strip emptied out.
  folder = await mkdtemp(path.join(tmpdir(), 'look-at-hub-'));
  const broken = path.join(folder, 'app');
  await cp(path.join(ROOT, 'dist'), path.join(broken, 'dist'), { recursive: true });
  await cp(path.join(ROOT, 'package.json'), path.join(broken, 'package.json'));
  await writeFile(path.join(broken, 'dist', 'chrome.js'), '');
  const port = await start(broken);

  // Wait until the Dashboard is up, so that the strip has had every chance to fill.
  const seen = await eventually(async () => {
    const result = await look(port);
    expect(result.output).toContain('programs to open');
    return result;
  }, 30_000, 500);

  expect(seen.status).toBe(1);
  expect(seen.output).toContain('Tab strip: no tabs');
});

test('look-at-hub.mjs says no when nothing answers on the port', async () => {
  const result = await look(await freePort());

  expect(result.status).toBe(1);
  expect(result.output).toContain('Nothing answered');
});
