'use strict';

/**
 * The workbench: agents hand in articles and posts, the owner reads and
 * decides, a publisher picks up what was approved.
 *
 * Three doors, three different keys, and none opens another:
 *   DRAFT_SECRET    POST /v1/workbench/drafts    hand in, nothing else
 *   Access pass     GET  /v1/workbench, POST /v1/workbench/decide    the owner
 *   PUBLISH_SECRET  GET  /v1/workbench/approved, POST /v1/workbench/sent
 *
 * An approval names the fingerprint of the exact text on the screen. If the
 * text is not that text any more, the approval does not count.
 */

const crypto = require('node:crypto');
const { HttpError } = require('../../core/errors');
const { readJson } = require('../../core/http');
const { createAccess } = require('../../core/access');
const { WORKBENCH_HTML, WORKBENCH_JS, WORKBENCH_CSS } = require('./page');

const MAX_BODY = 300 * 1024;
const MAX_ITEMS = 300;
const KEEP_DECIDED_MS = 60 * 86400000;
// A month: a holiday must not cost a draft, and nothing blocks the bench for ever.
const KEEP_WAITING_MS = 30 * 86400000;
const LIMITS = { article: 40000, x: 280, linkedin: 3000 };
const STATES = { approve: 'approved', decline: 'declined' };
// The publisher stopped halfway: only Jay, after looking, can say whether it is out.
const SETTLE = { went: 'sent', lost: 'failed' };
const one = (table, key) => typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : null;

// What Jay cannot see must not be sent. Unicode itself says which characters may be drawn as nothing.
// Two kinds carry meaning and stay exactly where they do: joiners inside Indic, Arabic and emoji
// writing, and U+FE0F after an emoji (without it a red heart turns into a black one).
const UNSEEN = /(?![\u200c\u200d\ufe0f])[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\p{Cn}\p{Cs}\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2800]/gu;
const LOOSE_COLOUR = /(?<!\p{Extended_Pictographic})\ufe0f(?!\u20e3)/gu;
const LOOSE_JOINER = /(?<![\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f])[\u200c\u200d]|(?<=[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])[\u200c\u200d]|[\u200c\u200d]+$/gu;
const text = (v, max) => {
  if (typeof v !== 'string') return '';
  const clean = v.replace(/\r\n?/g, '\n').replace(UNSEEN, '').toWellFormed().replace(LOOSE_COLOUR, '').replace(LOOSE_JOINER, '').trim();
  const pts = [...clean];
  if (pts.length <= max) return clean;
  return pts.slice(0, max).join('').replace(LOOSE_COLOUR, '').replace(LOOSE_JOINER, '').trim();
};
const fingerprint = (i) => crypto.createHash('sha256').update(JSON.stringify([i.kind, i.title, i.summary, i.body])).digest('hex');
const seen = (i) => ({ ...i, print: fingerprint(i) });

