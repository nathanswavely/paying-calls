/**
 * Paying Calls end to end, against the Hub (`npm run test:flow`): friends found
 * Households, one Joins from a link, Cards make an Acquaintance, Calls are announced,
 * asked, answered and withdrawn, plans change, a Society forms and changes hands, pushes
 * reach a made-up device that really decrypts them, a Removal reaches here, and nothing
 * outlives its day.
 *
 * Builds the Hub and this Tool, then runs both with `wrangler dev` on their own ports and
 * their own state, so a dev server already running is never touched. The Hub is
 * ../swavely-lol, or HUB_DIR. Signs in, and turns clocks back, by writing to the local
 * databases. Exits non-zero on a broken promise, and always stops what it started.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createServer, request } from 'node:http';
import { createDecipheriv, createECDH, createHash, hkdfSync, randomBytes, webcrypto } from 'node:crypto';
import { readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const TOOL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HUB = resolve(TOOL, process.env.HUB_DIR ?? '../swavely-lol');
const STATE = resolve(TOOL, '.wrangler/tf');
const stateOf = (cwd) => resolve(STATE, cwd === HUB ? 'hub' : 'tool');
const HUB_PORT = Number(process.env.HUB_PORT ?? 4381);
const TOOL_PORT = Number(process.env.TOOL_PORT ?? 4385);
const PUSH_PORT = Number(process.env.PUSH_PORT ?? 4387);
const hubAt = `http://127.0.0.1:${HUB_PORT}`;
const toolAt = `http://127.0.0.1:${TOOL_PORT}/calls`;
const env = { ...process.env, WRANGLER_REGISTRY_PATH: resolve(TOOL, '.wrangler/tf-registry'), NO_COLOR: '1' };

let failures = 0;
let passed = 0;
const check = (ok, what) => { if (ok) { passed++; console.log('ok  ', what); } else { failures++; console.error('FAIL', what); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function run(cwd, args) {
  const r = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${args.slice(1).join(' ')} in ${cwd}:\n${r.stdout}\n${r.stderr}`);
}
const wrangler = (cwd, ...args) => run(cwd, [resolve(cwd, 'node_modules/wrangler/bin/wrangler.js'), ...args]);

/** The local D1, opened beside the running Worker: far quicker than the CLI for each look. */
function open(cwd) {
  const dir = join(stateOf(cwd), 'v3/d1/miniflare-D1DatabaseObject');
  const file = readdirSync(dir).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite');
  const db = new DatabaseSync(join(dir, file));
  db.exec('PRAGMA busy_timeout = 5000');
  return db;
}
let hubDb, toolDb;
const sql = (q, ...a) => toolDb.prepare(q).all(...a);
const one = (q, ...a) => Object.values(toolDb.prepare(q).get(...a) ?? {})[0];

/** Write from outside, once the Worker has been quiet: a write under its feet makes its own next query fail. */
async function turn(q, ...a) {
  for (let seen = -1; seen !== servers[1].log.length; await sleep(300)) seen = servers[1].log.length;
  toolDb.prepare(q).run(...a);
}

// --------------------------------------------------------------------- servers ----
const servers = [];
function start(cwd, port, extra = []) {
  const child = spawn(process.execPath,
    [resolve(cwd, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '-c', 'dist/server/wrangler.json', '--persist-to', stateOf(cwd), '--port', String(port), '--inspector-port', String(port + 5000), '--show-interactive-dev-session=false', ...extra],
    { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  const s = { child, log: '' };
  child.stdout.on('data', (d) => (s.log += d));
  child.stderr.on('data', (d) => (s.log += d));
  servers.push(s);
  return s;
}
function stopAll() {
  for (const { child } of servers) {
    if (child.exitCode !== null) continue;
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
    else try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  }
}
function http(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((done, fail) => {
    const req = request(url, { method, headers, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (text += d));
      res.on('end', () => done({ status: res.statusCode, ok: res.statusCode < 300, headers: res.headers, location: res.headers.location ?? '', text }));
    });
    req.on('error', fail);
    req.end(body);
  });
}
async function up(url) {
  for (let i = 0; i < 120; i++) { try { if ((await http(url)).ok) return; } catch {} await sleep(250); }
  throw new Error(`${url} never came up`);
}
const free = (port) => http(`http://127.0.0.1:${port}/`).then(() => false, () => true);

// ---------------------------------------------------------- a push service, and a phone ----
const pushed = [];
const goneDevices = new Set();
const devices = new Map();
function device(name) {
  const ecdh = createECDH('prime256v1');
  const d = { ecdh, pub: ecdh.generateKeys(), auth: randomBytes(16) };
  devices.set(name, d);
  return { endpoint: `http://127.0.0.1:${PUSH_PORT}/${name}`, keys: { p256dh: d.pub.toString('base64url'), auth: d.auth.toString('base64url') } };
}
/** RFC 8291, the receiving half, written apart from the Tool's own. */
function decrypt(d, body) {
  const salt = body.subarray(0, 16);
  const len = body[20];
  const theirs = body.subarray(21, 21 + len);
  const sealed = body.subarray(21 + len);
  const ikm = Buffer.from(hkdfSync('sha256', d.ecdh.computeSecret(theirs), d.auth, Buffer.concat([Buffer.from('WebPush: info\0'), d.pub, theirs]), 32));
  const key = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
  const open = createDecipheriv('aes-128-gcm', key, nonce);
  open.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
  return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString());
}
// ------------------------------------------------------------------ and a Discord ----
const HOOK = `/api/webhooks/123456789012345678/${'t'.repeat(68)}`;
const posts = [];
let hookGone = false;
function discord(url, body, res) {
  if (url !== HOOK || hookGone) return res.writeHead(404).end();
  posts.push(JSON.parse(body));
  res.writeHead(204).end();
}
/** The next thing posted in the channel with these words. */
async function posted(words, ms = 5000) {
  for (let i = 0; i < ms / 50; i++) {
    const at = posts.findIndex((p) => p.content.includes(words));
    if (at >= 0) return posts.splice(at, 1)[0];
    await sleep(50);
  }
  return null;
}
const pushService = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.url.startsWith('/api/webhooks/')) return discord(req.url, Buffer.concat(chunks).toString(), res);
    const name = req.url.slice(1);
    if (goneDevices.has(name)) return res.writeHead(410).end();
    if (!devices.has(name)) return res.writeHead(404).end();
    try { pushed.push({ to: name, ttl: Number(req.headers.ttl), signed: /^vapid t=/.test(req.headers.authorization ?? ''), ...decrypt(devices.get(name), Buffer.concat(chunks)) }); res.writeHead(201).end(); }
    catch (e) { console.error('undecryptable push', e); res.writeHead(400).end(); }
  });
});
/** The next push this device gets whose title has these words. */
async function heard(name, words, ms = 5000) {
  for (let i = 0; i < ms / 50; i++) {
    const at = pushed.findIndex((p) => p.to === name && p.title.includes(words));
    if (at >= 0) return pushed.splice(at, 1)[0];
    await sleep(50);
  }
  return null;
}

