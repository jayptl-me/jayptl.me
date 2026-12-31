// The workbench, met by its owner, by agents, by the publisher and by people who should not be there.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { boot, MON_0830_IST } from '../helpers/boot.mjs';

const TEAM = 'jay.cloudflareaccess.com', AUD = 'a'.repeat(64), ME = 'owner@example.com', HOME = 'https://workbench.jayptl.me';
const pair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const good = pair(), evil = pair();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const S = Math.floor(MON_0830_IST / 1000);
function pass({ key = good.privateKey, head = {}, claims = {} } = {}) {
  const h = b64({ alg: 'RS256', kid: 'k1', ...head }) + '.' + b64({ iss: 'https://' + TEAM, aud: [AUD], email: ME, exp: S + 3600, nbf: S - 10, ...claims });
  return h + '.' + crypto.sign('RSA-SHA256', Buffer.from(h), key).toString('base64url');
}
async function bench(env = {}, certs) {
  const asked = { n: 0 };
  const t = await boot({
    env: { WORKBENCH_URL: HOME, WORKBENCH_EMAIL: ME, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, DRAFT_SECRET: 'draft-key', PUBLISH_SECRET: 'publish-key', ...env },
    fetch: async (url) => {
      assert.equal(String(url), `https://${TEAM}/cdn-cgi/access/certs`); asked.n++;
      if (certs) return certs();
      return { ok: true, json: async () => ({ keys: [{ ...good.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }] }) };
    }
  });
  const me = (method, path, body, o = {}) => t.call(method, path, { body, origin: HOME, ...o, headers: { 'Cf-Access-Jwt-Assertion': pass(), 'Sec-Fetch-Site': 'same-origin', ...o.headers } });
  const agent = (body, token = 'draft-key') => t.call('POST', '/v1/workbench/drafts', { body, token });
  const list = async (claims = {}) => (await me('GET', '/v1/workbench', undefined, { headers: { 'Cf-Access-Jwt-Assertion': pass({ claims }) } })).body.items;
  return { ...t, me, agent, list, asked };
}
const POST = { kind: 'x', body: 'The lake is up.', from: 'writer', why: 'New site' };

test('a draft goes from an agent to the owner to the publisher', async () => {
  const t = await bench();
  assert.equal((await t.agent(POST)).status, 200);
  const [i] = await t.list();
  assert.equal(i.state, 'waiting'); assert.equal(i.body, POST.body);
  assert.deepEqual((await t.call('GET', '/v1/workbench/approved', { token: 'publish-key' })).body.items, []);
  assert.equal((await t.me('POST', '/v1/workbench/decide', { id: i.id, print: i.print, decision: 'approve' })).body.state, 'approved');
  const out = (await t.call('GET', '/v1/workbench/approved', { token: 'publish-key' })).body.items;
  assert.equal(out.length, 1);
  let claim;
  const tell = (state, link, c = claim) => t.call('POST', '/v1/workbench/sent', { token: 'publish-key', body: { id: i.id, print: i.print, state, link, ...(c ? { claim: c } : {}) } });
  assert.equal((await tell('sent')).status, 409, 'must say sending first');
  const claimed = await tell('sending');
  assert.equal(claimed.status, 200);
  claim = claimed.body.claim;
  assert.ok(claim, 'sending returns a claim token');
  assert.equal((await tell('sent', 'https://example.com', 'wrong-claim')).status, 409, 'stale claim refused');
  assert.equal((await tell('sending')).status, 409, 'nothing is sent twice');
  assert.equal((await tell('sent', 'https://x.com/jay/1')).status, 200);
  assert.equal((await t.list())[0].link, 'https://x.com/jay/1');
  assert.equal((await t.me('POST', '/v1/workbench/decide', { id: i.id, print: i.print, decision: 'undo' })).status, 409);
});