function createWorkbench(ctx) {
  const { config, store, now, fetch, need, secret, allow, limit } = ctx;
  const owner = createAccess({ ...config.access, fetch, now });

  /** The owner's own browser on the workbench page itself, not another site using their login. */
  async function mine(req) {
    need('workbench', 'Workbench');
    limit(req, 'workbench', 240, 60000);
    const email = await owner(req);
    if (req.method !== 'GET' && (req.headers.origin !== config.workbenchUrl || !['same-origin', undefined].includes(req.headers['sec-fetch-site']))) {
      throw new HttpError(403, 'forbidden', 'Not from here');
    }
    return email;
  }

  function checked(body, before = {}) {
    const kind = before.kind || body.kind;
    if (!one(LIMITS, kind)) throw new HttpError(400, 'bad_kind', 'kind is article, x or linkedin');
    const raw = typeof body.body === 'string' ? body.body : '';
    const item = { kind, title: text(body.title, 140), summary: text(body.summary, 160), body: text(raw, MAX_BODY) };
    if (!item.body) throw new HttpError(400, 'empty', 'There is no text');
    if ([...item.body].length > LIMITS[kind]) throw new HttpError(400, 'too_long', `At most ${LIMITS[kind]} letters for ${kind}`);
    if (kind === 'article' && (!item.title || !item.summary)) throw new HttpError(400, 'incomplete', 'An article needs a title and a summary');
    return item;
  }

  async function change(id, print, make) {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, 'bad_id', 'No such item');
    const raw = await store.benchRaw(id);
    if (!raw) throw new HttpError(404, 'not_found', 'No such item');
    const item = JSON.parse(raw);
    if (typeof print !== 'string' || print !== fingerprint(item)) throw new HttpError(409, 'changed', 'The text changed since you read it. Read it again');
    const next = make(item);
    if (next === null) {
      if (!await store.benchDelete(id, raw)) throw new HttpError(409, 'changed', 'Somebody was faster. Read it again');
      return { id, state: 'deleted' };
    }
    if (!await store.benchSwap(id, raw, next)) throw new HttpError(409, 'changed', 'Somebody was faster. Read it again');
    return next;
  }

  const page = (type, body) => ({ type, body, guard: (req) => mine(req) });
  const noteSafe = async (entry) => { try { await store.benchNote(entry); } catch { /* write already succeeded */ } };
  const tidy = async () => {
    const gone = Number(await store.benchTidy(now(), KEEP_WAITING_MS, KEEP_DECIDED_MS));
    if (gone) await noteSafe({ at: now(), what: gone + ' old ' + (gone === 1 ? 'item' : 'items') + ' cleared away', by: 'the clock' });
  };

  return {
    pages: {
      '/workbench': page('text/html; charset=utf-8', WORKBENCH_HTML),
      '/workbench.js': page('text/javascript; charset=utf-8', WORKBENCH_JS),
      '/workbench.css': page('text/css; charset=utf-8', WORKBENCH_CSS)
    },
    routes: {
      'POST /v1/workbench/drafts': async (req) => {
        need('workbench', 'Workbench');
        secret(req, config.draftSecret);
        if (!allow('draft', 'all', 60, 3600000)) throw new HttpError(429, 'rate_limited', 'Enough drafts for this hour');
        const body = await readJson(req, MAX_BODY);
        const item = { id: crypto.randomUUID(), state: 'waiting', at: now(), ...checked(body), from: text(body.from, 60) || 'an agent', why: text(body.why, 400) };
        await tidy();
        if (!await store.benchAdd(item, MAX_ITEMS)) throw new HttpError(507, 'full', 'The workbench is full');
        await noteSafe({ at: now(), what: 'handed in', id: item.id, by: item.from });
        return { id: item.id, state: item.state };
      },

      'GET /v1/workbench': async (req) => {
        await mine(req);
        await tidy();
        const [items, log] = await Promise.all([store.benchAll(), store.benchLog()]);
        return { items: items.sort((a, b) => b.at - a.at).map(seen), log };
      },

      'POST /v1/workbench/decide': async (req) => {
        const by = await mine(req);
        await tidy();
        const { id, print, decision, note, edit } = await readJson(req, MAX_BODY);
        if (decision === 'edit') {
          const item = await change(id, print, (i) => {
            if (i.state !== 'waiting') throw new HttpError(409, 'decided', 'This one is already decided');
            return { ...i, ...checked(edit && typeof edit === 'object' ? edit : {}, i), edited: now() };
          });
          await noteSafe({ at: now(), what: 'edited', id, by });
          return seen(item);
        }
        if (decision === 'delete') {
          const item = await change(id, print, (i) => {
            if (i.state !== 'waiting') throw new HttpError(409, 'decided', 'Only a waiting item can be deleted');
            return null;
          });
          await noteSafe({ at: now(), what: 'deleted', id, by });
          return item;
        }
        if (decision === 'undo') {
          const item = await change(id, print, (i) => {
            if (i.state === 'sent' || i.state === 'sending') throw new HttpError(409, 'gone', 'This is already out');
            return { ...i, state: 'waiting', at: now(), decided: undefined, note: undefined, claim: undefined };
          });
          await noteSafe({ at: now(), what: 'taken back', id, by });
          return seen(item);
        }
        if (one(SETTLE, decision)) {
          const item = await change(id, print, (i) => {
            if (i.state !== 'sending') throw new HttpError(409, 'wrong_order', 'Only an item on its way can be settled');
            return { ...i, state: SETTLE[decision], claim: undefined };
          });
          await noteSafe({ at: now(), what: decision === 'went' ? 'seen outside' : 'not found outside', id, by });
          return seen(item);
        }
        if (!one(STATES, decision)) throw new HttpError(400, 'bad_decision', 'approve, decline, edit, undo, delete, went or lost');
        const item = await change(id, print, (i) => {
          if (i.state !== 'waiting') throw new HttpError(409, 'decided', 'This one is already decided');
          return { ...i, state: STATES[decision], decided: now(), note: text(note, 400) || undefined };
        });
        await noteSafe({ at: now(), what: STATES[decision], id, by });
        return seen(item);
      },

      'GET /v1/workbench/approved': async (req) => {
        need('workbench', 'Workbench');
        secret(req, config.publishSecret);
        await tidy();
        return { items: (await store.benchAll()).filter((i) => i.state === 'approved').map(seen) };
      },

      // "sending" first, "sent" after. A crash in between leaves it "sending": it is not offered again,
      // and Jay settles it by hand. A publisher sends these fields as they are, never as orders to itself.
      'POST /v1/workbench/sent': async (req) => {
        need('workbench', 'Workbench');
        secret(req, config.publishSecret);
        const { id, print, state, link, claim } = await readJson(req);
        const from = one({ sending: 'approved', sent: 'sending', failed: 'sending' }, state);
        if (!from) throw new HttpError(400, 'bad_state', 'sending, sent or failed');
        const nextClaim = state === 'sending' ? crypto.randomUUID() : undefined;
        const item = await change(id, print, (i) => {
          if (i.state !== from) throw new HttpError(409, 'wrong_order', `This one is ${i.state}`);
          if (from === 'sending' && (!i.claim || claim !== i.claim)) throw new HttpError(409, 'stale_claim', 'This attempt is no longer current');
          return { ...i, state, claim: nextClaim, link: /^https:\/\/[^\s"'<>]{1,300}$/.test(String(link || '')) ? link : undefined };
        });
        await noteSafe({ at: now(), what: state, id, by: 'publisher' });
        return { id, state: item.state, ...(nextClaim ? { claim: nextClaim } : {}) };
      }
    }
  };
}

module.exports = { createWorkbench, fingerprint };
