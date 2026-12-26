import { waitUntil } from 'cloudflare:workers';
import type { Person } from '@swavely-lol/kit/contract';
import {
  actingMembers, audienceOf, claimBeginning, nowSeconds, openAtHomes, whoAlwaysAsks, FOLDS, type AtHome, type Fold, type Household, type Society,
} from './data';
import { isPushService, sendPush, type Subscription, type Vapid } from './push';
import { DAY, areOrIs, capital, clockWords, dayWords, local, spanWords, weeklyDue, whenWords } from './time';

/**
 * Who is told what, and how. Urgent things go by push; a Person with no device of theirs
 * set up gets an email in its place, sent by the Hub (swavely-lol ADR-0001), except where
 * an email would arrive too late to be any use. Slow things are always email. Each kind
 * is a choice each Person makes for themselves.
 */

export type Kind = 'now' | 'planned' | 'calls' | 'answers' | 'cards' | 'society' | 'weekly';
interface KindInfo { kind: Kind; by: 'push' | 'email'; label: string; hint: string; on: boolean; orEmail?: boolean }
export const KINDS: KindInfo[] = [
  { kind: 'now', by: 'push', on: true, label: 'Someone is at home right now', hint: 'When a Household puts out an At Home on the spot. Never by email.' },
  { kind: 'planned', by: 'push', on: false, label: 'A planned At Home is beginning', hint: 'Each one you could call at, as it begins. Never by email.' },
  { kind: 'calls', by: 'push', on: true, orEmail: true, label: 'Someone means to call on us', hint: 'Or asks to, or can no longer come.' },
  { kind: 'answers', by: 'push', on: true, orEmail: true, label: 'An answer to my Call', hint: 'Welcome, not today, or the At Home was called off.' },
  { kind: 'cards', by: 'push', on: true, orEmail: true, label: 'A Card on our Salver', hint: 'Or one of yours returned.' },
  { kind: 'society', by: 'email', on: true, label: 'Societies', hint: 'An invitation to one, a Household joining or asking to join, or one connecting to Discord.' },
  { kind: 'weekly', by: 'email', on: true, label: 'Who is at home this week', hint: 'Thursday mornings, if anyone is. Off by itself once you have notifications on a device.' },
];

export type Choices = Record<Kind, boolean>;
interface Wants { choices: Choices; devices: Subscription[] }

/** What each of these People has chosen, or the default, and the devices they have set up. */
export async function wantsOf(db: D1Database, personIds: string[]): Promise<Map<string, Wants>> {
  const ids = JSON.stringify(personIds);
  const [chosen, subs] = await db.batch<Record<string, unknown>>([
    db.prepare('SELECT * FROM choices WHERE person_id IN (SELECT value FROM json_each(?1))').bind(ids),
    db.prepare('SELECT person_id, endpoint, p256dh, auth FROM push_subscriptions WHERE person_id IN (SELECT value FROM json_each(?1))').bind(ids),
  ]);
  return new Map(personIds.map((id) => {
    const row = chosen.results.find((r) => r.person_id === id);
    const devices = subs.results.filter((r) => r.person_id === id).map((r) => ({ endpoint: r.endpoint as string, p256dh: r.p256dh as string, auth: r.auth as string }));
    const choices = Object.fromEntries(KINDS.map((k) => {
      const v = row?.[k.kind];
      return [k.kind, v === null || v === undefined ? (k.kind === 'weekly' ? devices.length === 0 : k.on) : !!v];
    })) as Choices;
    return [id, { choices, devices }];
  }));
}
export async function saveChoices(db: D1Database, personId: string, c: Choices) {
  await db.prepare(`INSERT INTO choices (person_id, now, planned, calls, answers, cards, society, weekly) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
    ON CONFLICT (person_id) DO UPDATE SET now = ?2, planned = ?3, calls = ?4, answers = ?5, cards = ?6, society = ?7, weekly = ?8`)
    .bind(personId, ...KINDS.map((k) => (c[k.kind] ? 1 : 0))).run();
}

export const vapidOf = (env: ToolEnv): Vapid | null =>
  env.VAPID_PUBLIC_KEY?.trim() && env.VAPID_PRIVATE_KEY?.trim() ? { publicKey: env.VAPID_PUBLIC_KEY.trim(), privateKey: env.VAPID_PRIVATE_KEY.trim() } : null;

interface Word { title: string; body: string; path: string; label: string; ttl?: number; tag?: string }

