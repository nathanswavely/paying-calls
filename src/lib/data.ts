import {
  CARD_LIFE, DAY, KEEP_AFTER, addDays, endOfNow, instant, isClock, isDay, local, standingDays,
} from './time';

/**
 * Paying Calls' data (CONTEXT.md). Who may see what is decided here and nowhere else:
 * `VISIBLE` is the one definition of "shares a Society or is Acquainted", and
 * `OPEN_TO` of which At Homes a Household may see. People are the Hub's, by id.
 */

export const nowSeconds = () => Math.floor(Date.now() / 1000);
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomToken = (n = 16) => b64url(crypto.getRandomValues(new Uint8Array(n)));
const newId = (prefix: string) => prefix + randomToken(12);
export const clean = (v: unknown, max = 200): string => String(v ?? '').trim().slice(0, max);
const changed = (r: D1Result) => (r.meta.changes ?? 0) > 0;

export type Mode = 'drop-in' | 'ask-first';
export const toMode = (v: unknown): Mode => (v === 'ask-first' ? 'ask-first' : 'drop-in');
export type Fold = 'none' | 'visit' | 'congratulation' | 'condolence' | 'leave';
export const FOLDS: { fold: Fold; name: string; means: string }[] = [
  { fold: 'none', name: 'Plain', means: 'Thinking of you' },
  { fold: 'visit', name: 'Visit', means: 'Called, and missed you' },
  { fold: 'congratulation', name: 'Congratulation', means: 'Joy at your news' },
  { fold: 'condolence', name: 'Condolence', means: 'With sympathy' },
  { fold: 'leave', name: 'Taking leave', means: 'Away for a while' },
];
export const toFold = (v: unknown): Fold => FOLDS.find((f) => f.fold === v)?.fold ?? 'none';

export interface Household {
  id: string; name: string; direction: string | null; defaultMode: Mode;
  /** The first day they receive again, while that is still to come. */
  awayUntil: string | null;
  cardLink: string; memberLink: string;
}
export interface Member { personId: string; acts: boolean }
export interface AtHome {
  id: string; householdId: string; householdName: string;
  day: string; starts: string; ends: string; startsAt: number; endsAt: number;
  mode: Mode; societyId: string | null; societyName: string | null; standingId: string | null; calledOff: boolean;
}
export type CallState = 'announced' | 'asked' | 'welcome' | 'not-today';
export interface Call { id: string; atHomeId: string; personId: string; about: string | null; state: CallState }
export interface Card { id: string; householdId: string; personId: string; fromHouseholdId: string | null; fromName: string | null; fold: Fold; leftAt: number }
/** `onDiscord`: At Homes kept to it are posted to a Discord channel (docs/adr/0004). */
export interface Society { id: string; name: string; organizerId: string; onDiscord: boolean }
export interface Standing { id: string; weekday: number; starts: string; ends: string; mode: Mode; societyId: string | null; societyName: string | null }

interface HouseholdRow { id: string; name: string; direction: string | null; default_mode: Mode; away_until: string | null; card_link: string; member_link: string }
const HOUSEHOLD = 'h.id, h.name, h.direction, h.default_mode, h.away_until, h.card_link, h.member_link';
const toHousehold = (r: HouseholdRow): Household => ({
  id: r.id, name: r.name, direction: r.direction, defaultMode: r.default_mode,
  awayUntil: r.away_until && r.away_until > local(nowSeconds()).day ? r.away_until : null,
  cardLink: r.card_link, memberLink: r.member_link,
});

/** The Households ?1 can see, and which can see ?1: Acquainted, or both accepted into one Society. */
const VISIBLE = `SELECT other_id AS id FROM acquaintances WHERE household_id = ?1
  UNION SELECT b.household_id FROM society_households a JOIN society_households b ON b.society_id = a.society_id
    WHERE a.household_id = ?1 AND a.accepted_at IS NOT NULL AND b.accepted_at IS NOT NULL AND b.household_id <> ?1`;
/** Of a visible Household's At Homes (alias `t`), those open to ?1: all, or a Society ?1 is in. */
const OPEN_TO = `t.household_id IN (${VISIBLE}) AND (t.society_id IS NULL OR EXISTS (
  SELECT 1 FROM society_households s WHERE s.society_id = t.society_id AND s.household_id = ?1 AND s.accepted_at IS NOT NULL))`;

// ------------------------------------------------------------------------ Households

