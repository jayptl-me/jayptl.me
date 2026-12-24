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
  <section>
    <h2>Current</h2>
    <p id="current" data-state="loading" aria-busy="true" aria-live="polite">Loading...</p>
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
    <p id="msg" role="status" aria-live="polite"></p>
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

  function say(text) { $('msg').textContent = text; }

  function setBusy(flag) {
    busy = flag;
    ['save', 'clear'].forEach(function (id) {
      $(id).disabled = flag;
      $(id).setAttribute('aria-busy', String(flag));
    });
    $('playForm').setAttribute('aria-busy', String(flag));
    var retry = $('current-retry');
    if (retry) retry.disabled = flag;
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

  function showCurrent(state, text) {
    var cur = $('current');
    cur.setAttribute('data-state', state);
    cur.setAttribute('aria-busy', String(state === 'loading'));
    cur.textContent = text;
  }

  function loadError(seq, message) {
    if (seq !== loadSeq) return;
    showCurrent('error', message + ' ');
    var retry = document.createElement('button');
    retry.type = 'button';
    retry.id = 'current-retry';
    retry.textContent = 'Retry';
    retry.disabled = busy;
    retry.addEventListener('click', function () {
      if (!busy && seq === loadSeq && retry.isConnected) load();
    });
    $('current').appendChild(retry);
  }

  async function load() {
    var seq = ++loadSeq;
    showCurrent('loading', 'Loading...');
    try {
      var r = await fetch('/v1/playing', { cache: 'no-store', redirect: 'error' });
      if (seq !== loadSeq) return;
      if (!r.ok) {
        loadError(seq, 'Could not load current entry (HTTP ' + r.status + ').');
        return;
      }
      if (r.status !== 200) throw new Error('Unexpected status');
      var d = await readJson(r);
      if (seq !== loadSeq) return;
      if (record(d) && Object.keys(d).length === 0) {
        showCurrent('empty', 'Nothing to show.');
      } else if (currentEntry(d)) {
        showCurrent('ready', d.game + (d.now ? ' (now)' : ', ' + new Date(d.at).toLocaleString())
          + ' \u00b7 from ' + d.source);
      } else {
        loadError(seq, 'Could not load current entry. Unexpected server response.');
      }
    } catch (e) {
      loadError(seq, 'Could not load current entry. Check the connection or server response.');
    }
  }

  function uncertain(method) {
    return (method === 'POST' ? 'Save' : 'Clear')
      + ' was not confirmed. It may have been applied. Check Current before trying again.';
  }

  function rejected(status, method) {
    if (status === 401) return 'Unauthorized (401). Check the Admin secret.';
    if (status === 400) return 'The server rejected the form (400). Check the fields.';
    if (status === 429) return 'Too many requests (429). Wait before trying again.';
    return 'Request failed (HTTP ' + status + '). ' + uncertain(method);
  }

  async function mutate(method, body) {
    if (busy) return;
    var secret = $('secret').value;
    if (!secret) { say('Enter the Admin secret.'); return; }
    setBusy(true);
    say(method === 'POST' ? 'Saving...' : 'Clearing...');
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
        say(rejected(r.status, method));
        if (r.status >= 500) load();
        return;
      }
      if (r.status !== 200 || !receiptMatches(method, body, await readJson(r))) {
        say(uncertain(method));
        load();
        return;
      }
      say(method === 'POST' ? 'Saved.' : 'Cleared.');
      load();
    } catch (e) {
      // A lost or malformed receipt does not prove the server did not write.
      // Refresh the read-only current view; never replay the mutation.
      say(uncertain(method));
      load();
    } finally {
      setBusy(false);
    }
  }

  $('playForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    var game = $('game').value.trim().slice(0, 80);
    if (!game) { say('Enter a game.'); return; }
    var now = $('now').checked;
    var at;
    if (!now && $('at').value) {
      var date = new Date($('at').value);
      if (!Number.isFinite(date.getTime())) { say('Check the last played date.'); return; }
      at = date.toISOString();
    }
    mutate('POST', { game: game, platform: $('platform').value.trim().slice(0, 40), now: now, at: at });
  });

  $('clear').addEventListener('click', function () { mutate('DELETE'); });
  load();
})();
`;

const ADMIN_CSS = `:root { color-scheme: light dark; --a: #2196f3; }
@media (prefers-color-scheme: dark) { :root { --a: #00b8cc; } }
body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: Canvas; color: CanvasText; }
main { max-width: 520px; margin: 40px auto; padding: 0 16px; }
h1 { margin: 0 0 8px; }
h2 { font-size: 1rem; margin: 24px 0 8px; }
.lede { opacity: 0.75; }
form { display: grid; gap: 12px; }
label { display: grid; gap: 4px; }
label.row { display: flex; gap: 8px; align-items: center; }
input[type=text], input[type=password], input[type=datetime-local] { padding: 8px 10px; border: 1px solid color-mix(in srgb, CanvasText 25%, transparent); border-radius: 8px; font: inherit; background: Canvas; color: CanvasText; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; }
button { padding: 8px 14px; border-radius: 999px; border: 1px solid var(--a); background: var(--a); color: #fff; font: inherit; cursor: pointer; }
button[type=button] { background: transparent; color: var(--a); }
:focus-visible { outline: 2px solid var(--a); outline-offset: 2px; }
`;

module.exports = { ADMIN_HTML, ADMIN_JS, ADMIN_CSS };
