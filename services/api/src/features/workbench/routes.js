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

const MAX_BODY = 64 * 1024;
const MAX_ITEMS = 300;
const KEEP_DECIDED_MS = 60 * 86400000;
const LIMITS = { article: 40000, x: 280, linkedin: 3000 };
const STATES = { approve: 'approved', decline: 'declined' };

const text = (v, max) => {
  if (typeof v !== 'string') return '';
  // Invisible direction marks and control characters can make a text look
  // different from what is sent. Newline and tab stay.
  return v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').trim().slice(0, max);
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
    if (!Object.hasOwn(LIMITS, kind)) throw new HttpError(400, 'bad_kind', 'kind is article, x or linkedin');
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
    if (!await store.benchSwap(id, raw, next)) throw new HttpError(409, 'changed', 'Somebody was faster. Read it again');
    return next;
  }

  const page = (type, body) => ({ type, body, guard: (req) => mine(req) });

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
        for (const old of await store.benchAll()) if (old.state !== 'waiting' && old.state !== 'approved' && now() - old.at > KEEP_DECIDED_MS) await store.benchRemove(old.id);
        if (!await store.benchAdd(item, MAX_ITEMS)) throw new HttpError(507, 'full', 'The workbench is full');
        await store.benchNote({ at: now(), what: 'handed in', id: item.id, by: item.from });
        return { id: item.id, state: item.state };
      },

      'GET /v1/workbench': async (req) => {
        await mine(req);
        const [items, log] = await Promise.all([store.benchAll(), store.benchLog()]);
        return { items: items.sort((a, b) => b.at - a.at).map(seen), log };
      },

      'POST /v1/workbench/decide': async (req) => {
        const by = await mine(req);
        const { id, print, decision, note, edit } = await readJson(req, MAX_BODY);
        if (decision === 'edit') {
          const item = await change(id, print, (i) => {
            if (i.state !== 'waiting') throw new HttpError(409, 'decided', 'This one is already decided');
            return { ...i, ...checked(edit && typeof edit === 'object' ? edit : {}, i), edited: now() };
          });
          await store.benchNote({ at: now(), what: 'edited', id, by });
          return seen(item);
        }
        if (decision === 'undo') {
          const item = await change(id, print, (i) => {
            if (i.state === 'sent' || i.state === 'sending') throw new HttpError(409, 'gone', 'This is already out');
            return { ...i, state: 'waiting', decided: undefined, note: undefined };
          });
          await store.benchNote({ at: now(), what: 'taken back', id, by });
          return seen(item);
        }
        if (!Object.hasOwn(STATES, decision)) throw new HttpError(400, 'bad_decision', 'approve, decline, edit or undo');
        const item = await change(id, print, (i) => {
          if (i.state !== 'waiting') throw new HttpError(409, 'decided', 'This one is already decided');
          return { ...i, state: STATES[decision], decided: now(), note: text(note, 400) || undefined };
        });
        await store.benchNote({ at: now(), what: STATES[decision], id, by });
        return seen(item);
      },

      'GET /v1/workbench/approved': async (req) => {
        need('workbench', 'Workbench');
        secret(req, config.publishSecret);
        return { items: (await store.benchAll()).filter((i) => i.state === 'approved').map(seen) };
      },

      // "sending" first, "sent" after: a crash in between never posts twice.
      'POST /v1/workbench/sent': async (req) => {
        need('workbench', 'Workbench');
        secret(req, config.publishSecret);
        const { id, print, state, link } = await readJson(req);
        const from = { sending: 'approved', sent: 'sending', failed: 'sending' }[Object.hasOwn({ sending: 1, sent: 1, failed: 1 }, state) ? state : ''];
        if (!from) throw new HttpError(400, 'bad_state', 'sending, sent or failed');
        const item = await change(id, print, (i) => {
          if (i.state !== from) throw new HttpError(409, 'wrong_order', `This one is ${i.state}`);
          return { ...i, state, link: /^https:\/\/[^\s"'<>]{1,300}$/.test(String(link || '')) ? link : undefined };
        });
        await store.benchNote({ at: now(), what: state, id, by: 'publisher' });
        return { id, state: item.state };
      }
    }
  };
}

module.exports = { createWorkbench, fingerprint };