/** The Person's Household. Someone listed as Managed who can now sign in begins to act. */
export async function householdOf(db: D1Database, personId: string): Promise<(Household & { introduced: boolean }) | null> {
  const r = await db.prepare(`SELECT ${HOUSEHOLD}, m.acts, m.introduced_at FROM members m JOIN households h ON h.id = m.household_id WHERE m.person_id = ?1`)
    .bind(personId).first<HouseholdRow & { acts: number; introduced_at: number | null }>();
  if (!r) return null;
  if (!r.acts) await db.prepare('UPDATE members SET acts = 1 WHERE person_id = ?1').bind(personId).run();
  return { ...toHousehold(r), introduced: r.introduced_at !== null };
}
export async function introduced(db: D1Database, personId: string) {
  await db.prepare('UPDATE members SET introduced_at = ?2 WHERE person_id = ?1 AND introduced_at IS NULL').bind(personId, nowSeconds()).run();
}
export async function getHousehold(db: D1Database, id: string): Promise<Household | null> {
  const r = await db.prepare(`SELECT ${HOUSEHOLD} FROM households h WHERE h.id = ?1`).bind(id).first<HouseholdRow>();
  return r ? toHousehold(r) : null;
}
export async function householdByLink(db: D1Database, kind: 'card' | 'member', token: string): Promise<Household | null> {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  const r = await db.prepare(`SELECT ${HOUSEHOLD} FROM households h WHERE h.${kind}_link = ?1`).bind(token).first<HouseholdRow>();
  return r ? toHousehold(r) : null;
}
/** Found a Household. Null if they already belong to one. */
export async function foundHousehold(db: D1Database, personId: string, name: string): Promise<string | null> {
  const id = newId('hh_');
  const t = nowSeconds();
  try {
    await db.batch([
      db.prepare('INSERT INTO households (id, name, card_link, member_link, founded_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(id, name, randomToken(), randomToken(), t),
      db.prepare('INSERT INTO members (person_id, household_id, acts, joined_at) VALUES (?1, ?2, 1, ?3)').bind(personId, id, t),
    ]);
    return id;
  } catch (e) {
    if (await householdOf(db, personId)) return null; // the batch rolled back: one Household per Person
    throw e;
  }
}
/** Join, or be listed in, a Household. False if they already belong to one. */
export async function addMember(db: D1Database, householdId: string, personId: string, acts: boolean): Promise<boolean> {
  return changed(await db.prepare('INSERT OR IGNORE INTO members (person_id, household_id, acts, joined_at) VALUES (?1, ?2, ?3, ?4)').bind(personId, householdId, acts ? 1 : 0, nowSeconds()).run());
}
export async function membersOf(db: D1Database, householdId: string): Promise<Member[]> {
  const { results } = await db.prepare('SELECT person_id, acts FROM members WHERE household_id = ?1 ORDER BY acts DESC, joined_at, rowid').bind(householdId).all<{ person_id: string; acts: number }>();
  return results.map((r) => ({ personId: r.person_id, acts: !!r.acts }));
}
/** Those who act, and so those who are told things. */
export async function actingMembers(db: D1Database, householdIds: string[]): Promise<string[]> {
  if (!householdIds.length) return [];
  const { results } = await db.prepare('SELECT person_id FROM members WHERE acts = 1 AND household_id IN (SELECT value FROM json_each(?1)) ORDER BY joined_at, rowid').bind(JSON.stringify(householdIds)).all<{ person_id: string }>();
  return results.map((r) => r.person_id);
}
export async function updateHousehold(db: D1Database, id: string, input: { name: string; direction: string | null; defaultMode: Mode }) {
  await db.prepare('UPDATE households SET name = ?2, direction = ?3, default_mode = ?4 WHERE id = ?1').bind(id, input.name, input.direction, input.defaultMode).run();
}
export async function replaceLink(db: D1Database, id: string, kind: 'card' | 'member') {
  await db.prepare(`UPDATE households SET ${kind}_link = ?2 WHERE id = ?1`).bind(id, randomToken()).run();
}

/**
 * Take someone out of their Household, whether they left, were taken off or were
 * Removed. Their Calls go. If nobody who acts is left the Household dissolves: the
 * Societies it organized pass to their longest-standing other Household, or end with
 * no other, and everything else of its own goes by cascade. Cards already left on other
 * Salvers stay unless they were Removed. Safe to run twice.
 */
export async function takeOut(db: D1Database, personId: string): Promise<{ dissolved: boolean }> {
  const row = await db.prepare('SELECT household_id FROM members WHERE person_id = ?1').bind(personId).first<{ household_id: string }>();
  await db.batch([
    db.prepare('DELETE FROM calls WHERE person_id = ?1').bind(personId),
    db.prepare('DELETE FROM members WHERE person_id = ?1').bind(personId),
  ]);
  if (!row) return { dissolved: false };
  const id = row.household_id;
  if (await db.prepare('SELECT 1 FROM members WHERE household_id = ?1 AND acts = 1').bind(id).first()) return { dissolved: false };
  await db.batch([...handOver(db, id), db.prepare('DELETE FROM households WHERE id = ?1').bind(id)]);
  await clearUnseen(db);
  return { dissolved: true };
}
/** Everything held of a Person the Hub has Removed (swavely-lol ADR-0003). Safe to run twice. */
export async function purgePerson(db: D1Database, personId: string) {
  await takeOut(db, personId);
  await db.batch(['cards', 'choices', 'push_subscriptions'].map((t) => db.prepare(`DELETE FROM ${t} WHERE person_id = ?1`).bind(personId)));
}
/** Pass on, or end, every Society this Household organizes; one alone if `societyId` is given. */
function handOver(db: D1Database, householdId: string, societyId: string | null = null): D1PreparedStatement[] {
  const next = `(SELECT o.household_id FROM society_households o WHERE o.society_id = societies.id AND o.household_id <> ?1 AND o.accepted_at IS NOT NULL ORDER BY o.accepted_at, o.rowid LIMIT 1)`;
  return [
    // Links the old organizer handed out are not the new one's to answer for.
    db.prepare('DELETE FROM society_links WHERE society_id IN (SELECT id FROM societies WHERE organizer_id = ?1 AND (?2 IS NULL OR id = ?2))').bind(householdId, societyId),
    db.prepare(`UPDATE societies SET organizer_id = ${next} WHERE organizer_id = ?1 AND (?2 IS NULL OR id = ?2) AND ${next} IS NOT NULL`).bind(householdId, societyId),
    db.prepare('DELETE FROM societies WHERE organizer_id = ?1 AND (?2 IS NULL OR id = ?2)').bind(householdId, societyId),
  ];
}
/** Forget Calls on At Homes their Caller's Household can no longer see. After any parting. */
async function clearUnseen(db: D1Database) {
  await db.prepare(`DELETE FROM calls WHERE id IN (
    SELECT c.id FROM calls c JOIN at_homes t ON t.id = c.at_home_id LEFT JOIN members m ON m.person_id = c.person_id
    WHERE m.household_id IS NULL
      OR (t.society_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM society_households s WHERE s.society_id = t.society_id AND s.household_id = m.household_id AND s.accepted_at IS NOT NULL))
      OR (NOT EXISTS (SELECT 1 FROM acquaintances a WHERE a.household_id = m.household_id AND a.other_id = t.household_id)
        AND NOT EXISTS (SELECT 1 FROM society_households a JOIN society_households b ON b.society_id = a.society_id
          WHERE a.household_id = m.household_id AND b.household_id = t.household_id AND a.accepted_at IS NOT NULL AND b.accepted_at IS NOT NULL)))`).run();
}

// ------------------------------------------------------------------- who sees whom

export async function visibleHouseholds(db: D1Database, householdId: string): Promise<(Household & { acquainted: boolean })[]> {
  const { results } = await db.prepare(`SELECT ${HOUSEHOLD}, EXISTS (SELECT 1 FROM acquaintances a WHERE a.household_id = ?1 AND a.other_id = h.id) AS acquainted
    FROM households h WHERE h.id IN (${VISIBLE}) ORDER BY h.name COLLATE NOCASE`).bind(householdId).all<HouseholdRow & { acquainted: number }>();
  return results.map((r) => ({ ...toHousehold(r), acquainted: !!r.acquainted }));
}
export async function canSee(db: D1Database, householdId: string, otherId: string): Promise<boolean> {
  return !!(await db.prepare(`SELECT 1 FROM households WHERE id = ?2 AND id IN (${VISIBLE})`).bind(householdId, otherId).first());
}
export async function areAcquainted(db: D1Database, a: string, b: string): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 FROM acquaintances WHERE household_id = ?1 AND other_id = ?2').bind(a, b).first());
}
export async function endAcquaintance(db: D1Database, a: string, b: string) {
  await db.prepare('DELETE FROM acquaintances WHERE (household_id = ?1 AND other_id = ?2) OR (household_id = ?2 AND other_id = ?1)').bind(a, b).run();
  await clearUnseen(db);
}

