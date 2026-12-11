import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LEAVE, agreeToClose, pageAnswer, stuckQuestion, type PageAnswer } from '../src/main/shell-rules';

describe('stuckQuestion', () => {
  test('names the tab that is not answering, and staying is the safe default', () => {
    const question = stuckQuestion('Xero');
    expect(question.message).toBe('Xero is not answering.');
    expect(question.buttons[LEAVE]).toBe('Close it anyway');
    expect(question.buttons[question.defaultId]).toBe('Stay');
    expect(question.buttons[question.cancelId]).toBe('Stay');
  });

  test('a page that is not a tab is still asked about', () => {
    expect(stuckQuestion().message).toBe('This page is not answering.');
  });

  test('says what closing it could lose', () => {
    expect(stuckQuestion('Admin').detail).toMatch(/not been saved/);
  });
});

describe('pageAnswer', () => {
  const never = (): Promise<boolean> => new Promise<boolean>(() => undefined);
  const after = (ms: number, unsaved: boolean): Promise<boolean> => new Promise((resolve) => setTimeout(() => resolve(unsaved), ms));
  /** Whether a promise has settled by now, without waiting for it. */
  const settled = async (answer: Promise<unknown>): Promise<boolean> => {
    let done = false;
    void answer.then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    return done;
  };
  const LIMITS = { withinMs: 5000, innerGraceMs: 1000 };

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('a page that says it has unsaved changes objects', async () => {
    await expect(pageAnswer(Promise.resolve(true), [], LIMITS)).resolves.toBe('objects');
  });

  test('a page with nothing unsaved agrees', async () => {
    await expect(pageAnswer(Promise.resolve(false), [], LIMITS)).resolves.toBe('agrees');
  });

  test('a page that cannot be asked at all has nothing to lose, so it agrees', async () => {
    await expect(pageAnswer(Promise.reject(new Error('the page has gone')), [], LIMITS)).resolves.toBe('agrees');
  });

  test('a page that says nothing in time is silent', async () => {
    const answer = pageAnswer(never(), [], LIMITS);
    await vi.advanceTimersByTimeAsync(4999);
    expect(await settled(answer)).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(answer).resolves.toBe('silent');
  });

  test('a slow answer that arrives in time is used, not thrown away', async () => {
    const answer = pageAnswer(after(1500, true), [], LIMITS);
    await vi.advanceTimersByTimeAsync(1500);
    await expect(answer).resolves.toBe('objects');
  });

  test('once answered, no timer is left running', async () => {
    await pageAnswer(Promise.resolve(false), [Promise.resolve(false)], LIMITS);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a form inside a frame holds unsaved changes too', async () => {
    await expect(pageAnswer(Promise.resolve(false), [Promise.resolve(false), Promise.resolve(true)], LIMITS)).resolves.toBe('objects');
  });

  test('a frame with unsaved changes is heard at once, without waiting for frames that say nothing', async () => {
    const answer = pageAnswer(never(), [never(), Promise.resolve(true)], LIMITS);
    await expect(answer).resolves.toBe('objects');
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a frame that cannot be asked counts as having nothing unsaved', async () => {
    await expect(pageAnswer(Promise.resolve(false), [Promise.reject(new Error('gone'))], LIMITS)).resolves.toBe('agrees');
  });

  test('a frame inside the page that never answers does not make the page "not answering"', async () => {
    // Seen on a real Mac: something another site put in a sign-in page never replied, and the hub would not quit.
    const answer = pageAnswer(Promise.resolve(false), [never(), Promise.resolve(false)], LIMITS);
    await vi.advanceTimersByTimeAsync(999);
    expect(await settled(answer)).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(answer).resolves.toBe('agrees');
    expect(vi.getTimerCount()).toBe(0);
  });

  test('a frame that is only slow is still waited for, for a moment after the page has answered', async () => {
    const answer = pageAnswer(after(200, false), [after(900, true)], LIMITS);
    await vi.advanceTimersByTimeAsync(900);
    await expect(answer).resolves.toBe('objects');
  });

  test('the moment for the frames starts when the page answers, not before', async () => {
    const answer = pageAnswer(after(3000, false), [never()], LIMITS);
    await vi.advanceTimersByTimeAsync(3999);
    expect(await settled(answer)).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(answer).resolves.toBe('agrees');
  });

  test('the frames never stretch the wait past the limit for the page itself', async () => {
    const answer = pageAnswer(after(4800, false), [never()], LIMITS);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(answer).resolves.toBe('agrees');
    expect(vi.getTimerCount()).toBe(0);
  });

  test('only the page itself can be "not answering", whatever its frames said', async () => {
    const answer = pageAnswer(never(), [Promise.resolve(false)], LIMITS);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(answer).resolves.toBe('silent');
  });
});

