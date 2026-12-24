'use strict';

/**
 * The API's own tiny admin page (GET /admin): set or clear the manual
 * "now playing" entry. The admin secret is typed into the page and kept
 * only in this browser tab's sessionStorage; the page never ships it to
 * the public site. Served with a strict CSP and no inline script.
 */

const ADMIN_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>jayptl api admin</title>
<link rel="stylesheet" href="/admin.css" />
</head>
<body>
<main>
  <h1>Now playing</h1>
  <p class="lede">Shown on the About page's Gamer card. Steam is read automatically; whatever is newer, Steam or this entry, wins.</p>
  <section aria-labelledby="current-heading">
    <h2 id="current-heading">Current</h2>
    <div id="current" class="current-card" data-state="loading" aria-busy="true" aria-live="polite">
      <div class="skeleton" aria-hidden="true">
        <span class="skeleton-line skeleton-line-title"></span>
        <span class="skeleton-line skeleton-line-meta"></span>
      </div>
      <span class="sr-only">Loading current activity.</span>
    </div>
  </section>
  <form id="playForm" aria-busy="false">
    <h2>Set a manual entry</h2>
    <label>Admin secret <input id="secret" type="password" autocomplete="off" required /></label>
    <label>Game <input id="game" type="text" maxlength="80" required /></label>
    <label>Platform <input id="platform" type="text" maxlength="40" placeholder="Epic, PlayStation, Switch..." /></label>
    <label class="row"><input id="now" type="checkbox" checked /> Playing right now</label>
    <label>Or last played at <input id="at" type="datetime-local" /></label>
    <div class="actions">
      <button type="submit" id="save">Save</button>
      <button type="button" id="clear">Clear manual entry</button>
    </div>
    <p id="msg" class="form-msg" role="status" aria-live="polite"></p>
  </form>