test('no pass, a forged pass and somebody else\'s pass all stay outside', async () => {
  const t = await bench();
  await t.agent(POST);
  const none = b64({ alg: 'none', kid: 'k1' }) + '.' + b64({ iss: 'https://' + TEAM, aud: [AUD], email: ME, exp: S + 3600 }) + '.';
  const pem = good.publicKey.export({ type: 'spki', format: 'pem' }), h = b64({ alg: 'HS256', kid: 'k1' }) + '.' + b64({ iss: 'https://' + TEAM, aud: [AUD], email: ME, exp: S + 3600 });
  const cut = pass().split('.'); cut[1] = b64({ iss: 'https://' + TEAM, aud: [AUD], email: ME, exp: S + 999999 });
  const bad = {
    nothing: '', rubbish: 'a.b.c', none, hmac: h + '.' + crypto.createHmac('sha256', pem).update(h).digest('base64url'), changed: cut.join('.'),
    'other key': pass({ key: evil.privateKey }), 'unknown key': pass({ head: { kid: 'k9' } }), expired: pass({ claims: { exp: S - 60 } }), 'no end': pass({ claims: { exp: undefined } }), early: pass({ claims: { nbf: S + 600 } }),
    'other app': pass({ claims: { aud: ['b'.repeat(64)] } }), 'other team': pass({ claims: { iss: 'https://evil.cloudflareaccess.com' } }), 'other person': pass({ claims: { email: 'x@example.com' } }), 'no person': pass({ claims: { email: undefined } })
  };
  for (const [name, token] of Object.entries(bad)) for (const path of ['/workbench', '/workbench.js', '/v1/workbench']) {
    const r = await t.call('GET', path, { headers: { 'Cf-Access-Jwt-Assertion': token } });
    assert.equal(r.status, 403, `${name} at ${path}`); assert.ok(!JSON.stringify(r.body).includes(POST.body));
  }
});

test('odd spellings of the address do not open a side door', async () => {
  const t = await bench();
  for (const p of ['/workbench/', '/%77orkbench', '/workbench%2F', '//workbench', '/WORKBENCH', '/v1/workbench%2Fdecide', '/v1//workbench', '/admin/../workbench']) { const r = await t.call('GET', p); assert.ok([403, 404].includes(r.status) || r.body.service === 'jayptl-api', `${p} gave ${r.status}`); assert.ok(!/<title>Workbench/.test(JSON.stringify(r.body)), p); }
});

test('each key opens its own door only', async () => {
  const t = await bench();
  await t.agent(POST);
  const [i] = await t.list();
  for (const [token, method, path] of [['draft-key', 'GET', '/v1/workbench'], ['draft-key', 'POST', '/v1/workbench/decide'], ['draft-key', 'GET', '/v1/workbench/approved'], ['draft-key', 'POST', '/v1/workbench/sent'], ['publish-key', 'GET', '/v1/workbench'], ['publish-key', 'POST', '/v1/workbench/decide'], ['publish-key', 'POST', '/v1/workbench/drafts'], ['admin-secret', 'POST', '/v1/workbench/decide'], ['draft-key', 'GET', '/v1/export']]) {
    const r = await t.call(method, path, { token, body: method === 'POST' ? { id: i.id, print: i.print, decision: 'approve', state: 'sending' } : undefined });
    assert.ok([401, 403].includes(r.status), `${token} at ${path} gave ${r.status}`);
  }
  assert.equal((await t.list())[0].state, 'waiting');
});

test('another website cannot press the button with the owner\'s login', async () => {
  const t = await bench();
  await t.agent(POST);
  const [i] = await t.list(), go = (o) => t.me('POST', '/v1/workbench/decide', { id: i.id, print: i.print, decision: 'approve' }, o);
  assert.equal((await go({ origin: 'https://evil.example' })).status, 403);
  assert.equal((await go({ origin: 'https://jayptl.me' })).status, 403);
  assert.equal((await go({ headers: { 'Sec-Fetch-Site': 'same-site' } })).status, 403);
  assert.equal((await t.list())[0].state, 'waiting');
});

test('a yes counts only for the text that was read', async () => {
  const t = await bench();
  await t.agent(POST);
  const [i] = await t.list();
  const e = await t.me('POST', '/v1/workbench/decide', { id: i.id, print: i.print, decision: 'edit', edit: { body: 'My words.' } });
  assert.equal(e.body.body, 'My words.'); assert.notEqual(e.body.print, i.print);
  assert.equal((await t.me('POST', '/v1/workbench/decide', { id: i.id, print: i.print, decision: 'approve' })).status, 409);
  assert.equal((await t.me('POST', '/v1/workbench/decide', { id: i.id, decision: 'approve' })).status, 409);
  assert.equal((await t.me('POST', '/v1/workbench/decide', { id: i.id, print: e.body.print, decision: 'approve' })).status, 200);
  assert.equal((await t.me('POST', '/v1/workbench/decide', { id: i.id, print: e.body.print, decision: 'edit', edit: { body: 'Later.' } })).status, 409);
});