/** Tell these People one thing, each as they have chosen. */
export async function tell(env: ToolEnv, personIds: string[], kind: Kind, word: Word): Promise<void> {
  const ids = [...new Set(personIds)];
  if (!ids.length) return;
  const info = KINDS.find((k) => k.kind === kind)!;
  const keys = vapidOf(env);
  const byEmail: string[] = [];
  let pushed = 0;
  await Promise.all([...(await wantsOf(env.DB, ids))].map(async ([id, w]) => {
    if (!w.choices[kind]) return;
    if (info.by === 'email') return void byEmail.push(id);
    let reached = false;
    if (keys) {
      await Promise.all(w.devices.filter((d) => isPushService(d.endpoint, env.PUSH_TEST_ORIGIN)).map(async (d) => {
        const r = await sendPush(d, keys, { title: word.title, body: word.body, path: word.path, tag: word.tag }, word.ttl ?? DAY);
        if (r === 'sent') { reached = true; pushed++; }
        if (r === 'gone') await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?1').bind(d.endpoint).run();
      }));
    }
    if (!reached && info.orEmail) byEmail.push(id);
  }));
  console.log(`notice ${kind}: ${pushed} pushed, ${byEmail.length} by email`);
  if (byEmail.length) await env.HUB.notify(byEmail, { subject: word.title, lines: [word.body], cta: { label: word.label, path: word.path } });
}

/** Do this after the page has been sent; nobody waits on a push service to see their page. */
export function later(work: Promise<unknown>) {
  waitUntil(work.catch((e) => console.error('notice failed', e)));
}

const P = (path: string) => `/calls${path}`;
const today = () => local(nowSeconds()).day;

// ------------------------------------------------------------------------- the words

export async function tellNow(env: ToolEnv, a: AtHome) {
  await tellAtHome(env, a, 'now', `Now, until ${clockWords(a.ends)}.`);
}
/** Everyone it is open to, each told Drop in or Ask first as it is for them (docs/adr/0006). */
async function tellAtHome(env: ToolEnv, a: AtHome, kind: Kind, until: string) {
  const asks = await whoAlwaysAsks(env.DB, a.householdId);
  const audience = await audienceOf(env.DB, a);
  for (const dropIn of [true, false]) {
    const people = await actingMembers(env.DB, audience.filter((id) => (a.mode === 'drop-in' && !asks.has(id)) === dropIn));
    await tell(env, people, kind, {
      title: `${a.householdName} ${areOrIs(a.householdName)} at home`, body: `${until} ${dropIn ? 'Drop in.' : 'Ask first.'}`,
      path: P(`/a/${a.id}`), label: 'See the At Home', ttl: a.endsAt - nowSeconds(), tag: a.id,
    });
  }
}
export async function tellCall(env: ToolEnv, a: AtHome, caller: Person, about: string | null) {
  const asks = a.mode === 'ask-first';
  await tell(env, await actingMembers(env.DB, [a.householdId]), 'calls', {
    title: asks ? `${caller.name} asks to call` : `${caller.name} means to call`,
    body: `${capital(dayWords(a.day, today()))}${about ? `, about ${clockWords(about)}` : `, ${spanWords(a.starts, a.ends)}`}.${asks ? ' Unanswered, it is a no.' : ''}`,
    path: P(`/a/${a.id}`), label: asks ? 'Answer' : 'See who is calling', ttl: a.endsAt - nowSeconds(),
  });
}
export async function tellWithdrawn(env: ToolEnv, a: AtHome, caller: Person) {
  await tell(env, await actingMembers(env.DB, [a.householdId]), 'calls', {
    title: `${caller.name} can't call after all`, body: `They had meant to come ${whenWords(a, today())}.`, path: P(`/a/${a.id}`), label: 'See the At Home', ttl: a.endsAt - nowSeconds(),
  });
}
export async function tellAnswer(env: ToolEnv, a: AtHome, personId: string, state: 'welcome' | 'not-today') {
  await tell(env, [personId], 'answers', state === 'welcome'
    ? { title: `${a.householdName} would be glad to see you`, body: `${capital(whenWords(a, today()))}.`, path: P(`/a/${a.id}`), label: 'See the At Home', ttl: a.endsAt - nowSeconds() }
    : { title: `${a.householdName}: not today`, body: 'You might leave a Card instead.', path: P('/'), label: 'Leave a Card' });
}
export async function tellCalledOff(env: ToolEnv, told: { atHome: AtHome; callers: string[] }[]) {
  for (const { atHome: a, callers } of told) {
    await tell(env, callers, 'answers', {
      title: `${a.householdName} ${areOrIs(a.householdName)} not at home after all`, body: `They called off ${whenWords(a, today())}.`, path: P('/'), label: 'Leave a Card instead',
    });
  }
}
export async function tellCard(env: ToolEnv, to: string, from: Person, fromHousehold: string, fold: Fold, returned = false) {
  const means = FOLDS.find((f) => f.fold === fold)!;
  await tell(env, await actingMembers(env.DB, [to]), 'cards', {
    title: returned ? `${from.name} returned your Card` : `${from.name} left a Card`,
    body: returned ? `You and ${fromHousehold} are now acquainted.` : `Of ${fromHousehold}. ${fold === 'none' ? means.means : `${means.name}: ${means.means.charAt(0).toLowerCase()}${means.means.slice(1)}`}.`,
    path: P('/salver'), label: 'See the Salver',
  });
}
export async function tellInvited(env: ToolEnv, s: Society, organizer: Household, householdIds: string[]) {
  await tell(env, await actingMembers(env.DB, householdIds), 'society', {
    title: `An invitation to ${s.name}`,
    body: `${organizer.name} would like your Household in ${s.name}, a Society on Paying Calls. Every Household in it sees the others' At Homes. Any one of you can accept.`,
    path: P(`/societies/${s.id}`), label: 'See the invitation',
  });
}
export async function tellJoined(env: ToolEnv, s: Society, joined: Pick<Household, 'id' | 'name'>, others: string[]) {
  await tell(env, await actingMembers(env.DB, others), 'society', {
    title: `${joined.name} joined ${s.name}`, body: `They now see your At Homes and where to find you, and you see theirs.`, path: P(`/households/${joined.id}`), label: `See ${joined.name}`,
  });
}

