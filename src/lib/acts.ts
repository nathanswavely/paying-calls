import type { Person, Viewer } from '@swavely-lol/kit/contract';
import {
  callsBy, callsOn, canSee, clean, createAtHome, dismissCall, getAtHome, leaveCard, makeCall, mayAttend, membersOf, nowWindow, ownAtHomes, societiesOf, takeOut,
  toFold, toMode, windowProblem, withdrawCall, type AtHome, type AtHomeInput, type Household, type Mode,
} from './data';
import { postCalledOff, postSet } from './channel';
import { later, tellCall, tellCalledOff, tellCard, tellNow, tellWithdrawn } from './notices';
import { halfHours } from './time';

/** What more than one page can do, each with its own checks and its own telling. */

export interface Who { viewer: Viewer; household: Household }
export const me = (locals: App.Locals): Who => ({ viewer: locals.viewer!, household: locals.household! });

/** Names for these ids, from the Hub. Someone just Removed is "Someone" until the cron catches up. */
export async function namesOf(env: ToolEnv, ids: (string | null | undefined)[]): Promise<(id: string) => string> {
  const unique = [...new Set(ids.filter((i): i is string => !!i))];
  const people = unique.length ? await env.HUB.people(unique) : [];
  const map = new Map(people.map((p: Person) => [p.id, p.name]));
  return (id) => map.get(id) ?? 'Someone';
}

/** Announce a Call, or ask to. Returns an error for the page, or null. */
export async function call(env: ToolEnv, who: Who, form: FormData): Promise<string | null> {
  const a = await getAtHome(env.DB, String(form.get('at') ?? ''), who.household.id);
  if (!a || !(await mayAttend(env.DB, who.household.id, a.id))) return 'They are not at home then.';
  const about = String(form.get('about') ?? '');
  const time = halfHours(a.starts, a.ends).includes(about) ? about : null;
  if (await makeCall(env.DB, a, who.viewer.id, time)) later(tellCall(env, a, who.viewer, time));
  else if (!(await callsOn(env.DB, a.id)).some((c) => c.personId === who.viewer.id)) return 'They are not at home after all.';
  return null;
}
export async function withdraw(env: ToolEnv, who: Who, form: FormData) {
  const a = await getAtHome(env.DB, String(form.get('at') ?? ''), who.household.id);
  if (a && (await withdrawCall(env.DB, a.id, who.viewer.id))) later(tellWithdrawn(env, a, who.viewer));
}
export async function dismiss(env: ToolEnv, who: Who, form: FormData) {
  await dismissCall(env.DB, String(form.get('call') ?? ''), who.viewer.id);
}

/** Leave a Card on a Household one can see, or whose link one holds (`linked`). */
export async function card(env: ToolEnv, who: Who, to: Household, form: FormData, linked = false): Promise<string | null> {
  if (to.id === who.household.id) return 'That is your own Household.';
  if (!linked && !(await canSee(env.DB, who.household.id, to.id))) return 'You need a link from them to leave a first Card.';
  const fold = toFold(form.get('fold'));
  const { fresh } = await leaveCard(env.DB, { to: to.id, personId: who.viewer.id, from: who.household.id, fold });
  if (fresh) later(tellCard(env, to.id, who.viewer, who.household.name, fold));
  // A Card left instead of a Call answers the offer.
  for (const c of await callsBy(env.DB, who.viewer.id)) {
    if (c.atHome.householdId === to.id && (c.call.state === 'not-today' || c.atHome.calledOff || c.atHome.endsAt <= Date.now() / 1000)) await dismissCall(env.DB, c.call.id, who.viewer.id);
  }
  return null;
}

/** The mode and audience every At Home form shares. A Society one is not in is refused. */
export async function readAudience(env: ToolEnv, who: Who, form: FormData): Promise<{ mode: Mode; societyId: string | null } | null> {
  const societyId = String(form.get('society') ?? '') || null;
  if (societyId && !(await societiesOf(env.DB, who.household.id)).joined.some((s) => s.id === societyId)) return null;
  return { mode: toMode(form.get('mode')), societyId };
}
export async function readWindow(env: ToolEnv, who: Who, form: FormData): Promise<{ input: AtHomeInput; error: null } | { input: null; error: string }> {
  const audience = await readAudience(env, who, form);
  if (!audience) return { input: null, error: 'You are not in that Society.' };
  const input = { day: clean(form.get('day'), 10), starts: clean(form.get('starts'), 5), ends: clean(form.get('ends'), 5), ...audience };
  const error = windowProblem(input, who.household.awayUntil);
  return error ? { input: null, error } : { input, error: null };
}
export async function receiveNow(env: ToolEnv, who: Who, form: FormData): Promise<{ id: string } | { error: string }> {
  const audience = await readAudience(env, who, form);
  if (!audience) return { error: 'You are not in that Society.' };
  const hours = Math.min(4, Math.max(1, Math.floor(Number(form.get('hours')) || 1)));
  const input = nowWindow(hours, audience.mode, audience.societyId);
  const error = windowProblem(input, who.household.awayUntil);
  if (error) return { error };
  const id = await createAtHome(env.DB, who.household.id, input, { told: true });
  const a = await getAtHome(env.DB, id);
  if (a) later(tellNow(env, a));
  later(postSet(env, id));
  return { id };
}

/** Someone leaves a Household, or is taken off it. If that ends it, whoever meant to call is told. */
export async function part(env: ToolEnv, household: Household, personId: string): Promise<{ dissolved: boolean }> {
  const left = (await membersOf(env.DB, household.id)).filter((m) => m.acts && m.personId !== personId);
  const told: { atHome: AtHome; callers: string[] }[] = [];
  const ending = left.length ? [] : await ownAtHomes(env.DB, household.id);
  if (!left.length) {
    for (const a of ending) {
      const callers = (await callsOn(env.DB, a.id)).filter((c) => c.state !== 'not-today').map((c) => c.personId);
      if (callers.length) told.push({ atHome: a, callers });
    }
  }
  const r = await takeOut(env.DB, personId);
  if (r.dissolved && told.length) later(tellCalledOff(env, told));
  if (r.dissolved) later(postCalledOff(env, ending));
  return r;
}

