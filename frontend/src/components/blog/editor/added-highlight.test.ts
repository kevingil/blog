import { describe, expect, test } from 'bun:test';
import { clipRanges, shiftRanges } from './added-highlight';

describe('added highlight ranges', () => {
  test('drops empty and out-of-range spans', () => {
    expect(clipRanges([{ from: 4, to: 4 }, { from: -2, to: 3 }, { from: 8, to: 20 }], 10)).toEqual([
      { from: 0, to: 3 },
      { from: 8, to: 10 },
    ]);
  });

  test('keeps a later range in place when an earlier word changes', () => {
    const doc = 'Hello table\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n';
    const tableFrom = doc.indexOf('| a |');
    const shifted = shiftRanges(doc, [{ from: tableFrom, to: doc.length }], {
      from: 0,
      to: 5,
      insert: 'Goodbye',
    });
    expect(shifted.doc.startsWith('Goodbye table')).toBe(true);
    expect(shifted.doc.slice(shifted.ranges[0].from)).toBe(doc.slice(tableFrom));
  });

  test('grows a range when text is typed inside it', () => {
    const shifted = shiftRanges('Hello world', [{ from: 6, to: 11 }], {
      from: 8,
      to: 8,
      insert: 'X',
    });
    expect(shifted.doc).toBe('Hello woXrld');
    expect(shifted.ranges).toEqual([{ from: 6, to: 12 }]);
  });
});
