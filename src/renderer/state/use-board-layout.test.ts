import { describe, expect, it } from 'vitest';
import { DEFAULT_BOARD_LAYOUT, parseBoardLayout } from './use-board-layout';

describe('parseBoardLayout', () => {
  it('starts with all columns, and In progress for the single column view', () => {
    expect(parseBoardLayout(null)).toEqual({ layout: 'allColumns', shownColumn: 'In progress' });
    expect(DEFAULT_BOARD_LAYOUT).toEqual(parseBoardLayout(null));
  });

  it('reads back a remembered layout and column', () => {
    expect(parseBoardLayout('{"layout":"singleColumn","shownColumn":"With client"}')).toEqual({
      layout: 'singleColumn',
      shownColumn: 'With client',
    });
  });

  it('falls back on each part it doesn’t know by itself, keeping the other', () => {
    expect(parseBoardLayout('{"layout":"grid","shownColumn":"Done"}')).toEqual({
      layout: 'allColumns',
      shownColumn: 'Done',
    });
    expect(parseBoardLayout('{"layout":"singleColumn","shownColumn":"Blocked"}')).toEqual({
      layout: 'singleColumn',
      shownColumn: 'In progress',
    });
  });

  it('falls back to the default for anything that isn’t a JSON object', () => {
    for (const stored of ['', '{not json', 'null', '42', '"singleColumn"', '["singleColumn"]']) {
      expect(parseBoardLayout(stored), stored).toEqual(DEFAULT_BOARD_LAYOUT);
    }
  });
});
