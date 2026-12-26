/**
 * The rules that need no Worker (`npm test`): days, clocks and daylight saving, the words
 * for them, and web push against RFC 8291's own example. Exits non-zero on a broken rule.
 */
import { AHEAD_DAYS, addDays, areOrIs, clockWords, dayWords, endOfNow, halfHours, instant, isClock, isDay, local, spanWords, standingDays, weekdayOf, weeklyDue, whenWords } from '../src/lib/time.ts';
import { plain, readWebhook } from '../src/lib/discord.ts';
import { encrypt, fromB64url, isPushService, isSubscriptionKeys, toB64url, toJwk, vapidHeader } from '../src/lib/push.ts';

let failures = 0;
const check = (ok: boolean, what: string) => { if (!ok) { failures++; console.error('FAIL', what); } };
const same = (got: unknown, want: unknown, what: string) => check(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)}`);
const iso = (s: number) => new Date(s * 1000).toISOString().slice(0, 16);

same(iso(instant('2026-12-26', '14:00')), '2026-12-26T19:00', 'two on a winter afternoon');
same(iso(instant('2026-07-04', '14:00')), '2026-07-04T18:00', 'and a summer one');
same(local(instant('2026-03-08', '02:30')), { day: '2026-03-08', clock: '03:30' }, 'a skipped hour lands an hour later');
same(iso(instant('2026-11-01', '01:30')), '2026-11-01T05:30', 'a repeated hour is the first');
check(isDay('2028-02-29') && !isDay('2026-02-29') && !isDay('2026-2-1') && !isDay('2026-13-01'), 'days are checked');
check(isClock('00:00') && isClock('23:59') && !isClock('24:00') && !isClock('9:00'), 'clocks are checked');
same(addDays('2026-12-31', 1), '2027-01-01', 'over the year');
same(weekdayOf('2026-12-26'), 6, 'a Saturday');

const days = standingDays(6, '2026-12-25', null);
same(days, ['2026-12-26', '2027-01-02', '2027-01-09', '2027-01-16'], 'four Saturdays ahead');
for (let w = 0; w < 7; w++) same(standingDays(w, '2026-12-25', null).length, AHEAD_DAYS / 7, `four of weekday ${w}`);
same(standingDays(6, '2026-12-25', '2027-01-09'), ['2027-01-09', '2027-01-16'], 'none while not at home; receiving again on the day itself');

same([instant('2026-12-24', '08:55'), instant('2026-12-24', '09:00'), instant('2026-12-24', '23:55'), instant('2026-12-25', '09:00')].map(weeklyDue), [null, '2026-12-24', '2026-12-24', null], 'the weekly email goes on Thursdays, from nine');

same(endOfNow('14:07', 1), '15:00', 'an hour from 2:07 is three, to the quarter');
same(endOfNow('14:08', 1), '15:15', 'from 2:08, a quarter past');
same(endOfNow('23:10', 2), '23:59', 'never past midnight');
same(halfHours('14:00', '16:00'), ['14:00', '14:30', '15:00', '15:30'], 'half hours within');
same(halfHours('14:10', '15:00'), ['14:30'], 'from an odd start');

same(['14:00', '13:30', '14:15', '14:45', '12:00', '00:00', '12:45', '14:10', '23:59', '11:45'].map(clockWords),
  ['two', 'half past one', 'a quarter past two', 'a quarter to three', 'noon', 'midnight', 'a quarter to one', '2:10', 'midnight', 'a quarter to twelve'], 'clocks in words');
same(spanWords('14:00', '16:00'), 'two until four', 'an afternoon');
same(spanWords('10:00', '11:30'), 'ten until half past eleven in the morning', 'a morning');
same(spanWords('19:00', '21:00'), 'seven until nine in the evening', 'an evening');
same(['2026-12-25', '2026-12-26', '2026-12-31', '2027-01-01', '2026-12-24', '2026-12-23'].map((d) => dayWords(d, '2026-12-25')), ['today', 'tomorrow', 'Thursday', 'Friday 1 January', 'yesterday', 'Wednesday 23 December'], 'days in words');
same(whenWords({ day: '2026-12-26', starts: '14:00', ends: '16:00' }, '2026-12-25'), 'tomorrow, two until four', 'both');
same(['The Swavelys', 'Chestnut House', 'Ada & Tom', 'Ada and Tom', 'Ada Ross', 'The Old Rectory', 'Sandy Hale'].map(areOrIs), ['are', 'is', 'are', 'are', 'is', 'is', 'is'], 'is or are');

// RFC 8291, section 5.
const pub = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const sub = { endpoint: 'https://push.example.net/x', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
const body = await encrypt(sub, 'When I grow up, I want to be a watermelon', { salt: fromB64url('DGv6ra1nlYgDCS1FRnbzlw'), pub, priv: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' });
same(toB64url(body), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN', "the RFC's own push");

const header = await vapidHeader('https://web.push.apple.com/abc', { publicKey: pub, privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, 1000);
const [, h, p, s] = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=/.exec(header)!;
same(JSON.parse(Buffer.from(p, 'base64url').toString()), { aud: 'https://web.push.apple.com', exp: 1000 + 43200, sub: 'https://swavely.lol' }, 'the claim');
const key = await crypto.subtle.importKey('jwk', toJwk(pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
check(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromB64url(s), new TextEncoder().encode(`${h}.${p}`)), 'the signature verifies');

check(['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/x', 'https://wns2-by3p.notify.windows.com/x'].every((e) => isPushService(e)), 'real push services');
check(!['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://notpush.apple.com/x', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', 'nonsense', ''].some((e) => isPushService(e)), 'and nothing else');
check(isSubscriptionKeys(sub.p256dh, sub.auth) && !isSubscriptionKeys('abc', sub.auth) && !isSubscriptionKeys(sub.p256dh, '') && !isSubscriptionKeys('%%', '%%'), 'keys are checked');

const token = 'aB3_-'.repeat(14).slice(0, 68);
const hook = `https://discord.com/api/webhooks/123456789012345678/${token}`;
check([hook, ` ${hook} `, `${hook}?wait=true`, hook.replace('discord.com', 'discordapp.com'), hook.replace('discord.com', 'canary.discord.com'), hook.replace('/api/', '/api/v10/')].every((a) => readWebhook(a)?.id === '123456789012345678' && readWebhook(a)?.token === token), 'webhook addresses, however Discord writes them');
check(![hook.replace('https', 'http'), hook.replace('discord.com', 'discord.com.evil.example'), hook.replace('discord.com', 'evil.example'), hook.replace('https://', 'https://discord.com@evil.example/'), `${hook}/../../x`, `https://evil.example/?${hook}`, 'https://discord.com/channels/1/2', ''].some((a) => readWebhook(a)), 'and nothing else');
same(plain('**@everyone** [x](https://a.b)'), '\\*\\*\\@everyone\\*\\* \\[x\\]\\(https\\://a.b\\)', 'a name is only a name to Discord');

if (failures) { console.error(`rules: ${failures} broken`); process.exit(1); }
console.log('rules: all hold');
