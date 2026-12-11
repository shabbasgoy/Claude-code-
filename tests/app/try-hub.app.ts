// scripts/try-hub.mjs is what the automatic build uses to press the buttons of the app that came
// out of the install file, the way a person would on first opening it. These tests run it against
// the hub built from this source, with made-up sites behind the tabs, so nothing real is fetched.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { UNSAVED_CHANGES_PROBE } from '../../src/main/shell-rules';
import { TABS } from '../../src/main/tabs';
import { eventually, launchHub, type Hub, type HubOptions } from './hub';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = path.join(ROOT, 'scripts', 'try-hub.mjs');

interface Tried {
  status: number;
  output: string;
}

/** Runs the script against a port, giving each site a few seconds so a tab that never loads does not hold the test up. */
function tryHub(port: number): Promise<Tried> {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, String(port), '--seconds-per-tab=6'], { timeout: 120_000 }, (error, stdout, stderr) => {
      const status = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolve({ status, output: `${stdout}${stderr}` });
    });
  });
}

let hub: Hub | undefined;

afterEach(async () => {
  await hub?.dispose();
  hub = undefined;
});

/** Starts a test hub and finds the port its window can be looked into through. */
async function start(options: HubOptions = {}): Promise<{ hub: Hub; port: number }> {
  const started = await launchHub(options);
  hub = started;
  // The app writes the port it was given on the first line of this file in its profile folder.
  const port = await eventually(async () => {
    const [first = ''] = (await readFile(path.join(started.folder, 'profile', 'DevToolsActivePort'), 'utf8')).split('\n');
    const found = Number(first);
    if (!Number.isInteger(found) || found <= 0) throw new Error(`no port in DevToolsActivePort: ${first}`);
    return found;
  });
  await started.dashboard();
  return { hub: started, port };
}

const siteTabs = TABS.filter((tab) => tab.kind === 'site');

test('try-hub.mjs runs the test order, opens the practice items and presses every tab', async () => {
  const { hub: running, port } = await start();

  const tried = await tryHub(port);

  expect(tried.status, tried.output).toBe(0);
  expect(tried.output).toContain('Test order: all 12 steps passed');
  expect(tried.output).toContain('Waiting list: 3 practice items, and the Dashboard tab shows 3');
  expect(tried.output).toContain('Marked the 3 practice items as opened; nothing is left waiting');
  for (const tab of siteTabs) {
    expect(tried.output).toContain(`${tab.label} tab: showing ${new URL(tab.url).host}`);
  }
  expect(tried.output).toContain('Mail tab: not pressed');
  expect(tried.output).toContain('Back on the Dashboard');
  // It times what the hub asks a page before quitting, so a site whose page is slow to answer shows up.
  expect(tried.output).toContain('Asked each page what the hub asks a used page before quitting');
  for (const tab of siteTabs) expect(tried.output).toMatch(new RegExp(`^  ${tab.label}: answered in \\d+ ms$`, 'm'));
  expect(tried.output).toContain('The app did everything it was asked to');
  // It leaves the hub as it found it: nothing waiting, and the Dashboard on show.
  expect(await running.waiting()).toEqual([]);
  const strip = await running.chrome();
  expect(await strip.locator('.tab[aria-selected="true"]').getAttribute('data-id')).toBe('dashboard');
  // Nothing was handed to the normal browser, and the stand-in mail program was only ever read.
  expect(await running.opened()).toEqual([]);
  expect(running.fake.callsTo('mail.select')).toEqual([]);
}, 120_000);

test('try-hub.mjs says which tab did not load when one site cannot be reached, and carries on', async () => {
  const { hub: running, port } = await start();
  await running.setUnreachable(['https://go.xero.com']);

  const tried = await tryHub(port);

  expect(tried.output).toContain('Xero tab: could not be loaded');
  expect(tried.output).toContain('Stripe tab: showing dashboard.stripe.com');
  // One site being down is the internet's doing, not the app's.
  expect(tried.status, tried.output).toBe(0);
  expect(tried.output).toContain('1 tab could not be loaded');
}, 120_000);

test('try-hub.mjs says no when not one site could be loaded', async () => {
  const { hub: running, port } = await start();
  await running.setUnreachable(['https://']);

  const tried = await tryHub(port);

  expect(tried.status, tried.output).toBe(1);
  expect(tried.output).toContain('No site could be loaded');
}, 120_000);

test('try-hub.mjs says no when a tab stays blank because its first page led off to another site', async () => {
  const { hub: running, port } = await start();
  await running.setLeadingOff(['https://dashboard.stripe.com']);

  const tried = await tryHub(port);

  expect(tried.status, tried.output).toBe(1);
  expect(tried.output).toContain('Stripe tab: stayed blank');
  expect(await running.opened()).toEqual(['https://elsewhere.example/']);
}, 120_000);

test('try-hub.mjs says no when nothing answers on the port', async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  await new Promise<void>((resolve) => server.close(() => resolve()));

  const tried = await tryHub(address.port);

  expect(tried.status).toBe(1);
  expect(tried.output).toContain('Nothing answered');
});

test('try-hub.mjs says which page is slow to answer, without failing the app for it', async () => {
  const { hub: running, port } = await start();
  // A page that takes a long while over being told it is about to close.
  await running.setSlowToAnswer(['https://dashboard.stripe.com/']);

  const tried = await tryHub(port);

  expect(tried.status, tried.output).toBe(0);
  expect(tried.output).toMatch(/^  Stripe: no answer in \d+ seconds \(a plain sum took \d+ ms\)$/m);
  expect(tried.output).toMatch(/^  Xero: answered in \d+ ms$/m);
  expect(tried.output).toContain('The app did everything it was asked to');
}, 120_000);

test('try-hub.mjs asks a page exactly what the hub asks it', async () => {
  const script = await readFile(SCRIPT, 'utf8');
  expect(script).toContain(UNSAVED_CHANGES_PROBE);
});
