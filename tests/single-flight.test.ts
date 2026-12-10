import { expect, test } from 'vitest';
import { singleFlight } from '../src/main/single-flight';

test('calls made while one is running share that run', async () => {
  let runs = 0;
  let finish: (value: string) => void = () => undefined;
  const run = singleFlight(() => {
    runs += 1;
    return new Promise<string>((resolve) => (finish = resolve));
  });
  const first = run();
  const second = run();
  finish('done');
  expect(await Promise.all([first, second])).toEqual(['done', 'done']);
  expect(runs).toBe(1);
});

test('a call after the run has finished starts a new run', async () => {
  let runs = 0;
  const run = singleFlight(async () => ++runs);
  await run();
  expect(await run()).toBe(2);
});

test('a failed run does not block the next one', async () => {
  let runs = 0;
  const run = singleFlight(async () => {
    runs += 1;
    if (runs === 1) throw new Error('first fails');
    return runs;
  });
  await expect(run()).rejects.toThrow('first fails');
  expect(await run()).toBe(2);
});