/** Someone with an "ask me first" link would like to be in. */
export async function tellAsked(env: ToolEnv, s: Society, asking: Household) {
  await tell(env, await actingMembers(env.DB, [s.organizerId]), 'society', {
    title: `${asking.name} would like to join ${s.name}`, body: 'They opened your link. They see nothing of who is in it until you let them in.', path: P(`/societies/${s.id}#asking`), label: 'Answer',
  });
}
export async function tellLetIn(env: ToolEnv, s: Society, householdId: string) {
  await tell(env, await actingMembers(env.DB, [householdId]), 'society', {
    title: `You're in ${s.name}`, body: 'Their At Homes are on your week now, and they can see yours.', path: P(`/societies/${s.id}`), label: `See ${s.name}`,
  });
}
/** The channel may be read by people outside the Society, so every Household hears of it. */
export async function tellConnected(env: ToolEnv, s: Society, organizer: Household) {
  const { results } = await env.DB.prepare('SELECT household_id AS id FROM society_households WHERE society_id = ?1 AND accepted_at IS NOT NULL AND household_id <> ?2').bind(s.id, organizer.id).all<{ id: string }>();
  await tell(env, await actingMembers(env.DB, results.map((r) => r.id)), 'society', {
    title: `${s.name} now posts to Discord`,
    body: `${organizer.name} connected a Discord channel. From now on, when you set hours for ${s.name} alone, your Household's name and the hours are posted there, where people outside ${s.name} may see them. Your address is never posted.`,
    path: P(`/societies/${s.id}`), label: `See ${s.name}`,
  });
}
export async function tellDisconnected(env: ToolEnv, societyId: string) {
  const s = await env.DB.prepare('SELECT name, organizer_id FROM societies WHERE id = ?1').bind(societyId).first<{ name: string; organizer_id: string }>();
  if (s) await tell(env, await actingMembers(env.DB, [s.organizer_id]), 'society', {
    title: `${s.name} no longer posts to Discord`, body: 'The webhook was deleted in Discord. To start again, make a new one and connect it.', path: P(`/societies/${societyId}#discord`), label: `See ${s.name}`,
  });
}

// -------------------------------------------------------------------------- the cron

export async function tellBeginning(env: ToolEnv): Promise<number> {
  const begun = await claimBeginning(env.DB);
  for (const a of begun) {
    await tellAtHome(env, a, 'planned', `Until ${clockWords(a.ends)}.`);
  }
  return begun.length;
}

/** "Who is at home this week", forty People a run until everyone is dealt with; each once a week. */
export async function sendWeekly(env: ToolEnv, t = nowSeconds()): Promise<number> {
  const thursday = weeklyDue(t);
  if (!thursday) return 0;
  const { results } = await env.DB.prepare(`SELECT m.person_id, m.household_id FROM members m LEFT JOIN choices c ON c.person_id = m.person_id
    WHERE m.acts = 1 AND (c.weekly_sent IS NULL OR c.weekly_sent < ?1) ORDER BY m.rowid LIMIT 40`).bind(thursday).all<{ person_id: string; household_id: string }>();
  const wants = await wantsOf(env.DB, results.map((r) => r.person_id));
  const end = t + 7 * DAY;
  let sent = 0;
  for (const r of results) {
    // Marked first: better one missed than two sent.
    await env.DB.prepare('INSERT INTO choices (person_id, weekly_sent) VALUES (?1, ?2) ON CONFLICT (person_id) DO UPDATE SET weekly_sent = ?2').bind(r.person_id, thursday).run();
    if (!wants.get(r.person_id)?.choices.weekly) continue;
    const open = await openAtHomes(env.DB, r.household_id, end, null, t);
    if (!open.length) continue;
    await env.HUB.notify([r.person_id], {
      subject: 'Who is at home this week',
      lines: open.slice(0, 30).map((a) => `${a.householdName}: ${whenWords(a, thursday)}. ${a.mode === 'drop-in' ? 'Drop in.' : 'Ask first.'}`),
      cta: { label: 'Paying Calls', path: P('/') },
    });
    sent++;
  }
  return sent;
}