test('two decisions at the same moment: one wins', async () => {
  const t = await bench();
  await t.agent(POST);
  const [i] = await t.list(), r = await Promise.all(['approve', 'decline'].map((decision) => t.me('POST', '/v1/workbench/decide', { id: i.id, print: i.print, decision })));
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 409]);
});

test('bad drafts are refused and hidden characters are taken out', async () => {
  const t = await bench();
  for (const b of [{ ...POST, kind: 'constructor' }, { ...POST, kind: '__proto__' }, { ...POST, body: '' }, { ...POST, body: 7 }, { ...POST, body: 'x'.repeat(281) }, { kind: 'article', body: 'no title' }]) assert.equal((await t.agent(b)).status, 400, JSON.stringify(b).slice(0, 60));
  assert.equal((await t.agent({ ...POST, body: 'x'.repeat(210000) })).status, 413);
  await t.agent({ ...POST, body: 'pay\u202e me\u200b\u0007 <b>now</b>', state: 'approved', id: 'mine' });
  const [i] = await t.list();
  assert.equal(i.body, 'pay me <b>now</b>'); assert.equal(i.state, 'waiting'); assert.notEqual(i.id, 'mine');
});

test('invisible formatting is removed without breaking Indic joiners or emoji sequences', async () => {
  const t = await bench();
  const hidden = [
    '\u00ad', '\u034f', '\u061c', '\u115f', '\u1160', '\u180b', '\u180c', '\u180d', '\u180e',
    '\u206a', '\u206b', '\u206c', '\u206d', '\u206e', '\u206f', '\u2800', '\u3164', '\ufe00', '\ufe0f',
    '\uffa0', '\ufff9', '\ufffa', '\ufffb', '\u{110bd}', '\u{110cd}', '\u{13430}', '\u{1343f}',
    '\u{1bca0}', '\u{1bca3}', '\u{1d173}', '\u{1d17a}', '\u{e0000}', '\u{e0001}', '\u{e007f}', '\u{e0100}', '\u{e01ef}'
  ];
  for (const c of hidden) {
    const posted = await t.agent({ ...POST, body: `before${c}after` });
    assert.equal(posted.status, 200, `U+${c.codePointAt(0).toString(16)}`);
    const item = (await t.list()).find((i) => i.id === posted.body.id);
    assert.equal(item.body, 'beforeafter', `U+${c.codePointAt(0).toString(16)}`);
  }
  const heart = await t.agent({ ...POST, body: '❤️ ☀️ 1️⃣ ❤️‍🔥 pay\u200dment\u200c here\u200d' });
  assert.equal((await t.list()).find((i) => i.id === heart.body.id).body, '❤️ ☀️ 1️⃣ ❤️‍🔥 payment here');
  const readable = '👨‍👩‍👧‍👦 🧑🏽‍💻; हिन्दी क्\u200cष; ગુજરાતી ક્\u200dષ';
  const posted = await t.agent({ ...POST, body: readable });
  assert.equal((await t.list()).find((i) => i.id === posted.body.id).body, readable);
});

test('guessing keys locks the door, and agents cannot flood the bench', async () => {
  const t = await bench();
  for (let n = 0; n < 10; n++) assert.equal((await t.call('POST', '/v1/workbench/drafts', { token: 'x' + n, body: POST, ip: '198.51.100.9' })).status, 401);
  assert.equal((await t.call('POST', '/v1/workbench/drafts', { token: 'draft-key', body: POST, ip: '198.51.100.9' })).status, 429);
  let last; for (let n = 0; n < 61; n++) last = await t.agent(POST);
  assert.equal(last.status, 429);
});