</main>
<script src="/admin.js"></script>
</body>
</html>
`;

const ADMIN_JS = `(function () {
  'use strict';
  var KEY = 'jayptl-admin-secret';
  var $ = function (id) { return document.getElementById(id); };
  var busy = false;
  var loadSeq = 0;
  try { $('secret').value = sessionStorage.getItem(KEY) || ''; } catch (e) {}

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function say(text, tone) {
    var msg = $('msg');
    msg.textContent = text;
    if (tone) msg.setAttribute('data-tone', tone);
    else msg.removeAttribute('data-tone');
  }

  function setBusy(flag, statusText) {
    busy = flag;
    ['save', 'clear'].forEach(function (id) {
      var btn = $(id);
      if (btn) {
        btn.disabled = flag;
        btn.setAttribute('aria-busy', String(flag));
      }
    });
    var form = $('playForm');
    if (form) form.setAttribute('aria-busy', String(flag));
    var retry = $('current-retry');
    if (retry) retry.disabled = flag;
    if (statusText) say(statusText, 'busy');
  }

  function record(d) {
    return d !== null && typeof d === 'object' && !Array.isArray(d);
  }

  function iso(value) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return false;
    return new Date(value).toISOString() === value;
  }

  async function readJson(r) {
    var type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') throw new Error('Unexpected response type');
    return JSON.parse(await r.text());
  }

  function currentEntry(d) {
    return record(d) && typeof d.game === 'string' && d.game.trim() !== ''
      && typeof d.platform === 'string' && typeof d.now === 'boolean'
      && iso(d.at) && (d.source === 'manual' || d.source === 'steam');
  }

  function receiptMatches(method, body, d) {
    if (!record(d)) return false;
    if (method === 'DELETE') return Object.keys(d).length === 1 && d.ok === true;
    return Object.keys(d).sort().join(',') === 'at,game,now,platform'
      && d.game === body.game && d.platform === body.platform && d.now === body.now
      && iso(d.at) && (!body.at || d.at === body.at);
  }

  function renderLoading() {
    var cur = $('current');
    cur.setAttribute('aria-busy', 'true');
    cur.setAttribute('data-state', 'loading');
    clearNode(cur);
    var sk = el('div', 'skeleton');
    sk.setAttribute('aria-hidden', 'true');
    sk.appendChild(el('span', 'skeleton-line skeleton-line-title'));
    sk.appendChild(el('span', 'skeleton-line skeleton-line-meta'));
    cur.appendChild(sk);
    cur.appendChild(el('span', 'sr-only', 'Loading current activity.'));
  }

  function renderCurrent(d) {
    var cur = $('current');
    cur.setAttribute('aria-busy', 'false');
    cur.setAttribute('data-state', 'ready');
    clearNode(cur);
    cur.appendChild(el('p', 'current-title', d.game));
    var meta = el('p', 'current-meta');
    if (d.now) {
      meta.appendChild(el('span', '', 'Playing now'));
    } else if (d.at) {
      meta.appendChild(el('span', 'mono', new Date(d.at).toLocaleString()));
    }
    if (d.platform) {
      if (meta.childNodes.length) meta.appendChild(document.createTextNode(' \u00b7 '));
      meta.appendChild(el('span', '', d.platform));
    }
    if (meta.childNodes.length) meta.appendChild(document.createTextNode(' \u00b7 '));
    meta.appendChild(el('span', '', 'from ' + d.source));
    cur.appendChild(meta);
  }

  function renderEmpty() {
    var cur = $('current');
    cur.setAttribute('aria-busy', 'false');
    cur.setAttribute('data-state', 'empty');
    clearNode(cur);
    cur.appendChild(el('p', 'current-title', 'No active entry'));
    cur.appendChild(el('p', 'current-copy', 'Neither Steam nor a manual entry is active right now. Use the form below to set one.'));
  }

  function renderError(seq, message) {
    if (seq !== loadSeq) return;
    var cur = $('current');
    cur.setAttribute('aria-busy', 'false');
    cur.setAttribute('data-state', 'error');
    clearNode(cur);
    var wrap = el('div', 'current-error');
    var copy = el('div', 'current-error-body');
    copy.appendChild(el('p', 'current-title', 'Could not load current entry'));
    copy.appendChild(el('p', 'current-copy', message));
    wrap.appendChild(copy);
    var retry = el('button', 'retry-btn', 'Retry');
    retry.type = 'button';
    retry.id = 'current-retry';
    retry.disabled = busy;
    retry.addEventListener('click', function () {
      if (!busy && seq === loadSeq && retry.isConnected) load();
    });
    wrap.appendChild(retry);
    cur.appendChild(wrap);
  }

  function formatLoadError(status) {
    if (!status) return 'Could not reach the server. Check your connection and retry.';
    if (status === 429) return 'Too many requests (429). Wait a moment and retry.';
    if (status === 503) return 'Service unavailable (503). Check server environment configuration and retry.';
    return 'Request failed (HTTP ' + status + '). Wait a moment and retry.';
  }

  async function load() {
    var seq = ++loadSeq;
    renderLoading();
    try {
      var r = await fetch('/v1/playing', { cache: 'no-store', redirect: 'error' });
      if (seq !== loadSeq) return;
      if (!r.ok) {
        renderError(seq, formatLoadError(r.status));
        return;
      }
      if (r.status !== 200) throw new Error('Unexpected status');
      var d = await readJson(r);
      if (seq !== loadSeq) return;
      if (record(d) && Object.keys(d).length === 0) {
        renderEmpty();
      } else if (currentEntry(d)) {
        renderCurrent(d);
      } else {
        renderError(seq, 'Could not load current entry. Unexpected server response.');
      }
    } catch (e) {
      renderError(seq, formatLoadError(0));
    }
  }

  function uncertain(method) {
    return (method === 'POST' ? 'Save' : 'Clear')
      + ' was not confirmed. It may have been applied. Check Current before trying again.';
  }

  function rejected(status, method) {
    if (status === 401) return 'Unauthorized (401). Check the Admin secret field and try again.';
    if (status === 400) return 'The server rejected the form (400). Check the form fields and try again.';
    if (status === 429) return 'Too many requests (429). Wait a moment and retry.';
    if (status === 503) return 'Service unavailable (503). Check server environment configuration. ' + uncertain(method);
    return 'Request failed (HTTP ' + status + '). ' + uncertain(method);
  }

  async function mutate(method, body) {
    if (busy) return;
    var secret = $('secret').value;
    if (!secret) { say('Enter the Admin secret.', 'error'); return; }
    setBusy(true, method === 'POST' ? 'Saving manual entry...' : 'Clearing manual entry...');
    try {
      try { sessionStorage.setItem(KEY, secret); } catch (e) {}
      var r = await fetch('/v1/admin/playing', {
        method: method,
        // A 307/308 must not automatically replay a mutation.
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secret },
        body: body ? JSON.stringify(body) : undefined
      });
      if (!r.ok) {
        say(rejected(r.status, method), 'error');
        if (r.status >= 500) load();
        return;
      }
      if (r.status !== 200 || !receiptMatches(method, body, await readJson(r))) {
        say(uncertain(method), 'error');
        load();
        return;
      }
      say(method === 'POST' ? 'Saved.' : 'Cleared.', 'success');
      load();
    } catch (e) {
      // A lost or malformed receipt does not prove the server did not write.
      // Refresh the read-only current view; never replay the mutation.
      say(uncertain(method), 'error');
      load();
    } finally {
      setBusy(false);
    }
  }

  $('playForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    var game = $('game').value.trim().slice(0, 80);
    if (!game) { say('Enter a game.', 'error'); return; }
    var now = $('now').checked;
    var at;
    if (!now && $('at').value) {
      var date = new Date($('at').value);
      if (!Number.isFinite(date.getTime())) { say('Check the last played date.', 'error'); return; }
      at = date.toISOString();
    }
    mutate('POST', { game: game, platform: $('platform').value.trim().slice(0, 40), now: now, at: at });
  });

  $('clear').addEventListener('click', function () { mutate('DELETE'); });
  load();
})();
`;

const ADMIN_CSS = `:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --surface: #f8f9fa;
  --surface-subtle: #f1f3f5;
  --text: #212529;
  --text-muted: #495057;
  --border: #dee2e6;
  --border-strong: #ced4da;
  --accent: #1565c0;
  --accent-hover: #0d47a1;
  --accent-text: #ffffff;
  --accent-soft: #e3f2fd;
  --error: #be123c;
  --error-bg: #fff1f2;
  --error-border: #fda4af;
  --success: #0f766e;
  --success-bg: #f0fdfa;
  --success-border: #99f6e4;
  --skeleton: #e9ecef;
  --skeleton-shine: #f8f9fa;
  --focus: #1565c0;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #000000;
    --surface: #212529;
    --surface-subtle: #343a40;
    --text: #f1f3f5;
    --text-muted: #ced4da;
    --border: #495057;
    --border-strong: #868e96;
    --accent: #26c9d8;
    --accent-hover: #4dd6e2;
    --accent-text: #003c42;
    --accent-soft: rgba(38, 201, 216, 0.13);
    --error: #fda4af;
    --error-bg: rgba(244, 63, 94, 0.14);
    --error-border: rgba(253, 164, 175, 0.35);
    --success: #5eead4;
    --success-bg: rgba(20, 184, 166, 0.14);
    --success-border: rgba(94, 234, 212, 0.35);
    --skeleton: #343a40;
    --skeleton-shine: #495057;
    --focus: #26c9d8;
  }
}
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; font: 16px/1.5 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: var(--bg); color: var(--text); }
main { max-width: 560px; margin: 40px auto; padding: 0 24px; }
h1 { margin: 0 0 8px; font-size: 1.75rem; line-height: 1.25; }
h2 { font-size: 1rem; margin: 32px 0 16px; line-height: 1.375; }
.lede { margin: 0 0 24px; color: var(--text-muted); }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-variant-numeric: tabular-nums; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.current-card { padding: 16px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); min-height: 72px; }
.current-card[data-state="error"] { border-color: var(--error-border); background: var(--error-bg); }
.current-title { margin: 0 0 8px; font-weight: 600; color: var(--text); }
.current-card[data-state="error"] .current-title { color: var(--error); }
.current-meta, .current-copy { margin: 0; color: var(--text-muted); }
.current-error { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.current-error-body { min-width: 0; }
.skeleton { display: grid; gap: 8px; }
.skeleton-line { display: block; height: 16px; border-radius: 4px; background: linear-gradient(90deg, var(--skeleton) 25%, var(--skeleton-shine) 50%, var(--skeleton) 75%); background-size: 200% 100%; animation: shimmer 1.4s ease-in-out infinite; }
.skeleton-line-title { width: 55%; height: 20px; }
.skeleton-line-meta { width: 80%; }
@keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
form { display: grid; gap: 16px; }
label { display: grid; gap: 8px; font-weight: 500; }
label.row { display: flex; gap: 8px; align-items: center; min-height: 44px; font-weight: 400; }
input[type=text], input[type=password], input[type=datetime-local] { width: 100%; min-height: 44px; padding: 8px 16px; border: 1px solid var(--border-strong); border-radius: 8px; font: inherit; background: var(--bg); color: var(--text); }
input[type=checkbox] { width: 18px; height: 18px; accent-color: var(--accent); }
.actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
button { min-height: 44px; padding: 8px 16px; border-radius: 999px; border: 1px solid var(--accent); background: var(--accent); color: var(--accent-text); font: inherit; font-weight: 600; cursor: pointer; transition: transform 150ms ease, background-color 150ms ease, border-color 150ms ease; }
button:not(:disabled):hover { background: var(--accent-hover); border-color: var(--accent-hover); transform: translateY(-1px); }
button[type=button] { background: transparent; color: var(--accent); }
button[type=button]:not(:disabled):hover { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }
button[type=button].retry-btn { flex-shrink: 0; border-color: var(--error); color: var(--error); }
button[type=button].retry-btn:not(:disabled):hover { background: var(--bg); border-color: var(--error); color: var(--error); }
button:disabled { opacity: 0.6; cursor: not-allowed; }
.form-msg { margin: 0; min-height: 24px; color: var(--text-muted); }
.form-msg[data-tone="error"] { padding: 8px 16px; border: 1px solid var(--error-border); border-radius: 8px; background: var(--error-bg); color: var(--error); }
.form-msg[data-tone="success"] { padding: 8px 16px; border: 1px solid var(--success-border); border-radius: 8px; background: var(--success-bg); color: var(--success); }
.form-msg[data-tone="busy"] { color: var(--text-muted); }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
@media (max-width: 600px) {
  main { margin: 24px auto; padding: 0 16px; }
  .current-error { flex-direction: column; }
  .actions { flex-direction: column; }
  .actions button, .retry-btn { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .skeleton-line { animation: none; background: var(--skeleton); }
  button { transition: none; }
  button:not(:disabled):hover { transform: none; }
}
`;

module.exports = { ADMIN_HTML, ADMIN_JS, ADMIN_CSS };