// --------------------------------------------------------------------------- At Homes

/** As the Household in `viewer` sees it: a Drop-in is an Ask-first to one that always asks first. */
const atHomeSql = (viewer: string) => `SELECT t.*, EXISTS (SELECT 1 FROM asks_first f WHERE f.household_id = t.household_id AND f.other_id = ${viewer}) AS asks, h.name AS household_name, so.name AS society_name FROM at_homes t
  JOIN households h ON h.id = t.household_id LEFT JOIN societies so ON so.id = t.society_id`;
type Row = Record<string, unknown>;
const toAtHome = (r: Row): AtHome => ({
  id: r.id as string, householdId: r.household_id as string, householdName: r.household_name as string,
  day: r.day as string, starts: r.starts as string, ends: r.ends as string, startsAt: r.starts_at as number, endsAt: r.ends_at as number,
  mode: r.asks ? 'ask-first' : r.mode as Mode, societyId: r.society_id as string | null, societyName: r.society_name as string | null,
  standingId: r.standing_id as string | null, calledOff: r.called_off_at !== null,
});

export interface AtHomeInput { day: string; starts: string; ends: string; mode: Mode; societyId: string | null }

/** What is wrong with a window, in words for the form, or null. */
export function windowProblem(input: AtHomeInput, awayUntil: string | null, t = nowSeconds()): string | null {
  if (!isDay(input.day) || !isClock(input.starts) || !isClock(input.ends)) return 'Give a day, and when you will begin and leave off.';
  if (input.ends <= input.starts) return 'It has to end after it begins, on the same day.';
  if (instant(input.day, input.ends) <= t) return 'That time has already passed.';
  if (input.day > addDays(local(t).day, 366)) return 'That is more than a year away.';
  if (awayUntil && input.day < awayUntil) return 'You are not at home that day. Say you are receiving again first.';
  return null;
}

export async function createAtHome(db: D1Database, householdId: string, input: AtHomeInput, opts: { told?: boolean } = {}): Promise<string> {
  const id = newId('ah_');
  await db.prepare('INSERT INTO at_homes (id, household_id, day, starts, ends, starts_at, ends_at, mode, society_id, told_start) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)')
    .bind(id, householdId, input.day, input.starts, input.ends, instant(input.day, input.starts), instant(input.day, input.ends), input.mode, input.societyId, opts.told ? 1 : 0).run();
  return id;
}
/** A "right now" window of so many hours, from this minute. */
export function nowWindow(hours: number, mode: Mode, societyId: string | null, t = nowSeconds()): AtHomeInput {
  const { day, clock } = local(t);
  return { day, starts: clock, ends: endOfNow(clock, hours), mode, societyId };
}

