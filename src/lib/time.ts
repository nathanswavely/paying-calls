/**
 * Time in Paying Calls. A Household says "Saturday, two until four", so days and times
 * are kept as wall-clock text and the instants are worked out here, once per write.
 * Everyone is taken to be in one zone, ZONE: these are calls on neighbours. Pure, so
 * scripts/test-rules.ts can check it without a Worker.
 */

export const ZONE = 'America/New_York';
export const DAY = 86_400;
/** Standing At Homes are made this many days ahead: four weeks. */
export const AHEAD_DAYS = 28;
/** An At Home, and every Call on it, is deleted this long after it ends (docs/adr/0003). */
export const KEEP_AFTER = DAY;
/** A Card lies on the Salver this long. */
export const CARD_LIFE = 30 * DAY;

export function isDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return t.getUTCMonth() === +m[2] - 1 && t.getUTCDate() === +m[3];
}
export const isClock = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** How far ahead of UTC `tz` is at this instant, in milliseconds. */
function offset(ms: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(ms / 1000) * 1000;
}

/** The day and clock in ZONE at this instant. */
export function local(seconds: number, tz = ZONE): { day: string; clock: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(seconds * 1000));
  const v = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return { day: `${v('year')}-${v('month')}-${v('day')}`, clock: `${v('hour')}:${v('minute')}` };
}

/**
 * The instant (unix seconds) a day and clock in ZONE name. In the hour a spring-forward
 * skips, the time an hour later; in the hour a fall-back repeats, the first of the two.
 */
export function instant(day: string, clock: string, tz = ZONE): number {
  const [y, mo, d] = day.split('-').map(Number);
  const [h, mi] = clock.split(':').map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const first = asUtc - offset(asUtc, tz);
  const second = asUtc - offset(first, tz);
  const earlier = Math.min(first, second);
  const back = local(earlier / 1000, tz);
  return Math.floor((back.day === day && back.clock === clock ? earlier : Math.max(first, second)) / 1000);
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
/** 0 is Sunday. */
export function weekdayOf(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The dates a habit falls on, from `today` for four weeks, leaving out those before `awayUntil`. */
export function standingDays(weekday: number, today: string, awayUntil: string | null): string[] {
  const days: string[] = [];
  for (let i = 0; i < AHEAD_DAYS; i++) {
    const day = addDays(today, i);
    if (weekdayOf(day) === weekday && !(awayUntil && day < awayUntil)) days.push(day);
  }
  return days;
}

/** When a "right now" At Home of this many hours ends: to the quarter hour, never past midnight. */
export function endOfNow(clock: string, hours: number): string {
  const [h, m] = clock.split(':').map(Number);
  const end = Math.min(Math.round((h * 60 + m + hours * 60) / 15) * 15, 23 * 60 + 59);
  return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
}

/** Half-hours a Caller may say they'll come about, within the window. */
export function halfHours(starts: string, ends: string): string[] {
  const min = (c: string) => Number(c.slice(0, 2)) * 60 + Number(c.slice(3));
  const out: string[] = [];
  for (let t = Math.ceil(min(starts) / 30) * 30; t < min(ends); t += 30) out.push(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
  return out;
}

/** The Thursday whose email is due at this moment (from nine that morning, all that day), or null. */
export function weeklyDue(t: number): string | null {
  const { day, clock } = local(t);
  return weekdayOf(day) === 4 && clock >= '09:00' ? day : null;
}

// ---------------------------------------------------------------------- in words

const HOURS = ['twelve', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];

/** "two", "half past one", "a quarter to three", "noon"; anything odder in figures ("2:10"). */
export function clockWords(clock: string): string {
  const [h, m] = clock.split(':').map(Number);
  if (m === 0) return h === 0 ? 'midnight' : h === 12 ? 'noon' : HOURS[h % 12];
  if (m === 30) return `half past ${HOURS[h % 12]}`;
  if (m === 15) return `a quarter past ${HOURS[h % 12]}`;
  if (m === 45) return `a quarter to ${HOURS[(h + 1) % 12]}`;
  if (h === 23 && m === 59) return 'midnight';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}`;
}

/** Which part of the day, said only when the hours alone would mislead: calls are an afternoon affair. */
function partOfDay(starts: string, ends: string): string {
  if (ends < '12:00') return ' in the morning';
  if (starts >= '17:00') return ' in the evening';
  return '';
}

/** "two until four", "seven until nine in the evening". */
export const spanWords = (starts: string, ends: string) => `${clockWords(starts)} until ${clockWords(ends)}${partOfDay(starts, ends)}`;

/** "9 January" */
export function dateWords(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' });
}
/** "yesterday", "today", "tomorrow", "Saturday" within the week, then "Saturday 9 January". */
export function dayWords(day: string, today: string): string {
  if (day === today) return 'today';
  if (day === addDays(today, 1)) return 'tomorrow';
  if (day === addDays(today, -1)) return 'yesterday';
  const name = WEEKDAYS[weekdayOf(day)];
  return day > today && day < addDays(today, 7) ? name : `${name} ${dateWords(day)}`;
}
/** "Saturday, two until four" */
export const whenWords = (a: { day: string; starts: string; ends: string }, today: string) => `${dayWords(a.day, today)}, ${spanWords(a.starts, a.ends)}`;

export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "are" for a plural Household ("The Swavelys", "Ada and Tom"), "is" for one that isn't ("Chestnut House"). */
export const areOrIs = (name: string) => (/^the\b.*s$/i.test(name.trim()) || /&|\band\b/i.test(name) ? 'are' : 'is');
