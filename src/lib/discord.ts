/**
 * Posting to one Discord channel by its webhook (docs/adr/0004). The address is taken
 * apart and put back together, so the Worker only ever calls Discord, and whoever pastes
 * one can't aim it anywhere else.
 */
export interface Webhook { id: string; token: string }

const ADDRESS = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d{15,22})\/([\w-]{40,120})\/?(?:\?\S*)?$/;
export function readWebhook(address: string): Webhook | null {
  const m = ADDRESS.exec(address.trim());
  return m ? { id: m[1], token: m[2] } : null;
}

/** Someone's own words, with nothing in them Discord would format, link or mention. */
export const plain = (s: string) => s.replace(/[\\*_~`|<>#[\]():@-]/g, '\\$&');

export type Posted = 'sent' | 'gone' | 'failed';
/** 'gone' means the webhook was deleted in Discord and will never work again. Never throws. */
export async function post(hook: Webhook, content: string, origin = 'https://discord.com'): Promise<Posted> {
  const send = () => fetch(`${origin}/api/webhooks/${hook.id}/${hook.token}`, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
    headers: { 'content-type': 'application/json' },
    // No mentions, whatever a name says, and no preview of the link (flag 4).
    body: JSON.stringify({ content, username: 'Paying Calls', allowed_mentions: { parse: [] }, flags: 4 }),
  });
  try {
    let r = await send();
    if (r.status === 429) {
      const wait = Number(r.headers.get('retry-after')) || 1;
      if (wait <= 5) { await new Promise((ok) => setTimeout(ok, wait * 1000)); r = await send(); }
    }
    if (!r.ok) console.warn(`discord answered ${r.status}`);
    return r.ok ? 'sent' : r.status === 404 || r.status === 401 ? 'gone' : 'failed';
  } catch {
    console.warn('discord did not answer');
    return 'failed';
  }
}