/** As its own Household set it, or, given `viewerId`, as that Household is to see it. */
export async function getAtHome(db: D1Database, id: string, viewerId: string | null = null): Promise<AtHome | null> {
  const r = await db.prepare(`${atHomeSql('?2')} WHERE t.id = ?1`).bind(id, viewerId).first<Row>();
  return r ? toAtHome(r) : null;
}
/** This Household's own, still to end and not called off. */
export async function ownAtHomes(db: D1Database, householdId: string, t = nowSeconds()): Promise<AtHome[]> {
  const { results } = await db.prepare(`${atHomeSql('NULL')} WHERE t.household_id = ?1 AND t.ends_at > ?2 AND t.called_off_at IS NULL ORDER BY t.starts_at`).bind(householdId, t).all<Row>();
  return results.map(toAtHome);
}
/** Everyone else's that this Household may see, beginning before `until`; one Household's if `of` is given. */
export async function openAtHomes(db: D1Database, householdId: string, until: number, of: string | null = null, t = nowSeconds()): Promise<AtHome[]> {
  const { results } = await db.prepare(`${atHomeSql('?1')} WHERE ${OPEN_TO} AND t.ends_at > ?2 AND t.starts_at < ?3 AND t.called_off_at IS NULL AND (?4 IS NULL OR t.household_id = ?4) ORDER BY t.starts_at, h.name COLLATE NOCASE`)
    .bind(householdId, t, until, of).all<Row>();
  return results.map(toAtHome);
}
export async function mayAttend(db: D1Database, householdId: string, atHomeId: string): Promise<boolean> {
  return !!(await db.prepare(`SELECT 1 FROM at_homes t WHERE t.id = ?2 AND ${OPEN_TO}`).bind(householdId, atHomeId).first());
}
/** The Households an At Home is open to. */
export async function audienceOf(db: D1Database, a: AtHome): Promise<string[]> {
  const { results } = await db.prepare(`SELECT v.id FROM (${VISIBLE}) v WHERE ?2 IS NULL OR EXISTS
    (SELECT 1 FROM society_households s WHERE s.society_id = ?2 AND s.household_id = v.id AND s.accepted_at IS NOT NULL)`).bind(a.householdId, a.societyId).all<{ id: string }>();
  return results.map((r) => r.id);
}

/**
 * Call off these At Homes, returning the Callers to tell. One somebody means to come to
 * stays a while, marked, so they see it; one made by a habit stays too, or the habit
 * would make it again (unless `forgettable`: a pause, which may end early). Any other
 * simply goes.
 */
export async function callOff(db: D1Database, atHomes: AtHome[], opts: { forgettable?: boolean } = {}): Promise<{ atHome: AtHome; callers: string[] }[]> {
  const told: { atHome: AtHome; callers: string[] }[] = [];
  const writes: D1PreparedStatement[] = [];
  const t = nowSeconds();
  for (const a of atHomes) {
    const callers = (await callsOn(db, a.id)).filter((c) => c.state !== 'not-today').map((c) => c.personId);
    // The NOT EXISTS keeps a Call made this very moment from vanishing with its At Home.
    if (!callers.length && (!a.standingId || opts.forgettable)) writes.push(db.prepare('DELETE FROM at_homes WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM calls WHERE at_home_id = ?1)').bind(a.id));
    writes.push(db.prepare('UPDATE at_homes SET called_off_at = ?2 WHERE id = ?1 AND called_off_at IS NULL').bind(a.id, t));
    if (callers.length) told.push({ atHome: a, callers });
  }
  if (writes.length) await db.batch(writes);
  return told;
}

/**
 * Change an At Home. With nobody meaning to come it is simply edited. With a live Call
 * it is called off and a new one made, so that no Caller is moved to a time they never
 * agreed to.
 */
export async function changeAtHome(db: D1Database, a: AtHome, input: AtHomeInput): Promise<{ id: string; told: { atHome: AtHome; callers: string[] }[] }> {
  if (a.day === input.day && a.starts === input.starts && a.ends === input.ends && a.mode === input.mode && a.societyId === input.societyId) return { id: a.id, told: [] };
  const started = instant(input.day, input.starts) <= nowSeconds() ? 1 : 0;
  const edited = await db.prepare(`UPDATE at_homes SET day = ?2, starts = ?3, ends = ?4, starts_at = ?5, ends_at = ?6, mode = ?7, society_id = ?8, told_start = ?9
    WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM calls WHERE at_home_id = ?1 AND state <> 'not-today')`)
    .bind(a.id, input.day, input.starts, input.ends, instant(input.day, input.starts), instant(input.day, input.ends), input.mode, input.societyId, started).run();
  if (changed(edited)) return { id: a.id, told: [] };
  const told = await callOff(db, [a]);
  return { id: await createAtHome(db, a.householdId, input, { told: !!started }), told };
}

// --------------------------------------------------------------------- the habit, the pause

