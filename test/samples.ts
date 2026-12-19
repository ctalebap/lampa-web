// Shared test data: the real pages in fixtures/ and the tables read off them by hand.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { intervalOf, type Slot, type SubqueueId } from '../src/model';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), 'utf8');
}

const ids = (...list: SubqueueId[]) => new Set<SubqueueId>(list);

/** Hours table published 2026-11-30 ~17:00 (fixtures/uz_622320_2026-11-30_hours.html). */
export const SAMPLE_2026_11_30: Slot[] = [
  { interval: intervalOf(0, 0, 8, 0), subqueues: ids() },
  { interval: intervalOf(8, 0, 11, 30), subqueues: ids('5-1', '5-2', '6-1') },
  { interval: intervalOf(11, 30, 16, 0), subqueues: ids() },
  { interval: intervalOf(15, 30, 19, 0), subqueues: ids('4-1', '4-2', '3-2') },
  { interval: intervalOf(19, 0, 21, 0), subqueues: ids('6-1', '6-2', '5-2') },
];

/** Hours table for 2026-12-01, published 2026-11-30 ~21:50 (fixtures/uz_622320_2026-12-01_hours.html). */
export const SAMPLE_2026_12_01: Slot[] = [
  { interval: intervalOf(8, 0, 9, 0), subqueues: ids('6-1', '6-2', '1-1') },
  { interval: intervalOf(9, 0, 12, 30), subqueues: ids('3-1', '3-2', '2-2') },
  { interval: intervalOf(12, 30, 16, 0), subqueues: ids('5-1', '5-2', '4-2') },
  { interval: intervalOf(16, 0, 19, 30), subqueues: ids('1-1', '1-2', '6-2') },
  { interval: intervalOf(19, 30, 21, 0), subqueues: ids('1-1', '1-2', '2-1') },
];
