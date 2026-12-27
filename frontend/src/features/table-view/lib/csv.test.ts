import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from './csv';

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
});
