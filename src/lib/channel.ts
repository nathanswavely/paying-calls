import { getAtHome, nowSeconds, type AtHome, type AtHomeInput, type Household, type Mode, type Society } from './data';
import { plain, post, readWebhook, type Posted, type Webhook } from './discord';
import { tellConnected, tellDisconnected } from './notices';
import { WEEKDAYS, areOrIs, clockWords, dateWords, local, spanWords, weekdayOf } from './time';

/**
 * What a Society's Discord channel hears (docs/adr/0004): At Homes kept to that Society,
 * as they are set, changed or called off, and nothing else. Never where anyone lives,
 * never who is calling, and never an At Home open to everyone.
 */

const hookOf = async (db: D1Database, societyId: string): Promise<Webhook | null> =>
  db.prepare('SELECT webhook_id AS id, webhook_token AS token FROM society_channels WHERE society_id = ?1').bind(societyId).first<Webhook>();

/** Connect a channel, once it has taken a first message. Returns an error for the page, or null. */
export async function connect(env: ToolEnv, s: Society, organizer: Household, address: string): Promise<string | null> {
  const hook = readWebhook(address);
  if (!hook) return "That isn't a Discord webhook URL. It begins with https://discord.com/api/webhooks/";
  const first = await post(hook, `This channel is now connected to **${plain(s.name)}** on Paying Calls. When someone sets at home hours for ${plain(s.name)}, they'll be posted here. Addresses never are.`, env.DISCORD_TEST_ORIGIN);
  if (first === 'gone') return "Discord doesn't know that webhook. Check that you copied all of it and that it hasn't been deleted.";
  if (first === 'failed') return "Discord didn't accept a message there. Try again, and use an ordinary text channel.";
  await env.DB.prepare(`INSERT INTO society_channels (society_id, webhook_id, webhook_token, connected_at) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT (society_id) DO UPDATE SET webhook_id = ?2, webhook_token = ?3, connected_at = ?4`).bind(s.id, hook.id, hook.token, nowSeconds()).run();
  if (!s.onDiscord) await tellConnected(env, s, organizer);
  return null;
}
export async function disconnect(db: D1Database, societyId: string) {
  await db.prepare('DELETE FROM society_channels WHERE society_id = ?1').bind(societyId).run();
}

async function say(env: ToolEnv, societyId: string, content: string): Promise<Posted | null> {
  const hook = await hookOf(env.DB, societyId);
  if (!hook) return null;
  const r = await post(hook, content, env.DISCORD_TEST_ORIGIN);
  // Deleted in Discord: let go of it, and tell the organizer, unless another took its place meanwhile.
  if (r === 'gone') {
    const dropped = await env.DB.prepare('DELETE FROM society_channels WHERE society_id = ?1 AND webhook_token = ?2').bind(societyId, hook.token).run();
    if (dropped.meta.changes) await tellDisconnected(env, societyId);
  }
  return r;
}

type Window = Pick<AtHomeInput, 'day' | 'starts' | 'ends'>;
const who = (name: string) => `**${plain(name)}**`;
const how = (mode: Mode) => (mode === 'drop-in' ? 'Drop in.' : 'Ask first.');
/** Always the date: "tomorrow" is wrong to whoever reads the channel a day later. */
const when = (w: Window) => `${WEEKDAYS[weekdayOf(w.day)]} ${dateWords(w.day)}, ${spanWords(w.starts, w.ends)}`;
const link = (id: string) => `\n<https://swavely.lol/calls/a/${id}>`;

/** An At Home was set, now or for a day. */
export async function postSet(env: ToolEnv, id: string) {
  const a = await getAtHome(env.DB, id);
  if (!a?.societyId || a.calledOff) return;
  const { day, clock } = local(nowSeconds());
  const now = a.day === day && a.starts <= clock;
  await say(env, a.societyId, `${who(a.householdName)} ${now ? `${areOrIs(a.householdName)} at home right now, until ${clockWords(a.ends)}` : `will be at home ${when(a)}`}. ${how(a.mode)}${link(a.id)}`);
}
export async function postHabit(env: ToolEnv, h: Household, s: { weekday: number; starts: string; ends: string; mode: Mode; societyId: string | null }) {
  if (s.societyId) await say(env, s.societyId, `${who(h.name)} will be at home most ${WEEKDAYS[s.weekday]}s, ${spanWords(s.starts, s.ends)}. ${how(s.mode)}\n<https://swavely.lol/calls>`);
}
export async function postHabitEnded(env: ToolEnv, h: Household, s: { weekday: number; starts: string; ends: string; societyId: string | null }) {
  if (s.societyId) await say(env, s.societyId, `${who(h.name)} won't be at home most ${WEEKDAYS[s.weekday]}s any more (${spanWords(s.starts, s.ends)}).`);
}
/** These were called off. One message for each Society, however many went. */
export async function postCalledOff(env: ToolEnv, atHomes: AtHome[]) {
  const by = new Map<string, AtHome[]>();
  for (const a of atHomes) if (a.societyId) by.set(a.societyId, [...(by.get(a.societyId) ?? []), a]);
  for (const [societyId, off] of by) {
    const name = off[0].householdName;
    await say(env, societyId, off.length === 1
      ? `${who(name)} won't be at home ${when(off[0])} after all.`
      : `${who(name)} won't be at home on these days after all:\n${off.slice(0, 10).map((a) => `• ${when(a)}`).join('\n')}${off.length > 10 ? `\n• and ${off.length - 10} more` : ''}`);
  }
}
/** Changed from `was`. New hours open to everyone are not the channel's to hear, even if the old ones were. */
export async function postChanged(env: ToolEnv, was: AtHome, id: string) {
  const a = await getAtHome(env.DB, id);
  if (!a) return;
  const moved = a.day !== was.day || a.starts !== was.starts || a.ends !== was.ends;
  if (a.societyId !== was.societyId) {
    if (was.societyId && (a.societyId || moved)) await postCalledOff(env, [was]);
    return postSet(env, id);
  }
  if (a.societyId && (moved || a.mode !== was.mode)) {
    await say(env, a.societyId, `${who(a.householdName)} changed their hours. They'll be at home ${when(a)}${moved ? `, not ${when(was)}` : ''}. ${how(a.mode)}${link(a.id)}`);
  }
}