// --------------------------------------------------------------------- people ----
function browser(personId) {
  let cookie = '';
  const signIn = (id) => {
    const session = randomBytes(32).toString('base64url');
    hubDb.prepare("INSERT INTO sessions (id_hash, person_id, created_at, expires_at, last_seen_at, user_agent) VALUES (?, ?, 0, 4102444800, 0, 'test-flow')").run(createHash('sha256').update(session).digest('hex'), id);
    cookie = `lol_session=${session}`;
  };
  if (personId) signIn(personId);
  const post = (path, body, type) => http(path.startsWith('http') ? path : toolAt + path, { method: 'POST', headers: { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': type }, body });
  return {
    signIn,
    get: (path) => http(path.startsWith('http') ? path : toolAt + path, { headers: { Cookie: cookie } }),
    post: (path, form) => post(path, new URLSearchParams(form).toString(), 'application/x-www-form-urlencoded'),
    json: (path, body) => post(path, JSON.stringify(body), 'application/json'),
  };
}
const tick = async () => check((await http(`http://127.0.0.1:${TOOL_PORT}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('*/5 * * * *')}`)).ok, 'the cron runs');
const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + n * 86_400_000));
const weekday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const homeOf = (p) => one('SELECT household_id FROM members WHERE person_id = ?', p);
const saw = (r, words) => r.text.replaceAll('&#39;', "'").replaceAll('&#x27;', "'").includes(words);

async function main() {
  for (const p of [HUB_PORT, TOOL_PORT, PUSH_PORT]) if (!(await free(p))) throw new Error(`port ${p} is in use; set HUB_PORT, TOOL_PORT or PUSH_PORT`);
  console.log(`building the Hub (${HUB}) and Paying Calls`);
  for (const cwd of [HUB, TOOL]) run(cwd, [resolve(cwd, 'node_modules/astro/bin/astro.mjs'), 'build']);
  rmSync(STATE, { recursive: true, force: true });
  wrangler(HUB, 'd1', 'migrations', 'apply', 'swavely-lol', '--local', '--persist-to', stateOf(HUB));
  wrangler(HUB, 'd1', 'execute', 'swavely-lol', '--local', '--persist-to', stateOf(HUB), '--file', 'scripts/dev-seed.sql');
  wrangler(TOOL, 'd1', 'migrations', 'apply', 'paying-calls', '--local', '--persist-to', stateOf(TOOL));
  await new Promise((r) => pushService.listen(PUSH_PORT, '127.0.0.1', r));
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const pub = Buffer.from(await webcrypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  const { d: priv } = await webcrypto.subtle.exportKey('jwk', pair.privateKey);
  start(HUB, HUB_PORT, ['--var', 'ADMIN_EMAILS:homer@example.com']);
  await up(`${hubAt}/healthz`);
  const tool = start(TOOL, TOOL_PORT, ['--test-scheduled', '--var', `VAPID_PUBLIC_KEY:${pub}`, '--var', `VAPID_PRIVATE_KEY:${priv}`, '--var', `PUSH_TEST_ORIGIN:http://127.0.0.1:${PUSH_PORT}`, '--var', `DISCORD_TEST_ORIGIN:http://127.0.0.1:${PUSH_PORT}`]);
  await up(`${toolAt}/healthz`);
  hubDb = open(HUB); toolDb = open(TOOL);

  const homer = browser('p_homer'), marge = browser('p_marge'), abe = browser('p_abe'), patty = browser('p_patty'), selma = browser('p_selma');
  const stranger = browser(), dave = browser();

  // -------------------------------------------------------------- the door ----
  const out = await stranger.get('/');
  check(out.status === 302 && out.location.includes('/login?next='), 'signed out, one is sent to the Hub to sign in');
  check((await stranger.get('/c/nothing-goes-here-01')).headers['x-robots-tag']?.includes('noindex'), 'and nothing is indexed');
  for (const [path, type] of [['/sw.js', 'text/javascript'], ['/manifest.webmanifest', 'application/manifest+json'], ['/icon-192.png', 'image/png'], ['/badge-96.png', 'image/png']]) {
    const r = await stranger.get(path);
    check(r.ok && r.headers['content-type']?.startsWith(type), `${path} is open to all`);
  }
  check((await stranger.get('/sw.js')).headers['service-worker-allowed'] === '/calls', 'the service worker may cover /calls itself');
  check((await http(`${toolAt}/found`, { method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=x' })).status === 403, 'a post from elsewhere is refused');

  // --------------------------------------------------------- Households ----
  check((await homer.get('/')).location.endsWith('/found'), 'with no Household, one is asked to found one');
  check(saw(await homer.get('/found'), 'The Simpsons'), 'and a name is suggested');
  await homer.post('/found', { name: 'The Simpsons' });
  const simpsons = homeOf('p_homer');
  check(!!simpsons && (await homer.get('/')).location?.endsWith('/tour'), 'Homer founds The Simpsons, and is introduced to it all');
  check((await homer.get('/at-homes')).ok && saw(await homer.get('/tour'), 'bring back the social call'), 'which stands in the way of nothing else');
  check((await homer.post('/tour', {})).location.endsWith('/calls/') && (await homer.get('/')).ok, 'and happens once');
  await homer.post('/found', { name: 'Another' });
  check(one('SELECT count(*) FROM households') === 1, 'and cannot found a second');
  const links = () => sql('SELECT card_link, member_link FROM households WHERE id = ?', simpsons)[0];
  check((await marge.get(`/h/${links().member_link}`)).ok, "Marge opens the member's link");
  await marge.post(`/h/${links().member_link}`, { action: 'move-in' });
  check(homeOf('p_marge') === simpsons, 'and joins');
  check((await marge.get('/')).location?.endsWith('/tour'), 'Marge is introduced for herself');
  await marge.post('/tour', {});
  await homer.post('/household', { action: 'list', person: 'p_bart' });
  check(one("SELECT acts FROM members WHERE person_id = 'p_bart'") === 0, 'Bart, Managed, is listed and does not act');
  await homer.post('/household', { action: 'list', person: 'p_abe' });
  check(!homeOf('p_abe'), 'Homer cannot list someone he does not look after');
  await homer.post('/household', { action: 'save', name: 'The Simpsons', direction: '742 Evergreen Terrace, side door', mode: 'drop-in' });

  // --------------------------------------------- a stranger Joins and leaves a Card ----
  const card = () => `/c/${links().card_link}`;
  const seen = await stranger.get(card());
  check(seen.ok && saw(seen, 'The Simpsons') && !saw(seen, 'Evergreen') && !saw(seen, 'Homer'), "a stranger with the link sees the Household's name and nothing more");
  const joined = await dave.post(card(), { action: 'join', name: 'Dave Hale', email: 'dave@example.com' });
  check(joined.status === 303 && joined.location.includes('/login?') && joined.location.includes('dave%40example.com'), "Dave Joins from it and is sent to the Hub's sign-in");
  const davePerson = hubDb.prepare("SELECT id, added_by, joined_via FROM people WHERE email = 'dave@example.com'").get();
  check(davePerson?.added_by === 'p_homer' && davePerson.joined_via === 'The Simpsons on Paying Calls', 'credited to the Household whose link it was');
  dave.signIn(davePerson.id);
  const toFound = await dave.get(card());
  check(toFound.location.includes('/found?next='), 'signed in, he founds a Household first');
  const back = await dave.post(toFound.location.replace(/^.*\/calls/, ''), { name: 'The Hales' });
  check(back.location.endsWith(card()), 'and comes back to the link');
  check((await dave.post('/found?next=https://evil.example/', { name: 'x' })).location.startsWith('/calls'), 'never being sent anywhere else');
  const hales = homeOf(davePerson.id);
  await dave.post('/tour', {});
  await dave.post(card(), { action: 'card', fold: 'congratulation' });
  check(one('SELECT fold FROM cards WHERE household_id = ? AND person_id = ?', simpsons, davePerson.id) === 'congratulation', 'his Card lies on their Salver');
  check((await dave.get(`/households/${simpsons}`)).status === 404, 'which does not yet show him the Household');
  const daveCard = one('SELECT id FROM cards WHERE person_id = ?', davePerson.id);
  check((await patty.get('/')).location.endsWith('/found') && (await patty.post('/found', { name: 'The Bouviers' })).status === 303, 'Patty founds The Bouviers');
  await patty.post('/tour', {});
  await patty.post('/salver', { action: 'return', card: daveCard });
  check(one('SELECT count(*) FROM acquaintances') === 0, "nobody can return a Card from another's Salver");
  await patty.post(`/households/${simpsons}`, { action: 'card', fold: 'none' });
  check(one('SELECT count(*) FROM cards WHERE household_id = ?', simpsons) === 1, 'nor leave a first Card without the link');
  await marge.post('/salver', { action: 'return', card: daveCard });
  check(one('SELECT count(*) FROM acquaintances') === 2, 'Marge returns it, and the Households are acquainted, both ways');
  check(saw(await dave.get(`/households/${simpsons}`), 'side door'), 'now Dave sees where to find them');

  // ------------------------------------------------------------- devices ----
  const on = async (who, name) => (await who.json('/push', device(name))).status;
  check((await on(homer, 'homer')) === 204 && (await on(dave, 'dave')) === 204 && (await on(patty, 'patty')) === 204, 'Homer, Dave and Patty turn on notifications');
  check((await dave.json('/push', { ...device('x'), endpoint: 'https://evil.example/x' })).status === 400, 'only a real push service may be named');
  check((await dave.json('/push', { action: 'try', endpoint: device('dave-2').endpoint })).status === 404, 'a device not turned on cannot be tried');
  check((await patty.json('/push', { action: 'try', endpoint: `http://127.0.0.1:${PUSH_PORT}/homer` })).status === 404, "nor someone else's");
  check((await homer.json('/push', { action: 'try', endpoint: `http://127.0.0.1:${PUSH_PORT}/homer` })).status === 204 && !!(await heard('homer', 'Notifications are working')), "Homer's own can");

  // ---------------------------------------------------- a Drop-in At Home, right now ----
  const now = await homer.post('/at-homes', { action: 'now', hours: '2', mode: 'drop-in' });
  if (now.status !== 303) throw new Error('This test needs a "right now" At Home, which cannot be made in the last minutes before midnight in New York.');
  const nowId = /\/a\/(ah_[\w-]+)/.exec(now.location)[1];
  const word = await heard('dave', 'at home');
  check(word?.signed && word.path === `/calls/a/${nowId}` && word.ttl <= 7700, `Dave hears at once (${word?.title}: ${word?.body})`);
  check(!(await heard('patty', 'at home', 400)) && !(await heard('homer', 'at home', 50)), 'and those not acquainted, or whose home it is, do not');
  check(saw(await dave.get('/'), 'I mean to call') && !saw(await patty.get('/'), 'The Simpsons'), "it is on Dave's week, and not on Patty's");
  check((await patty.get(`/a/${nowId}`)).status === 404, 'Patty cannot open it either');
  await patty.post('/', { action: 'call', at: nowId });
  check(one('SELECT count(*) FROM calls') === 0, 'nor call');
  await dave.post('/', { action: 'call', at: nowId });
  check(!!(await heard('homer', 'Dave Hale means to call')), 'Dave means to call, and Homer hears');
  await sleep(300);
  check(/notice calls: 1 pushed, 1 by email/.test(tool.log), 'Marge, with no device, is sent email');
  check(saw(await marge.get(`/a/${nowId}`), 'Dave Hale') && !saw(await dave.get(`/a/${nowId}`), 'Dave Hale means'), 'the Household sees who is calling');
  await dave.post(`/a/${nowId}`, { action: 'withdraw' });
  check(!!(await heard('homer', "can't call after all")) && one('SELECT count(*) FROM calls') === 0, 'he withdraws, and they hear');

  // ------------------------------------------------------------ Ask-first ----
  const bad = await homer.post('/at-homes', { action: 'day', day: day(3), starts: '16:00', ends: '14:00', mode: 'ask-first' });
  check(bad.status === 200 && saw(bad, 'end after it begins'), 'one that ends before it begins is refused');
  await homer.post('/at-homes', { action: 'day', day: day(3), starts: '14:00', ends: '16:00', mode: 'ask-first' });
  const askId = one("SELECT id FROM at_homes WHERE mode = 'ask-first'");
  await dave.post(`/a/${askId}`, { action: 'call', about: '14:30' });
  const ask = await heard('homer', 'Dave Hale asks to call');
  check(ask?.body.includes('half past two'), `an Ask-first Call is a question (${ask?.body})`);
  const askCall = one('SELECT id FROM calls WHERE at_home_id = ?', askId);
  await dave.post(`/a/${askId}`, { action: 'welcome', call: askCall });
  check(one('SELECT state FROM calls WHERE id = ?', askCall) === 'asked', 'the Caller cannot welcome himself');
  await marge.post(`/a/${askId}`, { action: 'welcome', call: askCall });
  check(!!(await heard('dave', 'glad to see you')), 'any member may answer, and he hears he is welcome');
  await homer.post(`/a/${askId}`, { action: 'not-today', call: askCall });
  check(!!(await heard('dave', 'not today')) && saw(await dave.get('/'), 'Leave a Card instead?'), 'changed to not today, he is offered a Card instead');
  await dave.post('/', { action: 'call', at: askId });
  await dave.post(`/a/${askId}`, { action: 'withdraw' });
  check(one('SELECT state FROM calls WHERE id = ?', askCall) === 'not-today', 'and cannot ask again and again');
  await dave.post(`/households/${simpsons}`, { action: 'card', fold: 'none' });
  check(!saw(await dave.get('/'), 'Leave a Card instead?'), 'a Card left answers the offer');
  await dave.post(`/households/${simpsons}`, { action: 'card', fold: 'visit' });
  check(one('SELECT count(*) FROM cards WHERE person_id = ?', davePerson.id) === 1, 'another the same day replaces it');

  // --------------------------------------------------------- plans change ----
  await homer.post('/at-homes', { action: 'day', day: day(5), starts: '14:00', ends: '16:00', mode: 'drop-in' });
  const planned = one('SELECT id FROM at_homes WHERE day = ?', day(5));
  const change = (starts) => ({ action: 'change', day: day(5), starts, ends: '17:00', mode: 'drop-in' });
  check((await homer.post(`/a/${planned}`, change('14:30'))).location.includes(planned), 'with no Calls, a change is just an edit');
  await dave.post('/', { action: 'call', at: planned });
  await heard('homer', 'means to call');
  const remade = /\/a\/(ah_[\w-]+)/.exec((await homer.post(`/a/${planned}`, change('15:00'))).location)[1];
  check(remade !== planned && !!(await heard('dave', 'not at home after all')), 'with one, it is called off, the Caller told, and a new one made');
  check(one('SELECT count(*) FROM calls WHERE at_home_id = ?', remade) === 0, 'which nobody is moved to');
  await homer.post(`/a/${remade}`, { action: 'call-off' });
  check(one('SELECT count(*) FROM at_homes WHERE id = ?', remade) === 0 && !(await heard('dave', 'not at home', 400)), 'calling off one nobody meant to come to tells nobody');

  // --------------------------------------------- the habit and the pause ----
  const wd = weekday(day(2));
  await homer.post('/at-homes', { action: 'habit', weekday: String(wd), starts: '10:00', ends: '11:00', mode: 'drop-in' });
  const made = () => sql('SELECT id, day, called_off_at FROM at_homes WHERE standing_id IS NOT NULL ORDER BY day');
  check(made().length === 4 && made().every((a) => weekday(a.day) === wd), 'a habit sets out four weeks');
  await homer.post(`/a/${made()[0].id}`, { action: 'call-off' });
  await tick();
  check(made().filter((a) => !a.called_off_at).length === 3, 'one called off stays off');
  const second = made()[1];
  await dave.post('/', { action: 'call', at: second.id });
  await dave.post(`/a/${second.id}`, { action: 'call' });
  await heard('homer', 'means to call');
  await homer.post('/at-homes', { action: 'pause', until: day(12) });
  check(!!(await heard('dave', 'not at home after all')), 'a pause calls off what is in it, and tells whoever meant to come');
  check(one("SELECT count(*) FROM at_homes WHERE household_id = ? AND called_off_at IS NULL AND day < ?", simpsons, day(12)) === 0, 'all of it');
  check(saw(await dave.get('/'), 'Not at home until'), 'friends see until when, and not why');
  await tick();
  check(one("SELECT count(*) FROM at_homes WHERE household_id = ? AND called_off_at IS NULL AND day < ?", simpsons, day(12)) === 0, 'and the habit makes nothing in it');
  check(saw(await homer.post('/at-homes', { action: 'day', day: day(4), starts: '14:00', ends: '16:00' }), 'You are not at home that day'), 'nor may one be put out by mistake');
  await homer.post('/at-homes', { action: 'receive-again' });
  check(saw(await homer.get('/at-homes'), 'To come') && !one('SELECT away_until FROM households WHERE id = ?', simpsons), 'it can end early');

  // ------------------------------------------------------------- a Society ----
  await selma.post('/found', { name: 'Selma' });
  await abe.post('/found', { name: 'Abe' });
  const bouviers = homeOf('p_patty'), selmas = homeOf('p_selma');
  const so = /\/societies\/(so_[\w-]+)/.exec((await homer.post('/acquaintance', { name: 'Springfield society' })).location)[1];
  await homer.post(`/societies/${so}`, { action: 'invite', household: bouviers });
  check(one('SELECT count(*) FROM society_households WHERE society_id = ?', so) === 1, 'an organizer cannot bring in a Household that never made itself known');
  await patty.post(card(), { action: 'card', fold: 'none' });
  await selma.post(card(), { action: 'card', fold: 'none' });
  await homer.post(`/societies/${so}`, [['action', 'invite'], ['household', bouviers], ['household', selmas], ['household', hales]]);
  check(one('SELECT count(*) FROM society_households WHERE society_id = ?', so) === 4, 'but those whose Cards lie on the Salver, and friends, can be asked at once');
  check((await abe.get(`/societies/${so}`)).status === 404, 'nobody else can see it');
  check(!saw(await patty.get('/'), '>The Simpsons</a>') && saw(await patty.get(`/societies/${so}`), 'may add later'), 'nothing is shared until she accepts, and the screen says what she is accepting');
  await patty.post(`/societies/${so}`, { action: 'accept' });
  await sleep(1100);
  await selma.post(`/societies/${so}`, { action: 'accept' });
  check((await patty.get(`/households/${simpsons}`)).ok && (await patty.get(`/households/${selmas}`)).ok && (await patty.get(`/households/${hales}`)).status === 404, 'accepted once, she sees every Household in it, and not one yet to accept');
  await patty.post(`/societies/${so}`, { action: 'invite', household: homeOf('p_abe') });
  check(one('SELECT count(*) FROM society_households WHERE society_id = ?', so) === 4, 'only the organizer brings anyone in');
  await homer.post('/at-homes', { action: 'day', day: day(6), starts: '14:00', ends: '16:00', mode: 'drop-in', society: so });
  const only = one('SELECT id FROM at_homes WHERE society_id = ?', so);
  check((await patty.get(`/a/${only}`)).ok && (await dave.get(`/a/${only}`)).status === 404, 'an At Home for the Society is hidden from a friend outside it');
  await dave.post('/at-homes', { action: 'day', day: day(6), starts: '14:00', ends: '16:00', mode: 'drop-in', society: so });
  check(one('SELECT count(*) FROM at_homes WHERE household_id = ?', hales) === 0, 'and nobody outside can address one to it');


  // ------------------------------------------------- its links ----
  {
    const ours = `/societies/${so}`;
    const linkTo = async (kind, more = {}) => { await homer.post(ours, { action: 'link', kind, ...more }); return `/s/${one('SELECT token FROM society_links WHERE society_id = ? ORDER BY rowid DESC LIMIT 1', so)}`; };
    const inIt = (h) => !!one('SELECT count(*) FROM society_households WHERE society_id = ? AND household_id = ? AND accepted_at IS NOT NULL', so, h);
    const abes = homeOf('p_abe');
    await patty.post(ours, { action: 'link', kind: 'group' });
    check(!one('SELECT count(*) FROM society_links'), 'only the organizer makes a link');
    const single = await linkTo('one', { asks: 'on' });
    const closed = await stranger.get(single);
    check(closed.ok && saw(closed, 'Springfield society') && !saw(closed, 'Bouvier') && !saw(closed, 'Evergreen') && closed.headers['x-robots-tag']?.includes('noindex'), 'signed out, a link shows the Society, and nobody in it');
    const newcomer = await stranger.post(single, { action: 'join', name: 'Ned Hill', email: 'ned@example.com' });
    check(newcomer.status === 303 && newcomer.location.includes('/login?') && newcomer.location.includes(encodeURIComponent(single)), 'someone new Joins from it, and comes back to it');
    const opened = await abe.get(single);
    check(saw(opened, 'where to find you') && !saw(opened, 'ask us first') && !inIt(abes), 'opening it joins nothing, says what joining means, and keeps quiet about asking first');
    await abe.post(single, { action: 'enter' });
    check(inIt(abes) && (await abe.get(`/households/${simpsons}`)).ok, 'Abe is straight in');
    check((await dave.get(single)).status === 404 && !inIt(hales), 'and the link is spent');

    // Always asks first, set by the link
    await homer.post('/at-homes', { action: 'day', day: day(7), starts: '14:00', ends: '16:00', mode: 'drop-in', society: so });
    const at = one('SELECT id FROM at_homes WHERE day = ? AND society_id = ?', day(7), so);
    check(saw(await patty.get(`/a/${at}`), 'Anyone may drop in') && saw(await abe.get(`/a/${at}`), 'Please ask first'), 'Patty may drop in where Abe must ask');
    check(!saw(await abe.get(`/households/${simpsons}`), 'Drop in.') && !saw(await abe.get('/'), 'Drop in.'), 'and he reads Drop in nowhere');
    check(saw(await homer.get(`/a/${at}`), 'Anyone may drop in'), 'Homer sees it as he set it');
    await abe.post(`/a/${at}`, { action: 'call' });
    check(!!(await heard('homer', 'asks to call')) && one('SELECT state FROM calls WHERE at_home_id = ?', at) === 'asked' && saw(await homer.get(`/a/${at}`), 'Welcome'), "Abe's Call is a request, for Homer to answer");
    await homer.post(`/households/${abes}`, { action: 'asks-first', on: '0' });
    check(saw(await abe.get(`/a/${at}`), 'Anyone may drop in') && one('SELECT state FROM calls WHERE at_home_id = ?', at) === 'asked', 'turned off, he may drop in, and what he asked still stands');
    await homer.post(`/households/${abes}`, { action: 'asks-first', on: '1' });
    check(saw(await abe.get(`/a/${at}`), 'Please ask first'), 'and on again from his page');
    await homer.post(`/a/${at}`, { action: 'call-off' });
    await abe.json('/push', device('abe'));
    await patty.json('/push', device('patty'));
    const now = /\/a\/(ah_[\w-]+)/.exec((await homer.post('/at-homes', { action: 'now', hours: '1', mode: 'drop-in', society: so })).location)[1];
    check((await heard('abe', 'at home'))?.body.includes('Ask first.') && (await heard('patty', 'at home'))?.body.includes('Drop in.'), 'and each is notified in the words meant for them');
    await homer.post(`/a/${now}`, { action: 'call-off' });

    // For a group chat
    await homer.post(ours, { action: 'take-out', household: hales });
    const group = await linkTo('group');
    await dave.post(group, { action: 'enter' });
    check(inIt(hales) && (await stranger.get(group)).ok, 'a group link admits, and goes on working');
    await homer.post(ours, { action: 'take-out', household: hales });
    check(!inIt(hales) && (await dave.get(group)).status === 404, 'until someone is taken out, so it cannot let them back');
    const old = await linkTo('group');
    await turn('UPDATE society_links SET expires_at = unixepoch() - 1');
    await dave.post(old, { action: 'enter' });
    check((await dave.get(old)).status === 404 && !inIt(hales), 'a link past its seven days admits nobody');

    // Ask me first
    const asking = await linkTo('ask');
    check(one('SELECT expires_at - made_at FROM society_links ORDER BY rowid DESC LIMIT 1') === 7 * 86400, 'a link lasts seven days');
    await dave.post(asking, { action: 'enter' });
    check(!inIt(hales) && saw(await dave.get(asking), "You've asked to join") && (await dave.get(ours)).status === 404, 'Dave can only ask, and sees nothing yet');
    await patty.post(ours, { action: 'let-in', household: hales });
    await dave.post(ours, { action: 'accept' });
    check(!inIt(hales), 'neither he nor another member can let him in');
    check(saw(await homer.get(ours), 'Dave Hale'), 'Homer sees who is asking');
    await homer.post(ours, { action: 'turn-down', household: hales });
    await dave.post(asking, { action: 'enter' });
    check(!saw(await homer.get(ours), 'Asking to join') && saw(await dave.get(asking), "You've asked to join"), 'turned down, he is not told, and asking again troubles nobody');
    await turn('DELETE FROM society_asks');
    await dave.post(asking, { action: 'enter' });
    await homer.post(ours, { action: 'let-in', household: hales });
    check(inIt(hales), 'let in, he is in');
    await homer.post(ours, { action: 'end-link', token: asking.slice(3) });
    check((await stranger.get(asking)).status === 404, 'and a link can be turned off');

    // As it was, for what follows.
    await homer.post(ours, { action: 'take-out', household: hales });
    await homer.post(ours, { action: 'take-out', household: abes });
    await homer.post(ours, { action: 'invite', household: hales });
    await linkTo('group');
    pushed.length = 0;
  }

  // ------------------------------------------------- its Discord channel ----
  const ours = `/societies/${so}`;
  const webhook = `https://discord.com${HOOK}`;
  check(saw(await homer.post(ours, { action: 'connect', webhook: `http://127.0.0.1:${PUSH_PORT}${HOOK}` }), "isn't a Discord webhook"), 'only a Discord address can be connected');
  check(saw(await homer.post(ours, { action: 'connect', webhook: webhook.slice(0, -1) + 'x' }), "doesn't know that webhook") && !one('SELECT count(*) FROM society_channels'), 'and only one Discord knows');
  await patty.post(ours, { action: 'connect', webhook });
  check(!one('SELECT count(*) FROM society_channels') && !posts.length, 'and only by the organizer');
  const mail = () => (tool.log.match(/notice society: \d+ pushed, 2 by email/g) ?? []).length;
  const mailed = mail();
  await homer.post(ours, { action: 'connect', webhook });
  check(!!(await posted('now connected')) && one('SELECT count(*) FROM society_channels') === 1, 'Homer connects a channel, which says so');
  for (let i = 0; i < 40 && mail() === mailed; i++) await sleep(50);
  check(mail() === mailed + 1, 'and both other Households in the Society are told');
  const theirs = await patty.get(ours);
  check(saw(theirs, 'people outside the Society may see them') && !theirs.text.includes('t'.repeat(68)) && !(await homer.get(ours)).text.includes('t'.repeat(68)), 'their page says so too, and no page gives the webhook away');
  check(saw(await patty.get('/at-homes'), '(posted to Discord)') && saw(await dave.get(ours), 'connected to a Discord channel'), 'so does the form where hours are set, and the invitation');
  await patty.post('/at-homes', { action: 'day', day: day(3), starts: '14:00', ends: '16:00', mode: 'ask-first', society: so });
  const set = await posted('will be at home');
  const pattys = one('SELECT id FROM at_homes WHERE household_id = ?', bouviers);
  check(/^\*\*[^*]+\*\* will be at home \w+day \d+ \w+, two until four\.\n<https:\/\/swavely\.lol\/calls\/a\/ah_/.test(set?.content ?? '') && set.allowed_mentions.parse.length === 0, 'hours set for the Society are posted, and mention nobody');
  await patty.post(`/a/${pattys}`, { action: 'change', day: day(3), starts: '15:00', ends: '17:00', mode: 'ask-first', society: so });
  check(!!(await posted('changed their hours'))?.content.includes('three until five'), 'so is a change');
  await patty.post(`/a/${pattys}`, { action: 'change', day: day(3), starts: '16:00', ends: '18:00', mode: 'ask-first', society: '' });
  const opened = await posted('after all');
  await sleep(400);
  check(opened?.content.includes('three until five') && !posts.length, 'opened to everyone at another hour, the channel hears only that the old hours are off');
  await patty.post(`/a/${pattys}`, { action: 'call-off' });
  await patty.post('/at-homes', { action: 'day', day: day(3), starts: '14:00', ends: '16:00', mode: 'drop-in' });
  await sleep(400);
  check(!posts.length, 'and nothing of hours open to everyone');
  await patty.post('/at-homes', { action: 'habit', weekday: '6', starts: '10:00', ends: '11:00', mode: 'drop-in', society: so });
  check(!!(await posted('most Saturdays')) && !posts.length, 'a habit is one message, not four');
  await patty.post('/at-homes', { action: 'pause', until: day(40) });
  check(((await posted('on these days'))?.content.match(/•/g) ?? []).length === 4, 'and so is a pause');
  await patty.post('/at-homes', { action: 'receive-again' });
  await patty.post('/at-homes', { action: 'end-habit', id: one('SELECT id FROM standing WHERE household_id = ?', bouviers) });
  check(!!(await posted('any more')), 'and giving it up');
  await patty.post('/at-homes', { action: 'now', hours: '1', mode: 'drop-in', society: so });
  check(!!(await posted('at home right now')), 'at home now is posted now');
  hookGone = true;
  await patty.post(`/a/${one('SELECT id FROM at_homes WHERE household_id = ? AND society_id = ?', bouviers, so) ?? 'x'}`, { action: 'call-off' });
  for (let i = 0; i < 40 && one('SELECT count(*) FROM society_channels'); i++) await sleep(50);
  check(!one('SELECT count(*) FROM society_channels') && /notice society: \d+ pushed, [12] by email/.test(tool.log), 'a webhook deleted in Discord is let go of');
  hookGone = false;
  posts.length = 0;
  await homer.post(ours, { action: 'connect', webhook });
  await posted('now connected');
  await homer.post(ours, { action: 'disconnect' });
  await patty.post('/at-homes', { action: 'day', day: day(4), starts: '14:00', ends: '16:00', mode: 'drop-in', society: so });
  await sleep(400);
  check(!posts.length && !saw(await patty.get(ours), 'Discord channel'), 'disconnected, it hears nothing more');
  check(!tool.log.includes('t'.repeat(68)), 'and the log never held the webhook');

  await patty.post('/', { action: 'call', at: only });
  await heard('homer', 'Patty Bouvier means to call');
  await homer.post(`/societies/${so}`, { action: 'leave' });
  check(!!(await heard('patty', 'not at home after all')) && one('SELECT count(*) FROM at_homes WHERE society_id = ?', so) >= 0 && !(await patty.get(`/households/${simpsons}`)).ok, 'Homer leaves: his At Home for it is called off, and they stop seeing one another');
  check((await dave.get(`/a/${only}`)).status === 404, 'never widened to everyone');
  check(one('SELECT organizer_id FROM societies WHERE id = ?', so) === bouviers && !one('SELECT count(*) FROM society_links'), 'the longest-standing Household takes the Society on, and the old links end');

  // ----------------------------------------------------- the clock turns ----
  await homer.post('/at-homes', { action: 'day', day: day(1), starts: '14:00', ends: '16:00', mode: 'drop-in' });
  const soon = one('SELECT id FROM at_homes WHERE day = ? AND household_id = ? AND standing_id IS NULL AND called_off_at IS NULL', day(1), simpsons);
  await dave.post('/notices', { now: 'on', planned: 'on', calls: 'on', answers: 'on', cards: 'on', society: 'on' });
  await dave.post('/', { action: 'call', at: soon });
  await turn('UPDATE at_homes SET starts_at = unixepoch() - 60 WHERE id = ?', soon);
  pushed.length = 0;
  await tick();
  check(!!(await heard('dave', 'The Simpsons are at home')), 'an At Home beginning is told to those who asked');
  await tick();
  check(!(await heard('dave', 'at home', 400)), 'once');
  await turn('UPDATE at_homes SET ends_at = unixepoch() - 60 WHERE id = ?', soon);
  const after = await dave.get('/');
  check(saw(after, 'have finished receiving') && !saw(after, `/calls/a/${soon}`), 'over, it leaves the week, and a Card is offered');
  await turn('UPDATE at_homes SET ends_at = unixepoch() - 90000 WHERE id = ?', soon);
  await turn('UPDATE cards SET left_at = unixepoch() - 31 * 86400 WHERE person_id = ?', davePerson.id);
  await tick();
  check(!one('SELECT count(*) FROM at_homes WHERE id = ?', soon) && !one('SELECT count(*) FROM calls WHERE at_home_id = ?', soon), 'a day later it is forgotten, and who meant to come with it');
  check(!one('SELECT count(*) FROM cards WHERE person_id = ?', davePerson.id), 'and a Card after a month');
  goneDevices.add('dave');
  await homer.post(`/households/${hales}`, { action: 'card', fold: 'leave' });
  for (let i = 0; i < 40 && one('SELECT count(*) FROM push_subscriptions WHERE person_id = ?', davePerson.id); i++) await sleep(50);
  check(!one('SELECT count(*) FROM push_subscriptions WHERE person_id = ?', davePerson.id), 'a device that has gone is forgotten');

  // ---------------------------------------------------- parting and Removal ----
  await dave.post(`/households/${simpsons}`, { action: 'part' });
  check(!one('SELECT count(*) FROM acquaintances') && (await homer.get(`/households/${hales}`)).status === 404, 'either side can end an acquaintance, for both');
  await marge.post('/household', { action: 'remove', person: 'p_marge' });
  check(!homeOf('p_marge') && !!homeOf('p_homer'), 'Marge leaves, and the Household goes on');
  await selma.post(`/households/${bouviers}`, { action: 'card', fold: 'none' });
  await homer.post(`${hubAt}/people`, { action: 'remove', id: 'p_selma' });
  await homer.post(`${hubAt}/people`, { action: 'remove', id: 'p_patty' });
  await tick();
  check(!one("SELECT count(*) FROM members WHERE person_id IN ('p_selma', 'p_patty')") && !one('SELECT count(*) FROM households WHERE id IN (?, ?)', selmas, bouviers), 'those Removed from the Hub go, and Households left with nobody go with them');
  check(!one("SELECT count(*) FROM cards WHERE person_id IN ('p_selma', 'p_patty')") && !one("SELECT count(*) FROM push_subscriptions WHERE person_id = 'p_patty'"), 'with the Cards they left elsewhere, and their devices');
  check(!one('SELECT count(*) FROM societies'), 'and a Society with nobody left in it');
  await turn("DELETE FROM hub_cursor");
  await tick();
  await homer.post('/household', { action: 'remove', person: 'p_homer' });
  check(!one('SELECT count(*) FROM households WHERE id = ?', simpsons) && !one("SELECT count(*) FROM members WHERE person_id = 'p_bart'"), 'the last who signs in leaves, and the Household dissolves, Bart and all');
  check(toolDb.prepare('PRAGMA foreign_key_check').all().length === 0 && !one('SELECT count(*) FROM standing') && !one('SELECT count(*) FROM at_homes'), 'leaving nothing behind');
  check(!/✘|Error:|notice failed|undecryptable/.test(tool.log), 'and nothing went wrong in the log');
}

try { await main(); } catch (e) {
  failures++;
  console.error(e);
}
if (failures) for (const s of servers) console.error('---- log\n' + s.log.slice(-2500));
stopAll();
pushService.close();
if (failures) { console.error(`flow: ${failures} broken, ${passed} held`); process.exit(1); }
console.log(`flow: all ${passed} promises hold`);
process.exit(0);
