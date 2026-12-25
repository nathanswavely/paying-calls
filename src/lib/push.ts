/**
 * Web push, with nothing but Web Crypto: the payload encrypted for one browser (RFC 8291,
 * aes128gcm) and the request signed with this Tool's VAPID key (RFC 8292). Pure but for
 * `sendPush`'s fetch, so scripts/test-rules.ts checks it against the RFC's own example.
 */

export interface Subscription { endpoint: string; p256dh: string; auth: string }
export interface Vapid { publicKey: string; privateKey: string }

const utf8 = (s: string) => new TextEncoder().encode(s);
export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
export function toB64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function join(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** A P-256 key pair written as raw base64url, as VAPID keys are, turned into a JWK. */
export function toJwk(pub: string, priv?: string): JsonWebKey {
  const raw = fromB64url(pub);
  return { kty: 'EC', crv: 'P-256', x: toB64url(raw.slice(1, 33)), y: toB64url(raw.slice(33, 65)), ...(priv ? { d: priv } : {}), ext: true };
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** The body of a push, readable only by the browser that made this subscription. `fixed` is for the RFC's example. */
export async function encrypt(sub: Subscription, text: string, fixed?: { salt: Uint8Array<ArrayBuffer>; pub: string; priv: string }): Promise<Uint8Array<ArrayBuffer>> {
  const theirs = fromB64url(sub.p256dh);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const ecdh = { name: 'ECDH', namedCurve: 'P-256' };
  let mine: Uint8Array<ArrayBuffer>;
  let priv: CryptoKey;
  if (fixed) {
    mine = fromB64url(fixed.pub);
    priv = await crypto.subtle.importKey('jwk', toJwk(fixed.pub, fixed.priv), ecdh, false, ['deriveBits']);
  } else {
    const pair = (await crypto.subtle.generateKey(ecdh, true, ['deriveBits'])) as CryptoKeyPair;
    mine = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
    priv = pair.privateKey;
  }
  const theirKey = await crypto.subtle.importKey('raw', theirs, ecdh, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirKey } as EcdhKeyDeriveParams, priv, 256));
  const ikm = await hkdf(fromB64url(sub.auth), shared, join(utf8('WebPush: info\0'), theirs, mine), 32);
  const key = await hkdf(salt, ikm, join(utf8('Content-Encoding: aes128gcm\0')), 16);
  const nonce = await hkdf(salt, ikm, join(utf8('Content-Encoding: nonce\0')), 12);
  const aes = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, join(utf8(text), new Uint8Array([2]))));
  // salt, record size 4096, the length of our key, our key, then the one record.
  return join(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, sealed);
}

/** The Authorization header that says who is pushing, good for twelve hours at this push service. */
export async function vapidHeader(endpoint: string, keys: Vapid, now = Math.floor(Date.now() / 1000)): Promise<string> {
  const part = (o: object) => toB64url(utf8(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: now + 12 * 3600, sub: 'https://swavely.lol' })}`;
  const key = await crypto.subtle.importKey('jwk', toJwk(keys.publicKey, keys.privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(unsigned)));
  return `vapid t=${unsigned}.${toB64url(sig)}, k=${keys.publicKey}`;
}

/**
 * The push services browsers really use. The endpoint comes from the browser, so without
 * this a signed-in Person could have this Worker post anywhere.
 */
const SERVICES = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
export function isPushService(endpoint: string, testOrigin?: string): boolean {
  let url: URL;
  try { url = new URL(endpoint); } catch { return false; }
  if (testOrigin && url.origin === testOrigin) return true;
  return url.protocol === 'https:' && !url.port && !url.username && SERVICES.some((s) => s.test(url.hostname));
}

/** Could these be a subscription's keys? */
export function isSubscriptionKeys(p256dh: string, auth: string): boolean {
  try {
    const p = fromB64url(p256dh);
    return p.length === 65 && p[0] === 4 && fromB64url(auth).length === 16;
  } catch { return false; }
}

/** Send one push. 'gone' means the browser has unsubscribed and should be forgotten. */
export async function sendPush(sub: Subscription, keys: Vapid, payload: object, ttl: number): Promise<'sent' | 'gone' | 'failed'> {
  try {
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: await vapidHeader(sub.endpoint, keys),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(Math.max(60, Math.floor(ttl))),
        Urgency: 'high',
      },
      body: await encrypt(sub, JSON.stringify(payload)),
    });
    if (res.ok) return 'sent';
    if (res.status === 404 || res.status === 410) return 'gone';
    console.error(`push ${new URL(sub.endpoint).hostname} ${res.status}`);
    return 'failed';
  } catch (e) {
    console.error('push failed', e instanceof Error ? e.message : e);
    return 'failed';
  }
}
