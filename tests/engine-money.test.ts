import { describe, expect, test } from 'vitest';
import { formatAud, gstInside, gstOnTop } from '../src/engine/money';

describe('gstInside', () => {
  test('is one eleventh of a price that includes GST', () => {
    expect(gstInside(11000)).toBe(1000);
  });
  test('rounds to the nearest cent', () => {
    expect(gstInside(3300)).toBe(300);
    expect(gstInside(320)).toBe(29);
  });
});

describe('gstOnTop', () => {
  test('is one tenth of a price that does not include GST', () => {
    expect(gstOnTop(10000)).toBe(1000);
  });
  test('rounds to the nearest cent', () => {
    expect(gstOnTop(1855)).toBe(186);
  });
});

describe('formatAud', () => {
  test('writes dollars and cents', () => {
    expect(formatAud(320)).toBe('$3.20');
  });
  test('groups thousands', () => {
    expect(formatAud(111000)).toBe('$1,110.00');
  });
  test('writes zero', () => {
    expect(formatAud(0)).toBe('$0.00');
  });
});
