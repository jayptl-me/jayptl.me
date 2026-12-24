// /projects Features + Archive (docs/redesign/projects-cards-plan-2026-09-30.md):
// markup shape, real assets, honest links, and the filter's layout duties.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const html = src('pages/projects/index.html');

const features = [...html.matchAll(/<article class="case-card feature-card[\s\S]*?<\/article>/g)].map((m) => m[0]);
const rows = [...html.matchAll(/<details class="role arch-row"[\s\S]*?<\/details>/g)].map((m) => m[0]);
const idOf = (s) => s.match(/id="(project-[^"]+)"/)[1];

test('projects: 9 feature cards and 22 archive rows, 31 unique projects', () => {
  assert.equal(features.length, 9);
  assert.equal(rows.length, 22);
  const ids = features.concat(rows).map(idOf);
  assert.equal(new Set(ids).size, 31);
  assert.doesNotMatch(html, /case-study-callout/, 'the deep-dives strip is gone');
});

test('projects: rail counts match the categories on the page', () => {
  const all = features.concat(rows).map((s) => s.match(/data-category="([^"]+)"/)[1]);
  for (const [value, count] of [...html.matchAll(/value="(\w+)"(?: checked)?><label[^>]*><span class="stretch-rail-label">[^<]+<\/span> <span class="stretch-rail-count">(\d+)<\/span>/g)].map((m) => [m[1], +m[2]])) {
    const n = value === 'all' ? all.length : all.filter((c) => c === value).length;
    assert.equal(n, count, `${value} count`);
  }
});

test('projects: every feature cover is a real framed screenshot with dimensions', () => {
  for (const card of features) {
    const shot = card.match(/<img class="feature-shot" src="([^"]+)" srcset="([^"]+)"[^>]*width="(\d+)" height="(\d+)"/);
    assert.ok(shot, `${idOf(card)} has a sized desktop shot`);
    assert.ok(fs.existsSync(path.join(root, shot[1])), `${shot[1]} exists`);
    for (const part of shot[2].split(',')) assert.ok(fs.existsSync(path.join(root, part.trim().split(' ')[0])), `${part} exists`);
    const phone = card.match(/<img class="feature-phone" src="([^"]+)" width="300" height="649"/);
    if (phone) assert.ok(fs.existsSync(path.join(root, phone[1])), `${phone[1]} exists`);
    assert.match(card, /<p class="feature-actions">[\s\S]*pill-btn/, `${idOf(card)} has its pills`);
  }
});

test('projects: every archive row opens to its drawing and full description', () => {
  for (const row of rows) {
    assert.match(row, /<summary class="role-head arch-head">/);
    assert.match(row, /<span class="arch-year">(\d{4}|Now)<\/span>/, `${idOf(row)} has a year`);
    assert.match(row, /<div class="arch-cover" aria-hidden="true">(<svg class="case-card-blueprint"|<img )/, `${idOf(row)} keeps its cover`);
    const pitch = row.match(/<p class="arch-pitch">([\s\S]*?)<\/p>/);
    assert.ok(pitch && pitch[1].trim().length > 20, `${idOf(row)} has its full description`);
    assert.doesNotMatch(row.match(/<summary[\s\S]*?<\/summary>/)[0], /<a /, 'no links inside a summary');
  }
});

test('projects: no link sends visitors to a private repo or a bare profile', () => {
  for (const repo of ['nds_services', 'within', 'ambica_web']) assert.doesNotMatch(html, new RegExp(`github\\.com/jayptl-me/${repo}"`));
  assert.doesNotMatch(html, /href="https:\/\/github\.com\/jayptl-me"/);
  assert.doesNotMatch(html, /aortarooms\.com/, 'the retired domain is not linked');
});

