// Parses the UZ Lviv Oblast schedule page (RULES §4.2).
//
// Page structure inside `article.article div.body`:
// a date `p` ("30 листопада", "01 ГРУДНЯ", "04ГРУДНЯ"), optionally followed by the transposed hours table,
// then the address table whose yellow heading rows name the subqueues.
//
// The page is edited by hand, so formats only accumulate: every spelling seen so far stays accepted.

import { parse as parseHtml, HTMLElement, type Node } from 'node-html-parser';
import { daysBetween, isoDate, yearOf } from '../dates';
import {
  ALL_SUBQUEUES,
  MINUTES_PER_DAY,
  SourceError,
  compareSubqueues,
  dayHoursFromSlots,
  interval,
  subqueueId,
  type DayHours,
  type Interval,
  type IsoDate,
  type ParsedPage,
  type Slot,
  type SubqueueId,
} from '../model';

const MONTHS = [
  'січня', 'лютого', 'березня', 'квітня', 'травня', 'червня',
  'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня',
];

/**
 * "30 листопада", "01 ГРУДНЯ" (after lower-casing), "04ГРУДНЯ" (no space, seen 2026-12-04).
 * Also tolerated: a year ("04 грудня 2026", "2026 р.", "2026 року") and trailing punctuation.
 */
const DATE_RE = new RegExp(
  `^(\\d{1,2})\\s*(${MONTHS.join('|')})(?:\\s*(\\d{4})\\s*(?:р\\.?|року)?)?\\s*[.,:;!]*$`,
);
const TIME_RE = /(\d{1,2})\s*[-:.]\s*(\d{2})/g;
const QUEUE_TOKEN_RE = /(\d+)\s*(?:\(([^)]*)\))?/g;
const QUEUE_SEPARATORS_RE = /^[\s,;]*$/;
const SUB_SPLIT_RE = /[\s,;]+/;
const NO_OUTAGES_RE = /^без\s*гпв$/;
// Lower-cased: Cyrillic "І" becomes "і", Latin "I" becomes "i". "ii"/"іі" must be tried first.
const HEADING_RE = /^(\d)\s*черга\s+(іі|ii|і|i)\s+п[іi][дв]черга/;

const HOURS_LABEL = 'години';
const QUEUES_LABEL = 'черг';

/** Elements whose boundaries separate words, as Jsoup's `text()` does. */
const BLOCK_TAGS = new Set([
  'p', 'br', 'div', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th',
  'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'article', 'section',
]);

function fail(reason: string): never {
  throw new SourceError('parse', reason);
}

/**
 * @param today the current Kyiv date, used to infer the year of "30 листопада".
 * @throws SourceError of kind "parse" if the page does not match the known format.
 */
export function parseUzPage(html: string, today: IsoDate): ParsedPage {
  const root = parseHtml(html);
  const body = root.querySelector('article.article div.body') ?? fail('no article body');

  const notes: string[] = [];
  const days = new Map<IsoDate, DayHours | null>();
  const subqueues = new Set<SubqueueId>();
  let currentDate: IsoDate | null = null;

  // Top-level paragraphs and tables in document order; paragraphs inside table cells are not dates.
  for (const el of topLevelBlocks(body)) {
    if (el.localName === 'p') {
      const date = parseDate(normalize(textOf(el)), today);
      if (date === null) continue;
      currentDate = date;
      if (!days.has(date)) days.set(date, null);
    } else if (isHoursTable(el)) {
      const date = currentDate ?? fail('hours table before any date');
      if (days.get(date) == null) days.set(date, parseHoursTable(el, notes));
    } else {
      for (const id of parseAddressHeadings(el)) subqueues.add(id);
    }
  }

  if (days.size === 0) fail('no date line');
  return {
    days,
    subqueues: subqueues.size > 0 ? [...subqueues].sort(compareSubqueues) : [...ALL_SUBQUEUES],
    text: normalize(textOf(body)),
    notes,
  };
}

