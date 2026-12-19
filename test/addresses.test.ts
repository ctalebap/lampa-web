// The search cases run on
// the list taken from the old page (fixtures/addresses_2026-12-02.tsv), so they do not change when the bundled
// list is rebuilt from the API (scripts/update-addresses.cjs); the bundled list is only checked for coverage.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AddressBook, houses } from '../src/addresses/book';
import { ALL_SUBQUEUES } from '../src/model';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SAMPLE_TSV = readFileSync(join(ROOT, 'fixtures', 'addresses_2026-12-02.tsv'), 'utf8');
const BUNDLED_TSV = readFileSync(join(ROOT, 'data', 'addresses.tsv'), 'utf8');
const book = AddressBook.decode(SAMPLE_TSV);

describe('address book', () => {
  it('bundled list covers every subqueue', () => {
    const bundled = AddressBook.decode(BUNDLED_TSV);
    expect(new Set(bundled.entries.map((e) => e.subqueue))).toEqual(new Set(ALL_SUBQUEUES));
    expect(bundled.takenOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(bundled.entries.length).toBeGreaterThan(250);
  });

  it('search ignores prefixes, case and apostrophes', () => {
    expect(book.search('городоцька').filter((h) => h.entry.houses === '286б').map((h) => h.entry.subqueue)).toEqual(['1-2']);
    expect(book.search("кам'янобрід заводська")).not.toHaveLength(0);
    expect(book.search('камянобрід заводська')).toEqual(book.search('Кам’янобрід, вул. Заводська'));
    expect(book.search('вул. Привокзальна').some((h) => h.entry.settlement === 'Ходовичі')).toBe(true);
  });

  it('words match the start of a word', () => {
    expect(book.search('городоц').some((h) => h.entry.street === 'Городоцька')).toBe(true);
    expect(book.search('одоцька').some((h) => h.entry.street === 'Городоцька')).toBe(false);
  });

  it('a house number narrows the rows and is reported as matched', () => {
    const r = book.search('Ходовичі Стрийська 14');
    expect(r.map((h) => h.entry.houses)).toEqual(['3а, 10, 12, 14, 16, 66']);
    expect(r[0]!.matched).toEqual(['14']);
    expect(book.search('Ходовичі Стрийська 99')).toEqual([]);
    expect(book.search('Городоцька 286').find((h) => h.entry.houses === '286б')?.matched).toEqual(['286б']);
    for (const h of book.search('12')) {
      expect(houses(h.entry.houses).some((x) => x === '12' || (x.startsWith('12') && !/\d/.test(x[2]!)))).toBe(true);
    }
  });

  it('empty query finds nothing', () => {
    expect(book.search('  ')).toEqual([]);
    expect(book.search('вул.')).toEqual([]);
  });

  it('Latin i typed on an English layout still matches', () => {
    expect(book.search('Ходовичi')).toEqual(book.search('Ходовичі'));
  });

  it('CRLF line endings are read the same', () => {
    const crlf = AddressBook.decode(SAMPLE_TSV.replace(/\r?\n/g, '\r\n'));
    expect(crlf.entries).toEqual(book.entries);
    expect(crlf.search('Ходовичі Стрийська 66')).not.toHaveLength(0);
  });
});