export async function standingOf(db: D1Database, householdId: string): Promise<Standing[]> {
  const { results } = await db.prepare('SELECT s.*, so.name AS society_name FROM standing s LEFT JOIN societies so ON so.id = s.society_id WHERE s.household_id = ?1 ORDER BY s.weekday, s.starts').bind(householdId).all<Row>();
  return results.map((r) => ({ id: r.id as string, weekday: r.weekday as number, starts: r.starts as string, ends: r.ends as string, mode: r.mode as Mode, societyId: r.society_id as string | null, societyName: r.society_name as string | null }));
}
export async function addStanding(db: D1Database, householdId: string, input: { weekday: number; starts: string; ends: string; mode: Mode; societyId: string | null }) {
  await db.prepare('INSERT INTO standing (id, household_id, weekday, starts, ends, mode, society_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
    .bind(newId('st_'), householdId, input.weekday, input.starts, input.ends, input.mode, input.societyId, nowSeconds()).run();
  await makeStanding(db, householdId);
}
/** Give up a habit. Dates nobody means to come to go with it; the others stand. */
export async function endStanding(db: D1Database, householdId: string, id: string) {
  await db.batch([
    db.prepare(`DELETE FROM at_homes WHERE standing_id = ?1 AND household_id = ?2 AND starts_at > ?3 AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.at_home_id = at_homes.id)`).bind(id, householdId, nowSeconds()),
    db.prepare('DELETE FROM standing WHERE id = ?1 AND household_id = ?2').bind(id, householdId),
  ]);
}
/** Make the dated At Homes every habit is owed for the next four weeks. Safe to run any time. */
export async function makeStanding(db: D1Database, householdId: string | null = null, t = nowSeconds()): Promise<number> {
  const today = local(t).day;
  const { results } = await db.prepare(`SELECT s.id, s.household_id, s.weekday, s.starts, s.ends, s.mode, s.society_id, h.away_until,
      (SELECT json_group_array(standing_day) FROM at_homes t WHERE t.standing_id = s.id) AS made
    FROM standing s JOIN households h ON h.id = s.household_id WHERE ?1 IS NULL OR s.household_id = ?1`)
    .bind(householdId).all<{ id: string; household_id: string; weekday: number; starts: string; ends: string; mode: Mode; society_id: string | null; away_until: string | null; made: string }>();
  const writes: D1PreparedStatement[] = [];
  for (const s of results) {
    const made = new Set(JSON.parse(s.made) as string[]);
    for (const day of standingDays(s.weekday, today, s.away_until)) {
      if (made.has(day) || instant(day, s.ends) <= t) continue;
      writes.push(db.prepare(`INSERT OR IGNORE INTO at_homes (id, household_id, day, starts, ends, starts_at, ends_at, mode, society_id, standing_id, standing_day) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?3)`)
        .bind(newId('ah_'), s.household_id, day, s.starts, s.ends, instant(day, s.starts), instant(day, s.ends), s.mode, s.society_id, s.id));
    }
  }
  for (let i = 0; i < writes.length; i += 50) await db.batch(writes.slice(i, i + 50));
  return writes.length;
}
/** Not at home until `until`: everything before it is called off, and habits make nothing in it. */
export async function pause(db: D1Database, householdId: string, until: string) {
  await db.prepare('UPDATE households SET away_until = ?2 WHERE id = ?1').bind(householdId, until).run();
  const within = (await ownAtHomes(db, householdId)).filter((a) => a.day < until);
  const told = await callOff(db, within, { forgettable: true });
  await makeStanding(db, householdId);
  return told;
}
export async function endPause(db: D1Database, householdId: string) {
  await db.prepare('UPDATE households SET away_until = NULL WHERE id = ?1').bind(householdId).run();
  await makeStanding(db, householdId);
}

// ------------------------------------------------------------------------------ Calls

const toCall = (r: Row): Call => ({ id: r.id as string, atHomeId: r.at_home_id as string, personId: r.person_id as string, about: r.about as string | null, state: r.state as CallState });

export async function callsOn(db: D1Database, atHomeId: string): Promise<Call[]> {
  const { results } = await db.prepare('SELECT * FROM calls WHERE at_home_id = ?1 ORDER BY about IS NULL, about, made_at').bind(atHomeId).all<Row>();
  return results.map(toCall);
}
/** Calls on this Household's coming At Homes, for its own members alone. */
export async function callsOnUs(db: D1Database, householdId: string, t = nowSeconds()): Promise<Call[]> {
  const { results } = await db.prepare(`SELECT c.* FROM calls c JOIN at_homes t ON t.id = c.at_home_id
    WHERE t.household_id = ?1 AND t.ends_at > ?2 AND t.called_off_at IS NULL ORDER BY t.starts_at, c.about IS NULL, c.about, c.made_at`).bind(householdId, t).all<Row>();
  return results.map(toCall);
}
/** A Person's own Calls, with the At Home each is on. */
export async function callsBy(db: D1Database, personId: string): Promise<{ call: Call; atHome: AtHome }[]> {
  const { results } = await db.prepare(`SELECT c.id AS call_id, c.about AS call_about, c.state AS call_state, x.* FROM calls c JOIN (${atHomeSql('(SELECT household_id FROM members WHERE person_id = ?1)')}) x ON x.id = c.at_home_id
    WHERE c.person_id = ?1 AND c.dismissed = 0 ORDER BY x.starts_at`).bind(personId).all<Row>();
  return results.map((r) => ({ call: { id: r.call_id as string, atHomeId: r.id as string, personId, about: r.call_about as string | null, state: r.call_state as CallState }, atHome: toAtHome(r) }));
}
/** Is this a Call that came to nothing, so that a Card might do instead? An unanswered ask is a no. */
export function cameToNothing(call: Call, atHome: AtHome, t = nowSeconds()): 'called-off' | 'not-today' | 'unanswered' | 'over' | null {
  if (call.state === 'not-today') return 'not-today';
  if (atHome.calledOff) return 'called-off';
  if (atHome.endsAt > t) return null;
  return call.state === 'asked' ? 'unanswered' : 'over';
}
/** Announce, or ask, by `a` as the Caller's Household sees it. False if they already have, or the At Home is over or called off. */
export async function makeCall(db: D1Database, a: AtHome, personId: string, about: string | null): Promise<boolean> {
  return changed(await db.prepare(`INSERT OR IGNORE INTO calls (id, at_home_id, person_id, about, state, made_at)
    SELECT ?1, t.id, ?3, ?4, ?6, ?5 FROM at_homes t WHERE t.id = ?2 AND t.called_off_at IS NULL AND t.ends_at > ?5`)
    .bind(newId('ca_'), a.id, personId, about, nowSeconds(), a.mode === 'ask-first' ? 'asked' : 'announced').run());
}
export async function withdrawCall(db: D1Database, atHomeId: string, personId: string): Promise<boolean> {
  return changed(await db.prepare(`DELETE FROM calls WHERE at_home_id = ?1 AND person_id = ?2 AND state <> 'not-today'
    AND EXISTS (SELECT 1 FROM at_homes t WHERE t.id = ?1 AND t.called_off_at IS NULL AND t.ends_at > ?3)`).bind(atHomeId, personId, nowSeconds()).run());
}
/** Welcome, or not today. Returns the Caller if the answer is new. */
export async function answerCall(db: D1Database, a: AtHome, callId: string, state: 'welcome' | 'not-today'): Promise<string | null> {
  const r = await db.prepare(`UPDATE calls SET state = ?3 WHERE id = ?1 AND at_home_id = ?2 AND state IN ('asked', 'welcome', 'not-today') AND state <> ?3 RETURNING person_id`)
    .bind(callId, a.id, state).first<{ person_id: string }>();
  return r?.person_id ?? null;
}
export async function dismissCall(db: D1Database, callId: string, personId: string) {
  await db.prepare('UPDATE calls SET dismissed = 1 WHERE id = ?1 AND person_id = ?2').bind(callId, personId).run();
}

// ------------------------------------------------------------------------------ Cards

const CARD = `SELECT c.*, h.name AS from_name FROM cards c LEFT JOIN households h ON h.id = c.from_household_id`;
const toCard = (r: Row): Card => ({ id: r.id as string, householdId: r.household_id as string, personId: r.person_id as string, fromHouseholdId: r.from_household_id as string | null, fromName: r.from_name as string | null, fold: r.fold as Fold, leftAt: r.left_at as number });

/**
 * Leave a Card. The caller has checked they may (can see the Household, or hold its
 * link). One a day from each Person to each Household: another replaces it, and says so,
 * so that nobody is told twice.
 */
export async function leaveCard(db: D1Database, input: { to: string; personId: string; from: string; fold: Fold }): Promise<{ fresh: boolean }> {
  const t = nowSeconds();
  const [gone] = await db.batch([
    db.prepare('DELETE FROM cards WHERE household_id = ?1 AND person_id = ?2 AND left_at > ?3').bind(input.to, input.personId, t - DAY),
    db.prepare('INSERT INTO cards (id, household_id, person_id, from_household_id, fold, left_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(newId('cd_'), input.to, input.personId, input.from, input.fold, t),
  ]);
  return { fresh: !changed(gone) };
}

export async function salverOf(db: D1Database, householdId: string, t = nowSeconds()): Promise<Card[]> {
  const { results } = await db.prepare(`${CARD} WHERE c.household_id = ?1 AND c.left_at > ?2 ORDER BY c.left_at DESC, c.rowid DESC LIMIT 200`).bind(householdId, t - CARD_LIFE).all<Row>();
  return results.map(toCard);
}
/** Has this Household left a Card on that one, still lying there? */
export async function hasCardOn(db: D1Database, from: string, to: string, t = nowSeconds()): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 FROM cards WHERE from_household_id = ?1 AND household_id = ?2 AND left_at > ?3').bind(from, to, t - CARD_LIFE).first());
}
export async function takeOffSalver(db: D1Database, householdId: string, cardId: string) {
  await db.prepare('DELETE FROM cards WHERE id = ?1 AND household_id = ?2').bind(cardId, householdId).run();
}
/** Return a Card on our Salver: one of ours goes back, and the two Households are Acquainted. */
export async function returnCard(db: D1Database, householdId: string, personId: string, cardId: string): Promise<{ to: string; name: string; fresh: boolean } | null> {
  const card = (await salverOf(db, householdId)).find((c) => c.id === cardId);
  if (!card?.fromHouseholdId || card.fromHouseholdId === householdId) return null;
  const { fresh } = await leaveCard(db, { to: card.fromHouseholdId, personId, from: householdId, fold: 'none' });
  const t = nowSeconds();
  await db.batch([[householdId, card.fromHouseholdId], [card.fromHouseholdId, householdId]].map(([a, b]) =>
    db.prepare('INSERT OR IGNORE INTO acquaintances (household_id, other_id, since) VALUES (?1, ?2, ?3)').bind(a, b, t)));
  return { to: card.fromHouseholdId, name: card.fromName ?? 'They', fresh };
}

// -------------------------------------------------------------------------- Societies

const toSociety = (r: Row): Society => ({ id: r.id as string, name: r.name as string, organizerId: r.organizer_id as string, onDiscord: !!r.on_discord });
const ON_DISCORD = 'EXISTS (SELECT 1 FROM society_channels c WHERE c.society_id = s.id) AS on_discord';

export async function societiesOf(db: D1Database, householdId: string): Promise<{ joined: Society[]; invited: Society[] }> {
  const { results } = await db.prepare(`SELECT s.*, m.accepted_at, ${ON_DISCORD} FROM societies s JOIN society_households m ON m.society_id = s.id WHERE m.household_id = ?1 ORDER BY s.name COLLATE NOCASE`).bind(householdId).all<Row>();
  return { joined: results.filter((r) => r.accepted_at !== null).map(toSociety), invited: results.filter((r) => r.accepted_at === null).map(toSociety) };
}
/** A Society as one of its Households, or one invited, sees it; null to anyone else. */
export async function getSociety(db: D1Database, id: string, householdId: string): Promise<{ society: Society; accepted: boolean; households: { id: string; name: string; accepted: boolean }[] } | null> {
  const [s, m] = await db.batch<Row>([
    db.prepare(`SELECT s.*, ${ON_DISCORD} FROM societies s WHERE s.id = ?1`).bind(id),
    db.prepare('SELECT h.id, h.name, m.accepted_at FROM society_households m JOIN households h ON h.id = m.household_id WHERE m.society_id = ?1 ORDER BY m.accepted_at IS NULL, m.accepted_at, h.name').bind(id),
  ]);
  const me = m.results.find((r) => r.id === householdId);
  if (!s.results[0] || !me) return null;
  return { society: toSociety(s.results[0]), accepted: me.accepted_at !== null, households: m.results.map((r) => ({ id: r.id as string, name: r.name as string, accepted: r.accepted_at !== null })) };
}
export async function createSociety(db: D1Database, householdId: string, name: string): Promise<string> {
  const id = newId('so_');
  const t = nowSeconds();
  await db.batch([
    db.prepare('INSERT INTO societies (id, name, organizer_id, created_at) VALUES (?1, ?2, ?3, ?4)').bind(id, name, householdId, t),
    db.prepare('INSERT INTO society_households (society_id, household_id, invited_at, accepted_at) VALUES (?1, ?2, ?3, ?3)').bind(id, householdId, t),
  ]);
  return id;
}
export async function renameSociety(db: D1Database, id: string, name: string) {
  await db.prepare('UPDATE societies SET name = ?2 WHERE id = ?1').bind(id, name).run();
}
/**
 * Whom an organizer may bring in: Households they can see, and those whose Card lies on
 * their Salver. So a friend group needs one link in the group chat, a Card back from
 * each, and one invitation; there is still no directory.
 */
export async function mayInvite(db: D1Database, householdId: string, societyId: string): Promise<{ id: string; name: string }[]> {
  const { results } = await db.prepare(`SELECT h.id, h.name FROM households h
    WHERE (h.id IN (${VISIBLE}) OR h.id IN (SELECT from_household_id FROM cards WHERE household_id = ?1 AND left_at > ?3)) AND h.id <> ?1
      AND NOT EXISTS (SELECT 1 FROM society_households m WHERE m.society_id = ?2 AND m.household_id = h.id)
    ORDER BY h.name COLLATE NOCASE`).bind(householdId, societyId, nowSeconds() - CARD_LIFE).all<{ id: string; name: string }>();
  return results;
}
export async function invite(db: D1Database, organizerId: string, societyId: string, ids: string[]): Promise<string[]> {
  const allowed = (await mayInvite(db, organizerId, societyId)).filter((h) => ids.includes(h.id)).map((h) => h.id);
  if (allowed.length) await db.batch(allowed.map((h) => db.prepare('INSERT OR IGNORE INTO society_households (society_id, household_id, invited_at) VALUES (?1, ?2, ?3)').bind(societyId, h, nowSeconds())));
  return allowed;
}
export async function acceptSociety(db: D1Database, societyId: string, householdId: string): Promise<boolean> {
  return changed(await db.prepare('UPDATE society_households SET accepted_at = ?3 WHERE society_id = ?1 AND household_id = ?2 AND accepted_at IS NULL').bind(societyId, householdId, nowSeconds()).run());
}
/**
 * A Household leaves a Society, declines it, or is taken out by the organizer. Its At
 * Homes kept to that Society are called off, never widened to everyone; if it was the
 * organizer, the longest-standing other takes over.
 */
export async function leaveSociety(db: D1Database, societyId: string, householdId: string) {
  const kept = (await ownAtHomes(db, householdId)).filter((a) => a.societyId === societyId);
  await db.prepare('DELETE FROM standing WHERE household_id = ?1 AND society_id = ?2').bind(householdId, societyId).run();
  const told = await callOff(db, kept);
  await db.batch([
    ...handOver(db, householdId, societyId),
    db.prepare('DELETE FROM society_households WHERE society_id = ?1 AND household_id = ?2').bind(societyId, householdId),
  ]);
  await clearUnseen(db);
  return told;
}

// ------------------------------------------------------------------------------- cron

/** Forget At Homes, with their Calls, a day after they end, and Cards after a month (docs/adr/0003). */
export async function forget(db: D1Database, t = nowSeconds()): Promise<number> {
  const r = await db.batch([
    db.prepare('DELETE FROM at_homes WHERE ends_at <= ?1').bind(t - KEEP_AFTER),
    db.prepare('DELETE FROM cards WHERE left_at <= ?1').bind(t - CARD_LIFE),
    db.prepare('UPDATE households SET away_until = NULL WHERE away_until <= ?1').bind(local(t).day),
    db.prepare('DELETE FROM society_links WHERE expires_at <= ?1').bind(t),
    db.prepare('DELETE FROM society_asks WHERE asked_at <= ?1').bind(t - CARD_LIFE),
  ]);
  return (r[0].meta.changes ?? 0) + (r[1].meta.changes ?? 0);
}
/** At Homes that have just begun and whose friends have not been told; each is claimed once. */
export async function claimBeginning(db: D1Database, t = nowSeconds()): Promise<AtHome[]> {
  const { results } = await db.prepare('UPDATE at_homes SET told_start = 1 WHERE told_start = 0 AND called_off_at IS NULL AND starts_at <= ?1 AND ends_at > ?1 RETURNING id').bind(t).all<{ id: string }>();
  return (await Promise.all(results.map((r) => getAtHome(db, r.id)))).filter((a): a is AtHome => !!a);
}

// ------------------------------------------------------- links into a Society (ADR-0005)

export type LinkKind = 'one' | 'group' | 'ask';
export interface SocietyLink { token: string; kind: LinkKind; asksFirst: boolean; expiresAt: number }
const LINK_LIFE = 7 * 86400;
const toLink = (r: Row): SocietyLink => ({ token: r.token as string, kind: r.kind as LinkKind, asksFirst: !!r.asks_first, expiresAt: r.expires_at as number });

export async function linksOf(db: D1Database, societyId: string, t = nowSeconds()): Promise<SocietyLink[]> {
  const { results } = await db.prepare('SELECT * FROM society_links WHERE society_id = ?1 AND expires_at > ?2 ORDER BY made_at DESC, rowid DESC').bind(societyId, t).all<Row>();
  return results.map(toLink);
}
export async function makeLink(db: D1Database, societyId: string, kind: LinkKind, asksFirst: boolean, t = nowSeconds()) {
  await db.prepare('INSERT INTO society_links (token, society_id, kind, asks_first, made_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
    .bind(randomToken(), societyId, kind, kind === 'one' && asksFirst ? 1 : 0, t, t + LINK_LIFE).run();
}
export async function endLink(db: D1Database, societyId: string, token: string) {
  await db.prepare('DELETE FROM society_links WHERE society_id = ?1 AND token = ?2').bind(societyId, token).run();
}
/** When someone is taken out: a link they may still have in a chat would let them straight back. */
export async function endGroupLinks(db: D1Database, societyId: string) {
  await db.prepare("DELETE FROM society_links WHERE society_id = ?1 AND kind = 'group'").bind(societyId).run();
}
export async function societyByLink(db: D1Database, token: string, t = nowSeconds()): Promise<{ society: Society; kind: LinkKind } | null> {
  const r = await db.prepare(`SELECT s.*, ${ON_DISCORD}, l.kind FROM society_links l JOIN societies s ON s.id = l.society_id WHERE l.token = ?1 AND l.expires_at > ?2`).bind(token, t).first<Row>();
  return r ? { society: toSociety(r), kind: r.kind as LinkKind } : null;
}
/** Straight in, by a link that allows it. All in one transaction, so a link for one admits one. */
export async function joinByLink(db: D1Database, token: string, householdId: string, t = nowSeconds()): Promise<boolean> {
  const live = "l.token = ?1 AND l.expires_at > ?3 AND l.kind IN ('one', 'group')";
  const [, joined] = await db.batch([
    db.prepare(`INSERT OR IGNORE INTO asks_first (household_id, other_id) SELECT s.organizer_id, ?2 FROM society_links l JOIN societies s ON s.id = l.society_id WHERE ${live} AND l.asks_first = 1 AND s.organizer_id <> ?2`).bind(token, householdId, t),
    db.prepare(`INSERT INTO society_households (society_id, household_id, invited_at, accepted_at) SELECT l.society_id, ?2, ?3, ?3 FROM society_links l WHERE ${live}
      ON CONFLICT (society_id, household_id) DO UPDATE SET accepted_at = ?3 WHERE accepted_at IS NULL`).bind(token, householdId, t),
    db.prepare("DELETE FROM society_links WHERE token = ?1 AND kind = 'one'").bind(token),
  ]);
  return changed(joined);
}
/** True if this is a new ask, for the organizer to be told of. */
export async function askToJoin(db: D1Database, societyId: string, householdId: string): Promise<boolean> {
  return changed(await db.prepare('INSERT OR IGNORE INTO society_asks (society_id, household_id, asked_at) VALUES (?1, ?2, ?3)').bind(societyId, householdId, nowSeconds()).run());
}
export async function hasAsked(db: D1Database, societyId: string, householdId: string): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 FROM society_asks WHERE society_id = ?1 AND household_id = ?2').bind(societyId, householdId).first());
}
/** Those waiting on the organizer. */
export async function asksOf(db: D1Database, societyId: string): Promise<{ id: string; name: string }[]> {
  const { results } = await db.prepare(`SELECT h.id, h.name FROM society_asks a JOIN households h ON h.id = a.household_id WHERE a.society_id = ?1 AND a.declined = 0
    AND NOT EXISTS (SELECT 1 FROM society_households m WHERE m.society_id = ?1 AND m.household_id = a.household_id AND m.accepted_at IS NOT NULL) ORDER BY a.asked_at`).bind(societyId).all<{ id: string; name: string }>();
  return results;
}
export async function letIn(db: D1Database, societyId: string, householdId: string, t = nowSeconds()): Promise<boolean> {
  const [joined] = await db.batch([
    db.prepare(`INSERT INTO society_households (society_id, household_id, invited_at, accepted_at) SELECT society_id, household_id, ?3, ?3 FROM society_asks WHERE society_id = ?1 AND household_id = ?2 AND declined = 0
      ON CONFLICT (society_id, household_id) DO UPDATE SET accepted_at = ?3 WHERE accepted_at IS NULL`).bind(societyId, householdId, t),
    db.prepare('DELETE FROM society_asks WHERE society_id = ?1 AND household_id = ?2 AND declined = 0').bind(societyId, householdId),
  ]);
  return changed(joined);
}
export async function turnDown(db: D1Database, societyId: string, householdId: string) {
  await db.prepare('UPDATE society_asks SET declined = 1 WHERE society_id = ?1 AND household_id = ?2').bind(societyId, householdId).run();
}

// --------------------------------------------------------- always asks first (ADR-0006)

export async function alwaysAsks(db: D1Database, householdId: string, otherId: string): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 FROM asks_first WHERE household_id = ?1 AND other_id = ?2').bind(householdId, otherId).first());
}
export async function setAlwaysAsks(db: D1Database, householdId: string, otherId: string, on: boolean) {
  await db.prepare(on ? 'INSERT OR IGNORE INTO asks_first (household_id, other_id) VALUES (?1, ?2)' : 'DELETE FROM asks_first WHERE household_id = ?1 AND other_id = ?2').bind(householdId, otherId).run();
}
export async function whoAlwaysAsks(db: D1Database, householdId: string): Promise<Set<string>> {
  const { results } = await db.prepare('SELECT other_id FROM asks_first WHERE household_id = ?1').bind(householdId).all<{ other_id: string }>();
  return new Set(results.map((r) => r.other_id));
}