/** `p` and `table` elements not inside a table, in document order. */
function topLevelBlocks(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  const walk = (el: HTMLElement) => {
    for (const child of el.childNodes) {
      if (!(child instanceof HTMLElement)) continue;
      if (child.localName === 'table' || child.localName === 'p') out.push(child);
      if (child.localName !== 'table') walk(child);
    }
  };
  walk(root);
  return out;
}

/**
 * "30 листопада" / "01 грудня" / "04грудня" → the date nearest to `today` (handles the Dec→Jan rollover).
 * A written year is taken as is. Returns null for text that is not a date line.
 */
export function parseDate(text: string, today: IsoDate): IsoDate | null {
  const m = DATE_RE.exec(text);
  if (!m) return null;
  const day = Number(m[1]);
  const month = MONTHS.indexOf(m[2]!) + 1;
  const written = m[3] !== undefined ? Number(m[3]) : null;
  const t = yearOf(today);
  const years = written !== null ? [written] : [t - 1, t, t + 1];
  let best: IsoDate | null = null;
  for (const y of years) {
    const d = isoDate(y, month, day);
    if (d !== null && (best === null || Math.abs(daysBetween(today, d)) < Math.abs(daysBetween(today, best)))) {
      best = d;
    }
  }
  return best ?? fail(`impossible date: ${text}`);
}

function isHoursTable(table: HTMLElement): boolean {
  return rowsOf(table).some((row) => normalize(labelOf(row)).includes(HOURS_LABEL));
}

function parseHoursTable(table: HTMLElement, notes: string[]): DayHours {
  const rows = rowsOf(table);
  const timesRow = rows.find((r) => normalize(labelOf(r)).includes(HOURS_LABEL)) ?? fail('hours row missing');
  const queuesRow = rows.find((r) => normalize(labelOf(r)).includes(QUEUES_LABEL)) ?? fail('subqueue row missing');

  const timeCells = cellsOf(timesRow).slice(1);
  const queueCells = cellsOf(queuesRow).slice(1);
  if (timeCells.length === 0) fail('hours table has no slots');
  if (timeCells.length !== queueCells.length) {
    fail(`column count mismatch: ${timeCells.length} time cells, ${queueCells.length} subqueue cells`);
  }

  // An empty cell means nobody is off in that slot (seen 2026-12-02: 20:00–21:00 left blank).
  // If every cell is empty the page is more likely half-edited, so that stays an error.
  if (queueCells.every((c) => normalize(textOf(c)) === '')) fail('every subqueue cell is empty');
  const slots: Slot[] = [];
  timeCells.forEach((time, i) => {
    const subqueues = parseSubqueues(textOf(queueCells[i]!), notes);
    const timeText = textOf(time);
    // A slot with no outages may have a broken time cell: only "07-15" (seen 2026-12-11). It affects
    // nobody, so it is skipped. A slot that has subqueues still needs a full start and end.
    if (subqueues.size === 0 && [...timeText.matchAll(TIME_RE)].length !== 2) {
      notes.push(`slot "${normalize(timeText)}" without a start and end has no outages, skipped`);
      return;
    }
    slots.push({ interval: parseSlotTime(timeText), subqueues });
  });
  return dayHoursFromSlots(slots);
}

/** "08-00 11-30" → 08:00–11:30. An end of 24-00 or 00-00 means end of day. */
export function parseSlotTime(text: string): Interval {
  const tokens = [...text.matchAll(TIME_RE)];
  if (tokens.length !== 2) fail(`expected start and end time, got "${text.trim()}"`);
  const start = toMinutes(tokens[0]!, false);
  const end = toMinutes(tokens[1]!, true);
  if (start >= end) fail(`slot ends before it starts: "${text.trim()}"`);
  return interval(start, end);
}

function toMinutes(m: RegExpMatchArray, isEnd: boolean): number {
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59) fail(`bad minutes in ${m[0]}`);
  if (isEnd && min === 0 && (h === 24 || h === 0)) return MINUTES_PER_DAY;
  if (h > 23) fail(`bad hour in ${m[0]}`);
  return h * 60 + min;
}

