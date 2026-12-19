// Calendar feed per subqueue (SPEC §5, §7): one event per planned outage, for calendar apps that
// subscribe to /ics/<sq>.ics. Plain RFC 5545, times in UTC, lines folded at 75 octets.

import { kyivInstant } from './dates';
import type { IsoDate, SubqueueId } from './model';
import type { Strings } from './text';

export interface IcsInput {
  sq: SubqueueId;
  /** Published days, oldest first, with their outages as [start, end] minutes of the Kyiv day. */
  days: [IsoDate, [number, number][]][];
  /** When the source was last fetched; the events' DTSTAMP. */
  stamp: Date;
  /** The site's origin, for the event URL and the UID domain. */
  origin: string;
  s: Strings;
}

/** How often calendar apps that honour it should re-read the feed. */
const REFRESH = 'PT30M';

export function renderIcs(v: IcsInput): string {
  const host = new URL(v.origin).hostname;
  const stamp = utc(v.stamp);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Lampa//Outage schedule//UK',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${text(v.s.icsName(v.sq))}`,
    'X-WR-TIMEZONE:Europe/Kyiv',
    `REFRESH-INTERVAL;VALUE=DURATION:${REFRESH}`,
    `X-PUBLISHED-TTL:${REFRESH}`,
  ];
  for (const [date, intervals] of v.days) {
    for (const [start, end] of intervals) {
      lines.push(
        'BEGIN:VEVENT',
        // Stable per outage: a moved interval is a new event, and the old one disappears from the feed.
        `UID:${v.sq}-${date}-${start}-${end}@${host}`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${utc(kyivInstant(date, start))}`,
        `DTEND:${utc(kyivInstant(date, end))}`,
        `SUMMARY:${text(v.s.icsEvent)}`,
        `DESCRIPTION:${text(v.s.subqueue(v.sq))}`,
        `URL:${v.origin}/${v.sq}`,
        'TRANSP:OPAQUE',
        'END:VEVENT',
      );
    }
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** 20261210T150000Z */
function utc(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** TEXT value escaping (RFC 5545 §3.3.11). */
function text(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Lines longer than 75 octets continue on the next line after a space, never splitting a UTF-8 character. */
function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74; // a continuation line starts with the space
    if (size + n > limit) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join('\r\n ');
}