test('projects: claims match what is actually public', () => {
  // Only vini-pico is public on the model hub (checked 2026-10-07); Tini is not.
  for (const rel of ['pages/projects/index.html', 'pages/projects/vini-tini.html', 'markdown/pages/projects/index.md', 'markdown/pages/projects/vini-tini.md',
    'index.html', 'pages/about.html', 'pages/resume.html', 'pages/now.html', 'pages/ai.html', 'markdown/index.md', 'markdown/pages/about.md',
    'markdown/pages/resume.md', 'markdown/pages/now.md', 'markdown/pages/ai.md', 'llms.txt', 'assets/resumes/resume.json',
    'assets/resumes/html/ai.html', 'assets/resumes/html/fullstack.html', 'assets/resumes/html/mobile.html', 'assets/resumes/html/fde.html']) {
    const text = src(rel);
    assert.doesNotMatch(text, /jayptl-rq\/tini/, `${rel} links a model that is not public`);
    assert.doesNotMatch(text, /Tini[^.]{0,80}published/i, `${rel} claims Tini is published`);
    assert.doesNotMatch(text, /in progress|under way|not\s+public yet/i, `${rel} still calls v1 in progress or Tini not public yet`);
    if (rel.includes('vini-tini')) {
      assert.match(text, /retired on purpose/, `${rel} says both v1 models are retired on purpose`);
    }
  }
  const viniCard = features.find((card) => idOf(card) === 'project-vini-tini');
  assert.ok(viniCard, 'Vini & Tini feature card is present');
  assert.match(viniCard, /<span class="ship-pill" data-status="archived">Retired<\/span>/, 'Vini & Tini card pill matches retired v1 status');
  assert.doesNotMatch(viniCard, /data-status="building"/, 'Vini & Tini card pill is not Building');
  const viniHero = src('pages/projects/vini-tini.html').match(/<p class="ship-line case-ship">[\s\S]*?<\/p>/);
  assert.ok(viniHero, 'Vini & Tini case-study ship line is present');
  assert.match(viniHero[0], /<span class="ship-pill" data-status="archived">Retired<\/span>/, 'Vini & Tini hero pill matches retired v1 status');
  assert.doesNotMatch(viniHero[0], /data-status="building"/, 'Vini & Tini hero pill is not Building');
  assert.match(html, /href="https:\/\/huggingface\.co\/jayptl-rq"/, 'Vini and Tini links the profile');
  assert.match(html, /href="https:\/\/www\.thhiya\.com\/#home"/);
  assert.match(html, /href="https:\/\/schoolofhathayoga\.org\/"/);
  assert.match(html, /the frontend runs on Render, the backend on Oracle Cloud/, 'Ai-Vestor names both hosts');
  assert.doesNotMatch(html, /All Socials/, 'All Socials is retired');
});

test('projects: the page loads the ledger, filter and peek scripts', () => {
  for (const js of ['role-ledger', 'projects-filter', 'archive-peek']) {
    assert.match(html, new RegExp(`<script defer src="/js/components/${js}\\.js"></script>`));
  }
  assert.match(html, /data-component="role-ledger archive-peek"/);
  assert.match(src('js/components/command-deck.js'), /details\.arch-row\[id\]/, 'the Command Deck indexes archive rows');
});

/* ---- Filter layout (happy-dom) -------------------------------------------- */

const GLOBALS = ['window', 'document', 'requestAnimationFrame', 'setTimeout', 'clearTimeout'];

function page() {
  const window = new Window({ url: 'https://jayptl.me/projects', innerWidth: 1280, innerHeight: 800 });
  window.matchMedia = (q) => ({ matches: /reduce/.test(q), addEventListener() {}, removeEventListener() {} });
  window.requestAnimationFrame = (cb) => { cb(0); return 1; };
  const main = html.match(/<main[\s\S]*<\/main>/)[0];
  window.document.body.innerHTML = main;
  const run = (rel) => {
    const fn = new Function(...GLOBALS, src(rel));
    fn(...GLOBALS.map((n) => {
      const v = window[n];
      return typeof v === 'function' && !/^[A-Z]/.test(n) ? v.bind(window) : v;
    }));
  };
  run('js/components/mount.js');
  run('js/components/projects-filter.js');
  run('js/components/archive-peek.js');
  window.Mount.scan(window.document);
  return window;
}

function pick(window, value) {
  const radio = window.document.querySelector(`input[value="${value}"]`);
  radio.checked = true;
  radio.dispatchEvent(new window.Event('change', { bubbles: true }));
}

const visible = (doc, sel) => [...doc.querySelectorAll(sel)].filter((el) => !el.hidden);

test('filter: an odd set of feature cards makes the last one span the row', () => {
  const window = page();
  const doc = window.document;
  // On load: 9 cards, the ninth spans the row.
  let cards = visible(doc, '.feature-card');
  assert.equal(cards.length, 9);
  assert.ok(cards[8].hasAttribute('data-wide'));
  assert.equal(doc.querySelectorAll('.feature-card[data-wide]').length, 1);
  pick(window, 'client');
  assert.equal(visible(doc, '.feature-card').length, 6);
  assert.equal(doc.querySelectorAll('.feature-card[data-wide]').length, 0);
  pick(window, 'aiml');
  cards = visible(doc, '.feature-card');
  assert.equal(cards.length, 1);
  assert.ok(cards[0].hasAttribute('data-wide'), 'a lone card spans the row');
  pick(window, 'personal');
  assert.equal(visible(doc, '.feature-card').length, 2);
  assert.equal(doc.querySelectorAll('.feature-card[data-wide]').length, 0);
});

