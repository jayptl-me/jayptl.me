'use strict';

/**
 * The workbench page. Everything an agent wrote is put on screen as plain
 * text, never as HTML, so a draft cannot do anything but be read.
 */

const WORKBENCH_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Workbench</title><link rel="stylesheet" href="/workbench.css"></head>
<body><header><h1>Workbench</h1><p id="say" role="status">One moment.</p></header>
<nav id="tabs" aria-label="Show"><button type="button" data-tab="waiting" aria-pressed="true">Waiting for you</button><button type="button" data-tab="approved" aria-pressed="false">Approved</button><button type="button" data-tab="sent" aria-pressed="false">Out</button><button type="button" data-tab="declined" aria-pressed="false">Not this</button></nav>
<main id="list"></main>
<details id="past"><summary>What happened</summary><ul id="log"></ul></details>
<template id="card"><article><p class="kind"></p><h2></h2><p class="sum"></p><p class="why"></p><div class="text" tabindex="0"></div><p class="more"></p>
<form hidden><label>Title<input name="title" maxlength="140"></label><label>Summary<input name="summary" maxlength="160"></label><label>Text<textarea name="body" rows="12"></textarea></label><p class="left"></p></form>
<div class="do"></div></article></template>
<script src="/workbench.js" defer></script></body></html>`;

const WORKBENCH_JS = `'use strict';
(() => {
  const $ = (s, e = document) => e.querySelector(s), KIND = { article: 'Article for jayptl.me', x: 'Post for X', linkedin: 'Post for LinkedIn' }, MAX = { article: 40000, x: 280, linkedin: 3000 }, GROUP = { sending: 'approved', failed: 'approved' };
  const EMPTY = { waiting: 'Nothing is waiting. Go and enjoy the lake.', approved: 'Nothing approved is waiting to go out.', sent: 'Nothing has gone out yet.', declined: 'You turned nothing down.' };
  let items = [], tab = 'waiting', busy = false;
  const say = (t) => { $('#say').textContent = t; }, when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const talk = async (path, body) => {
    const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', redirect: 'error', credentials: 'same-origin' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message || 'That did not work');
    return d;
  };
  const button = (label, act, cls) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (cls) b.className = cls; b.addEventListener('click', act); return b; };
  const decide = async (i, decision, extra, done) => {
    if (busy) return; busy = true; loadSeq++; document.body.classList.add('busy');
    try { const n = await talk('/v1/workbench/decide', { id: i.id, print: i.print, decision, ...extra }); items = n.state === 'deleted' ? items.filter((x) => x.id !== n.id) : items.map((x) => (x.id === n.id ? n : x)); draw(); say(done); }
    catch (e) { say(e.message); if (/Read it again/.test(e.message)) await load(e.message); }
    finally { busy = false; document.body.classList.remove('busy'); }
  };
  const card = (i) => {
    const c = $('#card').content.cloneNode(true).firstElementChild, act = $('.do', c), form = $('form', c), left = $('.left', c);
    $('.kind', c).textContent = KIND[i.kind] + ', name claimed by the agent: ' + i.from + ', ' + when(i.at) + (i.edited ? ', changed by you' : '');
    $('h2', c).textContent = i.title; $('h2', c).hidden = !i.title; $('.sum', c).textContent = i.summary; $('.sum', c).hidden = !i.summary;
    $('.why', c).textContent = i.why ? 'Why now: ' + i.why : ''; $('.why', c).hidden = !i.why; $('.text', c).textContent = i.body;
    $('.more', c).textContent = i.state === 'failed' ? 'It could not be sent. Take it back, then approve it again.' : i.state === 'sending' ? 'On its way. If this stays for long, the sender stopped halfway: look whether it is out, then say so here.' : i.note ? 'You said: ' + i.note : i.link ? i.link : ''; $('.more', c).hidden = !$('.more', c).textContent;
    if (i.state === 'waiting') {
      const main = () => [button(i.kind === 'article' ? 'Approve this article' : 'Approve this post', () => decide(i, 'approve', {}, 'Approved. It goes out with the next round.'), 'yes'), button('Change it', edit), button('Not this', () => decide(i, 'decline', {}, 'Put away. You can take it back.')), button('Delete', () => decide(i, 'delete', {}, 'Deleted.'))];
      const edit = () => { form.hidden = false; $('.text', c).hidden = true; for (const n of ['title', 'summary', 'body']) form.elements[n].value = i[n]; for (const n of ['title', 'summary']) form.elements[n].parentElement.hidden = i.kind !== 'article'; count(); act.replaceChildren(button('Save my version', () => decide(i, 'edit', { edit: { title: form.elements.title.value, summary: form.elements.summary.value, body: form.elements.body.value } }, 'Saved. Read it once more, then approve.'), 'yes'), button('Leave it', () => { form.hidden = true; $('.text', c).hidden = false; act.replaceChildren(...main()); act.children[1].focus(); })); form.elements.body.focus(); };
      const count = () => { const n = MAX[i.kind] - [...form.elements.body.value.trim()].length; left.textContent = n < 0 ? -n + ' letters too many' : n + ' letters left'; };
      form.addEventListener('input', count); form.addEventListener('submit', (e) => e.preventDefault()); act.append(...main());
    } else if (i.state === 'approved' || i.state === 'declined' || i.state === 'failed') act.append(button('Take it back', () => decide(i, 'undo', {}, 'Back on the bench.')));
    else if (i.state === 'sending') act.append(button('It is out', () => decide(i, 'went', {}, 'Noted as sent.')), button('It did not go out', () => decide(i, 'lost', {}, 'Noted. Take it back to send it again.')));
    return c;
  };
  const draw = () => {
    const of = (s) => items.filter((i) => (GROUP[i.state] || i.state) === s);
    for (const b of document.querySelectorAll('[data-tab]')) { const n = of(b.dataset.tab).length; b.setAttribute('aria-pressed', b.dataset.tab === tab); b.dataset.n = n || ''; }
    const list = of(tab); if (list.length) $('#list').replaceChildren(...list.map(card)); else { const p = document.createElement('p'); p.className = 'none'; p.textContent = EMPTY[tab]; $('#list').replaceChildren(p); }
  };
  let loadSeq = 0;
  const load = async (after) => { const seq = ++loadSeq; try { const d = await talk('/v1/workbench'); if (seq !== loadSeq || (!after && (busy || document.querySelector('form:not([hidden])')))) return; items = d.items; $('#log').replaceChildren(...d.log.map((l) => { const li = document.createElement('li'); li.textContent = when(l.at) + ': ' + l.what + ', ' + l.by; return li; })); draw(); const n = items.filter((i) => i.state === 'waiting').length; say(after || (n ? n + (n === 1 ? ' is' : ' are') + ' waiting for your yes. Nothing goes out without it.' : 'All done.')); } catch (e) { if (seq === loadSeq) say(e.message); } };
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; draw(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !busy && !document.querySelector('form:not([hidden])')) load(); });
  load();
})();`;

const WORKBENCH_CSS = `:root{color-scheme:light dark;--g:light-dark(#e9f0f9,#0c152c);--c:light-dark(#fbfcff,#1a2747);--i:light-dark(#14274d,#eaf1ff);--s:light-dark(#4a5f8c,#a9bbdf);--b:light-dark(#2a6fcb,#3d86e0);--up:inset 0 2px 2px light-dark(#fff,rgba(255,255,255,.16)),0 14px 30px -18px light-dark(rgba(30,55,110,.5),#000)}*{box-sizing:border-box;margin:0}[hidden]{display:none!important}body{font:17px/1.5 system-ui,sans-serif;color:var(--i);background:var(--g);max-width:760px;margin:0 auto;padding:max(28px,env(safe-area-inset-top)) 18px 60px}h1{font-size:30px;line-height:1.15}#say{color:var(--s);margin-top:6px;min-height:1.5em}nav{display:flex;flex-wrap:wrap;gap:8px;margin:22px 0}button{font:inherit;font-size:16px;min-height:44px;padding:0 18px;border:0;border-radius:22px;color:var(--i);background:light-dark(rgba(90,130,200,.15),rgba(180,205,255,.14));cursor:pointer;transition:scale .2s}button:active{scale:.97}button[aria-pressed=true]{background:var(--c);box-shadow:var(--up)}[data-n]:not([data-n=""])::after{content:" " attr(data-n);color:var(--s)}.yes{background:linear-gradient(#3d86e0,#1d5dba);color:#fff}article{background:var(--c);border-radius:26px;padding:22px;box-shadow:var(--up);margin-bottom:18px}h2{font-size:22px;line-height:1.25;margin-top:8px}.kind,.why,.more,.left{color:var(--s);font-size:15px}.sum{margin-top:6px}.why,.more{margin-top:10px}.more{overflow-wrap:anywhere}.text{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:14px;padding:16px 18px;border-radius:18px;background:var(--g);max-height:440px;overflow:auto}.do{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}label{display:block;margin-top:14px;font-size:15px;color:var(--s)}input,textarea{display:block;width:100%;margin-top:5px;padding:12px 14px;border:0;border-radius:16px;font:17px/1.5 system-ui,sans-serif;color:var(--i);background:var(--g)}textarea{resize:vertical}.none{padding:44px 0;text-align:center;color:var(--s)}details{margin-top:30px;color:var(--s)}summary{cursor:pointer;padding:10px 0}ul{padding-left:20px;font-size:15px}.busy button{opacity:.6;pointer-events:none}:focus-visible{outline:3px solid var(--b);outline-offset:2px}@media(max-width:480px){.do button{flex:1 1 100%}}@media(prefers-reduced-motion:reduce){button{transition:none}}`;

module.exports = { WORKBENCH_HTML, WORKBENCH_JS, WORKBENCH_CSS };
