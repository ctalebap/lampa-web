// The UZ address list and its search (RULES §6.1).
// The list itself is data/addresses.tsv, refreshed by scripts/update-addresses.cjs.

import { parseSubqueueId, type SubqueueId } from '../model';

/** One row of the UZ address table: these houses on this street are in `subqueue`. */
export interface AddressEntry {
  subqueue: SubqueueId;
  settlement: string;
  street: string;
  houses: string;
}

export interface AddressHit {
  entry: AddressEntry;
  /** The row's house numbers that matched numbers in the query ("286" → ["286б"]). */
  matched: string[];
}

const HEADER = '# uz.gov.ua';
const APOSTROPHES = /['’ʼ`´"«»]/g;
const SEPARATORS = /[\s.,;:()/\\-]+/;
const HOUSE_SEPARATORS = /[\s,;]+/;
const PREFIXES = new Set([
  'м', 'місто', 'с', 'село', 'смт', 'сел', 'селище', 'ст', 'станція',
  'вул', 'вулиця', 'пер', 'пров', 'провулок', 'просп', 'проспект', 'пл', 'площа', 'бул', 'бульв', 'бульвар',
]);

export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(APOSTROPHES, '')
    .replace(/i/g, 'і') // Latin i typed on an English layout
    .split(SEPARATORS)
    .filter((w) => w !== '' && !PREFIXES.has(w));
}

export function houses(text: string): string[] {
  return text
    .toLowerCase()
    .split(HOUSE_SEPARATORS)
    .filter((h) => /^\d/.test(h));
}

/** "12" matches 12, 12а and 12/1, but not 122. */
function sameHouse(house: string, number: string): boolean {
  return house.startsWith(number) && (house.length === number.length || !/\d/.test(house[number.length]!));
}

export class AddressBook {
  private readonly index: { entry: AddressEntry; words: string[]; houses: string[] }[];

  constructor(
    readonly takenOn: string | null,
    readonly entries: AddressEntry[],
  ) {
    this.index = entries.map((entry) => ({
      entry,
      words: words(`${entry.settlement} ${entry.street}`),
      houses: houses(entry.houses),
    }));
  }

  /**
   * Words must all start a word of the settlement or street ("франк львів" finds "Львів, вул. Івана Франка").
   * Numbers narrow to rows that list that house ("городоцька 286" finds "286б", "12" does not find "122").
   * Prefixes such as "м.", "с.", "вул." and apostrophes are ignored.
   */
  search(query: string, limit = 200): AddressHit[] {
    const tokens = words(query);
    if (tokens.length === 0) return [];
    const numbers = tokens.filter((t) => /^\d/.test(t));
    const plain = tokens.filter((t) => !/^\d/.test(t));
    const out: AddressHit[] = [];
    for (const ix of this.index) {
      if (!plain.every((w) => ix.words.some((x) => x.startsWith(w)))) continue;
      if (!numbers.every((n) => ix.houses.some((h) => sameHouse(h, n)))) continue;
      out.push({ entry: ix.entry, matched: ix.houses.filter((h) => numbers.some((n) => sameHouse(h, n))) });
      if (out.length >= limit) break;
    }
    return out;
  }

  /** Tab-separated "3-1	Львів	Городоцька	286б" lines after a "# uz.gov.ua 2026-12-02" line. */
  static decode(text: string): AddressBook {
    let takenOn: string | null = null;
    const entries: AddressEntry[] = [];
    // A checkout with CRLF line endings must not leave "\r" in the house numbers.
    for (const line of text.split('\n').map((l) => l.replace(/\r$/, ''))) {
      if (line.startsWith(HEADER)) {
        const d = line.slice(HEADER.length).trim();
        takenOn = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
        continue;
      }
      const parts = line.split('\t');
      if (parts.length !== 4) continue;
      const id = parseSubqueueId(parts[0]);
      if (!id) continue;
      entries.push({ subqueue: id, settlement: parts[1]!, street: parts[2]!, houses: parts[3]! });
    }
    return new AddressBook(takenOn, entries);
  }
}