/**
 * "5(1,2) 6(1)" → 5-1, 5-2, 6-1. "Без ГПВ" or an empty cell → none (the empty cell is noted).
 * A bare "5" → 5-1 and 5-2 (assumption, noted).
 * "2(12,2)" → 2-1, 2-2: a comma left out between the two halves (seen on 2026-12-15, noted).
 */
export function parseSubqueues(rawText: string, notes: string[] = []): Set<SubqueueId> {
  const text = normalize(rawText);
  if (NO_OUTAGES_RE.test(text)) return new Set();
  if (text === '') {
    notes.push('empty subqueue cell read as no outages');
    return new Set();
  }
  if (text.includes('без')) fail(`unexpected subqueue text "${rawText}"`);

  const ids = new Set<SubqueueId>();
  for (const m of text.matchAll(QUEUE_TOKEN_RE)) {
    const queue = Number(m[1]);
    if (!(queue >= 1 && queue <= 6)) fail(`queue out of range in "${rawText}"`);
    let subs: number[];
    if (m[2] === undefined) {
      notes.push(`bare queue ${queue} read as ${queue}-1 and ${queue}-2`);
      subs = [1, 2];
    } else {
      subs = m[2]
        .split(SUB_SPLIT_RE)
        .filter((s) => s !== '')
        .flatMap((s) => {
          if (/^[12]{2}$/.test(s)) {
            notes.push(`joined subqueues "${s}" in queue ${queue} read as ${s[0]} and ${s[1]}`);
            return [Number(s[0]), Number(s[1])];
          }
          return [/^\d+$/.test(s) ? Number(s) : fail(`bad subqueue "${s}" in "${rawText}"`)];
        });
      if (subs.length === 0) fail(`empty subqueue list in "${rawText}"`);
    }
    for (const s of subs) {
      if (!(s >= 1 && s <= 2)) fail(`subqueue out of range in "${rawText}"`);
      ids.add(subqueueId(queue, s));
    }
  }
  const leftover = text.replace(QUEUE_TOKEN_RE, '');
  if (!QUEUE_SEPARATORS_RE.test(leftover)) fail(`unexpected subqueue text "${rawText}"`);
  if (ids.size === 0) fail(`no subqueues in "${rawText}"`);
  return ids;
}

/** Yellow `colspan=3` headings such as "3 черга І півчерга" in the address table. */
function parseAddressHeadings(table: HTMLElement): SubqueueId[] {
  const out: SubqueueId[] = [];
  for (const cell of table.querySelectorAll('td')) {
    if (cell.getAttribute('colspan') !== '3') continue;
    const m = HEADING_RE.exec(normalize(textOf(cell)));
    if (!m) continue;
    const queue = Number(m[1]);
    const sub = m[2]!.length === 2 ? 2 : 1;
    if (queue >= 1 && queue <= 6) out.push(subqueueId(queue, sub));
  }
  return out;
}

/** Rows of this table, not of a nested one. */
function rowsOf(table: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  const walk = (el: HTMLElement) => {
    for (const child of el.childNodes) {
      if (!(child instanceof HTMLElement)) continue;
      if (child.localName === 'tr') out.push(child);
      else if (child.localName !== 'table') walk(child);
    }
  };
  walk(table);
  return out;
}

function cellsOf(row: HTMLElement): HTMLElement[] {
  return row.childNodes.filter(
    (c): c is HTMLElement => c instanceof HTMLElement && (c.localName === 'td' || c.localName === 'th'),
  );
}

function labelOf(row: HTMLElement): string {
  const first = cellsOf(row)[0];
  return first ? textOf(first) : '';
}

/** Decoded text with a space at every block boundary, so "<p>08-00</p><p>11-30</p>" reads "08-00 11-30". */
function textOf(node: Node): string {
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n instanceof HTMLElement) {
      const block = BLOCK_TAGS.has(n.localName);
      if (block) parts.push(' ');
      for (const c of n.childNodes) walk(c);
      if (block) parts.push(' ');
    } else if (n.nodeType === 3) {
      parts.push(n.text);
    }
  };
  walk(node);
  return parts.join('');
}

function normalize(text: string): string {
  return text.replace(/ /g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}
