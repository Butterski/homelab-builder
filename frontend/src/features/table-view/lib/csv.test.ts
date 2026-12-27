import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv, unguardedCell } from './csv';

type Row = { a: string; b: string };
const columns = [
  { header: 'a', value: (row: Row) => row.a },
  { header: 'b', value: (row: Row) => row.b },
];

describe('csv', () => {
  it('round-trips quotes, commas and line breaks', () => {
    const rows: Row[] = [
      { a: 'say "hi"', b: 'one, two' },
      { a: 'line\nbreak', b: 'plain' },
    ];
    const text = toCsv(columns, rows);
    expect(text).toBe('a,b\r\n"say ""hi""","one, two"\r\n"line\nbreak",plain\r\n');
    expect(parseCsv(text)).toEqual([['a', 'b'], ['say "hi"', 'one, two'], ['line\nbreak', 'plain']]);
  });

  it('keeps a quoted comma in one field', () => {
    expect(parseCsv('name,type\n"Rack, top",switch')).toEqual([['name', 'type'], ['Rack, top', 'switch']]);
  });

  it('keeps a quoted newline in one field', () => {
    expect(parseCsv('x\r\n"a\r\nb"\r\n')).toEqual([['x'], ['a\r\nb']]);
  });

  it('writes text cells that a spreadsheet would run as formulas with a leading quote', () => {
    const text = toCsv(columns, [{ a: '=HYPERLINK("x")', b: '+1' }, { a: '-x', b: '@y' }]);
    expect(text).toBe('a,b\r\n"\'=HYPERLINK(""x"")",\'+1\r\n\'-x,\'@y\r\n');
    expect(parseCsv(text)[1].map(unguardedCell)).toEqual(['=HYPERLINK("x")', '+1']);
    expect(unguardedCell("'plain")).toBe("'plain");
  });
});