describe('agreeToClose', () => {
  const answers = (table: Record<string, PageAnswer>) => (page: string) => Promise.resolve(table[page] ?? 'agrees');

  test('with no pages open there is nothing to ask', async () => {
    const mayLeave = vi.fn(() => true);
    await expect(agreeToClose([], answers({}), mayLeave)).resolves.toEqual({ agreed: true, answeredFor: [] });
    expect(mayLeave).not.toHaveBeenCalled();
  });

  test('when no page objects the owner is not asked anything', async () => {
    const mayLeave = vi.fn(() => true);
    await expect(agreeToClose(['a', 'b'], answers({}), mayLeave)).resolves.toEqual({ agreed: true, answeredFor: [] });
    expect(mayLeave).not.toHaveBeenCalled();
  });

  test('the owner is asked about a page that objects, and leaving it lets the close go on', async () => {
    const mayLeave = vi.fn(() => true);
    const result = await agreeToClose(['a', 'b', 'c'], answers({ b: 'objects' }), mayLeave);
    expect(result).toEqual({ agreed: true, answeredFor: ['b'] });
    expect(mayLeave.mock.calls).toEqual([['b', 'objects']]);
  });

  test('staying on a page stops the close, and no further page is asked about', async () => {
    const mayLeave = vi.fn(() => false);
    const result = await agreeToClose(['a', 'b', 'c'], answers({ a: 'objects', c: 'objects' }), mayLeave);
    expect(result).toEqual({ agreed: false });
    expect(mayLeave.mock.calls).toEqual([['a', 'objects']]);
  });

  test('the owner is asked about each page that objects, in the order the pages were given', async () => {
    const asked: string[] = [];
    const result = await agreeToClose(['a', 'b', 'c'], answers({ c: 'objects', a: 'silent' }), (page, answer) => {
      asked.push(`${page}:${answer}`);
      return true;
    });
    expect(asked).toEqual(['a:silent', 'c:objects']);
    expect(result).toEqual({ agreed: true, answeredFor: ['a', 'c'] });
  });

  test('every page has answered before the owner is asked about any of them', async () => {
    const log: string[] = [];
    const probe = async (page: string): Promise<PageAnswer> => {
      log.push(`asked ${page}`);
      await new Promise((resolve) => setTimeout(resolve, page === 'a' ? 20 : 1));
      log.push(`heard ${page}`);
      return 'objects';
    };
    await agreeToClose(['a', 'b'], probe, (page) => {
      log.push(`owner ${page}`);
      return true;
    });
    expect(log.slice(0, 2)).toEqual(['asked a', 'asked b']);
    expect(log.slice(-2)).toEqual(['owner a', 'owner b']);
    expect(log.indexOf('heard a')).toBeLessThan(log.indexOf('owner a'));
    expect(log.indexOf('heard b')).toBeLessThan(log.indexOf('owner a'));
  });

  test('a page that cannot be asked does not stop the others being asked', async () => {
    const probe = (page: string): Promise<PageAnswer> => (page === 'a' ? Promise.reject(new Error('gone')) : Promise.resolve('objects'));
    const mayLeave = vi.fn(() => true);
    await expect(agreeToClose(['a', 'b'], probe, mayLeave)).resolves.toEqual({ agreed: true, answeredFor: ['b'] });
  });
});