test('a full workbench lets only the owner delete, never evicts a live draft', async () => {
  const t = await bench();
  for (let n = 0; n < 300; n++) t.redis.run(['HSET', 'wb:items', `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, JSON.stringify({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, state: 'waiting', at: MON_0830_IST, kind: 'x', title: '', summary: '', body: `Draft ${n}`, from: 'writer', why: '' })]);
  const [i] = await t.list();
  assert.match((await t.me('GET', '/workbench.js')).body, /button\('Delete'/);
  for (const token of ['draft-key', 'publish-key']) assert.equal((await t.call('POST', '/v1/workbench/decide', { token, body: { id: i.id, print: i.print, decision: 'delete' } })).status, 403);
  assert.equal((await t.agent(POST)).status, 507);
  assert.equal((await t.list()).length, 300);
  assert.ok((await t.list()).some((item) => item.body === 'Draft 299'), 'a new agent draft must not push out an existing one');
  assert.deepEqual((await t.me('POST', '/v1/workbench/decide', { id: i.id, print: i.print, decision: 'delete' })).body, { id: i.id, state: 'deleted' });
  assert.equal((await t.list()).length, 299);
  assert.equal((await t.agent(POST)).status, 200);
  assert.equal((await t.list()).length, 300);
});

test('waiting items expire after a month while approved work stays, and the log says so', async () => {
  const t = await bench();
  const old = (await t.agent(POST)).body;
  const keep = (await t.agent({ ...POST, body: 'Keep this approved' })).body;
  const item = (await t.list()).find((i) => i.id === keep.id);
  assert.equal((await t.me('POST', '/v1/workbench/decide', { id: item.id, print: item.print, decision: 'approve' })).status, 200);
  t.setNow(MON_0830_IST + 29 * 86400000);
  assert.equal((await t.list({ exp: S + 30 * 86400, nbf: S + 29 * 86400 - 10 })).length, 2, 'a holiday costs nothing');
  t.setNow(MON_0830_IST + 30 * 86400000);
  assert.equal((await t.agent({ ...POST, body: 'Fresh work' })).status, 200);
  assert.equal(await t.redis.command(['HLEN', 'wb:items']), 2, 'the expired waiting item must not block new work');
  const left = await t.list({ exp: S + 31 * 86400, nbf: S + 30 * 86400 - 10 });
  assert.ok(left.some((i) => i.id === keep.id && i.state === 'approved'));
  assert.ok(left.some((i) => i.body === 'Fresh work'));
  assert.ok(!left.some((i) => i.id === old.id));
  assert.match(String(await t.redis.command(['LRANGE', 'wb:log', 0, 5])), /1 old item cleared away/);
});

test('taking back an old declined item starts a fresh waiting time', async () => {
  const t = await bench();
  await t.agent(POST);
  const [item] = await t.list();
  assert.equal((await t.me('POST', '/v1/workbench/decide', { id: item.id, print: item.print, decision: 'decline' })).status, 200);
  t.setNow(MON_0830_IST + 45 * 86400000);
  const claims = { exp: S + 46 * 86400, nbf: S + 45 * 86400 - 10 };
  const back = await t.me('POST', '/v1/workbench/decide', { id: item.id, print: item.print, decision: 'undo' }, { headers: { 'Cf-Access-Jwt-Assertion': pass({ claims }) } });
  assert.equal(back.status, 200);
  assert.equal(back.body.state, 'waiting');
  const left = await t.list(claims);
  assert.equal(left.length, 1);
  assert.equal(left[0].id, item.id);
});

test('without its settings, or with one key for two doors, the workbench stays shut', async () => {
  for (const env of [{ WORKBENCH_URL: '' }, { ACCESS_AUD: '' }, { ACCESS_TEAM_DOMAIN: '' }, { WORKBENCH_EMAIL: '' }, { DRAFT_SECRET: '' }, { PUBLISH_SECRET: '' }, { PUBLISH_SECRET: 'draft-key' }]) {
    const t = await bench(env); assert.equal((await t.me('GET', '/workbench')).status, 503, JSON.stringify(env)); assert.equal((await t.agent(POST)).status, 503);
  }
});

test('when the login service is away nobody gets in, and it is not asked again and again', async () => {
  const t = await bench({}, () => { throw new Error('away'); });
  for (let n = 0; n < 5; n++) assert.equal((await t.me('GET', '/v1/workbench')).status, 403);
  assert.equal(t.asked.n, 1);
});

test('the agent name is an escaped self-claim that grants no identity or decision', async () => {
  const t = await bench(), claimed = 'owner@example.com <img src=x onerror=alert(1)>';
  assert.equal((await t.agent({ ...POST, from: claimed })).status, 200);
  const [item] = await t.list();
  assert.equal(item.from, claimed);
  assert.equal(item.state, 'waiting', 'a name cannot approve its own draft');
  assert.equal((await t.call('GET', '/v1/workbench', { headers: { 'Cf-Access-Jwt-Assertion': pass({ claims: { email: claimed } }) } })).status, 403, 'a claimed name is not owner authentication');
  const page = await t.me('GET', '/workbench'), js = (await t.me('GET', '/workbench.js')).body;
  assert.ok(!page.body.includes(claimed), 'the self-claim is not rendered as server HTML');
  assert.match(js, /name claimed by the agent/);
  assert.match(js, /\$\('\.kind', c\)\.textContent = [^\n]*i\.from/);
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(/.test(js));
});

test('the page itself: no inline code, no HTML from drafts, cannot be framed', async () => {
  const t = await bench(), page = await t.me('GET', '/workbench'), js = (await t.me('GET', '/workbench.js')).body;
  assert.equal(page.status, 200); assert.match(page.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/); assert.equal(page.headers.get('x-frame-options'), 'DENY'); assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.ok(!/<script(?![^>]*src=)|style=|\son\w+=/i.test(page.body)); assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(/.test(js));
});

test('nothing that Unicode calls invisible survives, wherever it hides', async () => {
  const t = await bench(), all = []; for (let c = 1; c < 0xe1000; c++) if (/\p{Default_Ignorable_Code_Point}/u.test(String.fromCodePoint(c))) all.push(c); assert.ok(all.length > 300);
  const id = (await t.agent({ ...POST, body: 'a' + all.map((c) => String.fromCodePoint(c)).join('') + 'b left\u00a0\u200dright caf\u00e9\u200dx 1\ufe0f end' })).body.id;
  assert.equal((await t.list()).find((i) => i.id === id).body, 'ab left\u00a0right caf\u00e9x 1 end');
});

test('an item whose sender stopped halfway is settled by Jay alone, and is never offered twice', async () => {
  const t = await bench(); const take = async (body) => { await t.agent({ ...POST, body }); const i = (await t.list()).find((x) => x.body === body); await t.me('POST', '/v1/workbench/decide', { id: i.id, print: i.print, decision: 'approve' }); assert.equal((await t.call('POST', '/v1/workbench/sent', { token: 'publish-key', body: { id: i.id, print: i.print, state: 'sending' } })).status, 200); return i; };
  const a = await take('First'), b = await take('Second'), say = (i, decision) => t.me('POST', '/v1/workbench/decide', { id: i.id, print: i.print, decision });
  assert.deepEqual((await t.call('GET', '/v1/workbench/approved', { token: 'publish-key' })).body.items, []);
  for (const token of ['draft-key', 'publish-key']) assert.equal((await t.call('POST', '/v1/workbench/decide', { token, body: { id: a.id, print: a.print, decision: 'went' } })).status, 403);
  assert.equal((await say(a, 'went')).body.state, 'sent'); assert.equal((await say(a, 'lost')).status, 409); assert.equal((await say(a, 'undo')).status, 409);
  assert.equal((await say(b, 'lost')).body.state, 'failed'); assert.equal((await say(b, 'undo')).body.state, 'waiting');
});

test('kind, decision and state must be words, not lists that look like them', async () => {
  const t = await bench(); assert.equal((await t.agent({ ...POST, kind: ['x'] })).status, 400); await t.agent(POST); const [i] = await t.list();
  for (const decision of [['approve'], ['went'], { toString: 'approve' }, 'constructor']) assert.equal((await t.me('POST', '/v1/workbench/decide', { id: i.id, print: i.print, decision })).status, 400);
  assert.equal((await t.call('POST', '/v1/workbench/sent', { token: 'publish-key', body: { id: i.id, print: i.print, state: ['sending'] } })).status, 400);
});