test('filter: a section with nothing to show hides, counts follow the filter', () => {
  const window = page();
  const doc = window.document;
  pick(window, 'opensource');
  const [live, archive] = doc.querySelectorAll('.work-section');
  assert.equal(live.hidden, true, 'no open-source feature cards');
  assert.equal(archive.hidden, false);
  assert.match(archive.querySelector('.work-count').textContent, /^7 projects/);
  assert.match(doc.getElementById('filterReadout').textContent, /Showing 7 of 31/);
  pick(window, 'all');
  assert.equal(live.hidden, false);
  assert.equal(live.querySelector('.work-count').textContent, '9 projects');
});

test('projects: #projectsEmpty has polite live region, declarative copy, and reset button', () => {
  const emptyMatch = html.match(/<div\b[^>]*id="projectsEmpty"[^>]*>[\s\S]*?<\/div>/);
  assert.ok(emptyMatch, '#projectsEmpty must be a div container');
  const emptyHtml = emptyMatch[0];
  assert.match(emptyHtml, /\bclass="projects-empty"/);
  assert.match(emptyHtml, /\baria-live="polite"/);
  assert.match(emptyHtml, /\bhidden\b/);
  assert.match(emptyHtml, /No projects match this filter\./);
  assert.doesNotMatch(emptyHtml, /No suits match/i);
  assert.match(emptyHtml, /<button\b[^>]*class="pill-btn pill-btn--outline"[^>]*type="button"[^>]*data-projects-reset[^>]*>Show all projects<\/button>/);
});

test('filter: empty state reset checks #pf-all, bubbles change, restores focus, and cleans up on stop', () => {
  const window = page();
  const doc = window.document;
  const host = doc.querySelector('.project-filter');
  const rail = host.querySelector('.stretch-rail');
  const empty = doc.getElementById('projectsEmpty');
  const resetBtn = empty.querySelector('[data-projects-reset]');
  const allRadio = doc.getElementById('pf-all');
  const aimlRadio = doc.getElementById('pf-aiml');

  // Trigger an empty filter state.
  aimlRadio.value = '__none__';
  aimlRadio.checked = true;
  aimlRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(empty.hidden, false);
  assert.equal(doc.getElementById('filterReadout').textContent, 'Showing 0 of 31');

  // Observe bubbling change event on .stretch-rail (where stretch-rail.js listens).
  let bubbledTarget = null;
  rail.addEventListener('change', (e) => { bubbledTarget = e.target; });

  resetBtn.click();
  assert.equal(allRadio.checked, true);
  assert.equal(bubbledTarget, allRadio, 'change event must bubble through .stretch-rail');
  assert.equal(empty.hidden, true);
  assert.equal(doc.getElementById('filterReadout').textContent, 'Showing 31 of 31');
  assert.equal(doc.activeElement, allRadio, 'desktop reset focuses #pf-all');

  // When a hidden mobile chip exists (desktop with StretchRail mounted), focus stays on #pf-all.
  const chip = doc.createElement('div');
  chip.className = 'rail-chip';
  chip.style.display = 'none';
  const chipBtn = doc.createElement('button');
  chipBtn.type = 'button';
  chipBtn.className = 'pill-btn pill-btn--outline rail-chip-btn';
  chip.appendChild(chipBtn);
  host.insertBefore(chip, rail);

  aimlRadio.checked = true;
  aimlRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(empty.hidden, false);
  resetBtn.click();
  assert.equal(doc.activeElement, allRadio, 'hidden mobile chip falls back to #pf-all');

  // When the mobile chip is visible (<600px), focus moves to .rail-chip-btn.
  chip.style.display = 'block';
  aimlRadio.checked = true;
  aimlRadio.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(empty.hidden, false);
  resetBtn.click();
  assert.equal(doc.activeElement, chipBtn, 'mobile reset focuses visible .rail-chip-btn');

  // Unmounting (when host disconnects and Mount sweeps) removes the reset listener.
  host.remove();
  window.Mount.scan(doc);
  aimlRadio.checked = true;
  resetBtn.click();
  assert.equal(allRadio.checked, false, 'stop() removes reset click listener');
});

test('archive: a link to a row opens it', () => {
  const window = new Window({ url: 'https://jayptl.me/projects#project-niti-health' });
  window.matchMedia = () => ({ matches: false });
  window.document.body.innerHTML = html.match(/<main[\s\S]*<\/main>/)[0];
  window.HTMLElement.prototype.scrollIntoView = function () {};
  const fn = new Function(...GLOBALS, src('js/components/mount.js') + '\n' + src('js/components/archive-peek.js'));
  fn(...GLOBALS.map((n) => (typeof window[n] === 'function' ? window[n].bind(window) : window[n])));
  window.Mount.scan(window.document);
  assert.equal(window.document.getElementById('project-niti-health').open, true);
});
