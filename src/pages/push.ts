import type { APIRoute } from 'astro';
import { getEnv } from '../lib/env';
import { nowSeconds } from '../lib/data';
import { isPushService, isSubscriptionKeys, sendPush, type Subscription } from '../lib/push';
import { vapidOf } from '../lib/notices';

/** A browser subscribing to push, giving it up, or asking for one to try. Called by src/components/Device.astro. */
export const POST: APIRoute = async ({ request, locals }) => {
  const env = getEnv();
  const viewer = locals.viewer!;
  const no = (status: number) => new Response(null, { status });
  let body: { action?: string; endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  try { body = await request.json(); } catch { return no(400); }
  const endpoint = String(body?.endpoint ?? '');
  if (body.action === 'off') {
    await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?1 AND person_id = ?2').bind(endpoint, viewer.id).run();
    return no(204);
  }
  if (body.action === 'try') {
    const keys = vapidOf(env);
    const sub = await env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE endpoint = ?1 AND person_id = ?2').bind(endpoint, viewer.id).first<Subscription>();
    if (!keys || !sub) return no(404);
    const sent = await sendPush(sub, keys, { title: 'Notifications are working', body: 'This is how Paying Calls will reach you.', path: '/calls/notices', tag: 'try' }, 300);
    return no(sent === 'sent' ? 204 : 502);
  }
  const p256dh = String(body?.keys?.p256dh ?? '');
  const auth = String(body?.keys?.auth ?? '');
  if (!vapidOf(env)) return no(503);
  if (endpoint.length > 1000 || !isPushService(endpoint, env.PUSH_TEST_ORIGIN) || !isSubscriptionKeys(p256dh, auth)) return no(400);
  // One browser is one Person's: whoever signs in and turns it on last. Ten devices each is plenty.
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO push_subscriptions (endpoint, person_id, p256dh, auth, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT (endpoint) DO UPDATE SET person_id = ?2, p256dh = ?3, auth = ?4`).bind(endpoint, viewer.id, p256dh, auth, nowSeconds()),
    env.DB.prepare('DELETE FROM push_subscriptions WHERE person_id = ?1 AND endpoint NOT IN (SELECT endpoint FROM push_subscriptions WHERE person_id = ?1 ORDER BY created_at DESC LIMIT 10)').bind(viewer.id),
  ]);
  return no(204);
};
