// The audio HUD panel shows what the engine will actually do. Weather
// ambience plays in both themes (needles in light, the pond in dark; see
// sound-manager.js, syncAmbience), so the row reports the pref alone and the
// master switch is its only lock. Every row must flip its own preference and
// no other (owner's report, 5 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const component = fs.readFileSync(path.join(root, 'js/components/audio-toggle.js'), 'utf8');
const dialogFocusSource = fs.readFileSync(path.join(root, 'js/components/dialog-focus.js'), 'utf8');

const DEFAULT_PREFS = { master: true, ambience: false, bed: false, motifs: false, level: 'low' };

function setup({ theme = 'light', prefs = {}, source = component, withSoundManager = true, withDialogFocus = false } = {}) {
  const window = new Window({ url: 'https://jayptl.me/' });
  const document = window.document;
  // The shipped script takes its immediate init path, as it does when deferred.
  Object.defineProperty(document, 'readyState', { get: () => 'complete', configurable: true });
  document.documentElement.setAttribute('data-theme', theme);
  // The minimal shell the mount expects: the island nav and its controls.
  document.body.innerHTML = ''
    + '<nav id="glassNav"><div class="nav-controls">'
    + '<button type="button" class="theme-toggle">Theme</button>'
    + '</div></nav>'
    + '<button type="button" id="outsideTarget">Outside</button>';

  if (withDialogFocus) {
    new Function('window', 'document', dialogFocusSource)(window, document);
  }

  const state = Object.assign({}, DEFAULT_PREFS, prefs);
  const calls = [];
  if (withSoundManager) {
    window.SoundManager = {
      getPrefs: () => Object.assign({}, state),
      setMasterEnabled(on) { calls.push(['master', on]); state.master = on; return on; },
      setBedEnabled(on) { calls.push(['bed', on]); state.bed = on; return on; },
      setAmbienceEnabled(on) { calls.push(['ambience', on]); state.ambience = on; return on; },
      setMotifsEnabled(on) { calls.push(['motifs', on]); state.motifs = on; return on; },
      setVolumeLevel(level) { calls.push(['level', level]); state.level = level; return level; }
    };
  }

  new Function('window', 'document', 'CustomEvent', 'setInterval', 'clearInterval', source)(
    window, document, window.CustomEvent, setInterval, clearInterval);

  const byId = (id) => document.getElementById(id);
  // Modal tests can leave a portal open. Release its observer/inert owner
  // before disposing the synthetic document, just as a real panel close does.
  const cleanup = () => {
    const openPanel = byId('audioPanel');
    if (openPanel && window.DialogFocus) window.DialogFocus.deactivate(false, openPanel);
    window.close();
  };
  return {
    cleanup,
    window,
    document,
    state,
    calls,
    btn: byId('audioToggle'),
    panel: byId('audioPanel'),
    master: byId('audioMasterSwitch'),
    ambience: byId('audioAmbienceSwitch'),
    bed: byId('audioBedSwitch'),
    motif: byId('audioMotifSwitch'),
    low: byId('audioLevelLow'),
    med: byId('audioLevelMed')
  };
}

test('audio panel: the detail rows wait for the master switch', (t) => {
  const env = setup({ prefs: { master: false } });
  t.after(() => env.window.close());
  assert.equal(env.bed.getAttribute('aria-disabled'), 'true', 'bed with sound off');
  assert.equal(env.ambience.getAttribute('aria-disabled'), 'true', 'ambience with sound off');
  assert.equal(env.motif.getAttribute('aria-disabled'), 'true', 'motifs with sound off');
});

test('audio panel: a locked row announces itself and points at one shared reason', (t) => {
  // aria-disabled keeps the row in the tab order and speaks "unavailable";
  // the reason sits in one node, because a hint repeated per row nags on
  // every focus (research 20261205-announced-locked-rows.md, §2-§3).
  const env = setup({ prefs: { master: false } });
  t.after(() => env.window.close());
  const rows = [['ambience', env.ambience], ['bed', env.bed], ['motif', env.motif]];
  for (const [name, row] of rows) {
    assert.equal(row.getAttribute('aria-disabled'), 'true', `${name} does not announce it is unavailable`);
    assert.equal(row.getAttribute('aria-describedby'), 'audioLockedWhy',
      `${name} does not point at the shared reason`);
  }
  const why = env.document.getElementById('audioLockedWhy');
  assert.ok(why, 'the panel carries no node for why the rows are locked');
  assert.match(why.textContent, /Master/, 'the reason does not name the switch that unlocks it');
  assert.equal(env.panel.querySelectorAll('#audioLockedWhy').length, 1,
    'the reason is repeated, one node per row');
  assert.equal(env.master.hasAttribute('aria-disabled'), false, 'the way out is locked too');
});

test('audio panel: an unlocked row carries no description', (t) => {
  const env = setup({ prefs: { master: true, ambience: false } });
  t.after(() => env.window.close());
  for (const [name, row] of [['ambience', env.ambience], ['bed', env.bed], ['motif', env.motif]]) {
    assert.equal(row.hasAttribute('aria-describedby'), false,
      `${name} still explains a lock that is not there`);
    assert.equal(row.hasAttribute('aria-disabled'), false, `${name} says unavailable while it works`);
  }
});

test('audio panel: a locked row refuses the click and the volume still works', (t) => {
  const env = setup({ prefs: { master: false } });
  t.after(() => env.window.close());
  env.panel.hidden = false;
  // aria-disabled stops nothing by itself: the handler must refuse, or the
  // row stays operable while it says it is not.
  env.bed.click();
  env.ambience.click();
  env.motif.click();
  assert.deepEqual(env.calls, [], 'a locked row changed its preference');
  // The volume is deliberately usable with sound off, so a level can be set
  // before the first sound; the guard must key on the clicked row, not master.
  env.document.getElementById('audioLevelMed').click();
  assert.deepEqual(env.calls, [['level', 'med']], 'a locked panel froze the volume');
});

test('audio panel: each row flips only its own preference', (t) => {
  const env = setup();
  t.after(() => env.window.close());
  // Open the panel so the click path matches a visit.
  env.panel.hidden = false;

  env.bed.click();
  assert.deepEqual(env.calls, [['bed', true]], 'the bed switch touched another setter');
  assert.equal(env.state.bed, true);

  env.ambience.click();
  assert.deepEqual(env.calls, [['bed', true], ['ambience', true]], 'the ambience switch touched another setter');
  assert.equal(env.state.ambience, true);

  env.motif.click();
  assert.deepEqual(env.calls, [['bed', true], ['ambience', true], ['motifs', true]], 'the motif switch touched another setter');
  assert.equal(env.state.motifs, true);

  // A second click flips the same pref back, still touching nothing else.
  env.bed.click();
  assert.deepEqual(env.calls[3], ['bed', false]);
  assert.equal(env.calls.length, 4);
});

test('audio panel: weather ambience reads On in the dark theme too', (t) => {
  const env = setup({ theme: 'dark', prefs: { master: true, ambience: true } });
  t.after(() => env.window.close());
  assert.equal(env.ambience.getAttribute('aria-checked'), 'true', 'the dark row claims Off while the engine plays');
  assert.equal(env.ambience.textContent, 'On', 'the dark row says Off');
  assert.ok(env.ambience.classList.contains('is-on'), 'the dark row lost the lit style');
  assert.equal(env.ambience.hasAttribute('aria-disabled'), false, 'the dark row is locked even though the engine plays it');
});

test('audio panel: weather ambience shows On in the light theme', (t) => {
  const env = setup({ theme: 'light', prefs: { master: true, ambience: true } });
  t.after(() => env.window.close());
  assert.equal(env.ambience.getAttribute('aria-checked'), 'true');
  assert.equal(env.ambience.textContent, 'On');
  assert.ok(env.ambience.classList.contains('is-on'));
  assert.equal(env.ambience.hasAttribute('aria-disabled'), false);
});

test('audio panel: a theme flip leaves the ambience row enabled under focus', (t) => {
  const env = setup({ theme: 'light', prefs: { master: true, ambience: true } });
  t.after(() => env.window.close());
  // Open the panel the way a visit does, then walk to the ambience row.
  env.btn.click();
  assert.equal(env.panel.hidden, false, 'the panel did not open');
  try { env.ambience.focus({ preventScroll: true }); } catch { /* noop */ }
  assert.equal(env.document.activeElement, env.ambience, 'the ambience row did not take focus');

  // The theme flip used to disable the row under the visitor's focus.
  env.document.documentElement.setAttribute('data-theme', 'dark');
  env.window.dispatchEvent(new env.window.CustomEvent('themechange'));

  assert.equal(env.ambience.hasAttribute('aria-disabled'), false, 'the dark theme disabled the row');
  assert.equal(env.ambience.getAttribute('aria-checked'), 'true', 'the row went Off on the flip');
  assert.equal(env.document.activeElement, env.ambience, 'the theme flip dropped the keyboard off the row');
});

test('audio panel: with the master off, the keyboard lands on the one switch still usable', (t) => {
  const env = setup({ theme: 'light', prefs: { master: true, ambience: false } });
  t.after(() => env.window.close());
  env.btn.click();
  assert.equal(env.panel.hidden, false, 'the panel did not open');
  try { env.bed.focus({ preventScroll: true }); } catch { /* noop */ }
  assert.equal(env.document.activeElement, env.bed, 'the bed row did not take focus');

  // The master switch can be turned off from another surface (the nav's sound
  // button); every detail row then disables under the visitor's focus, and the
  // master switch itself is the control that can undo it.
  env.window.SoundManager.setMasterEnabled(false);
  env.window.dispatchEvent(new env.window.CustomEvent('soundchange'));

  assert.equal(env.bed.getAttribute('aria-disabled'), 'true', 'the bed row stayed enabled');
  assert.equal(env.document.activeElement, env.bed, 'the keyboard was moved off the row it was on');
});

test('audio panel: themechange re-syncs the ambience row without a remount', (t) => {
  const env = setup({ theme: 'light', prefs: { master: true, ambience: true } });
  t.after(() => env.window.close());
  const row = env.ambience;
  assert.equal(row.getAttribute('aria-checked'), 'true');

  env.document.documentElement.setAttribute('data-theme', 'dark');
  env.window.dispatchEvent(new env.window.CustomEvent('themechange'));
  assert.equal(env.document.getElementById('audioAmbienceSwitch'), row, 'the row was rebuilt instead of re-synced');
  assert.equal(row.getAttribute('aria-checked'), 'true', 'the dark re-sync reports Off');
  assert.equal(row.textContent, 'On');
  assert.ok(row.classList.contains('is-on'));
  assert.equal(row.hasAttribute('aria-disabled'), false);

  // Off stays Off across a flip: the row reports the pref, never the theme.
  env.state.ambience = false;
  env.document.documentElement.setAttribute('data-theme', 'light');
  env.window.dispatchEvent(new env.window.CustomEvent('themechange'));
  assert.equal(row.getAttribute('aria-checked'), 'false');
  assert.equal(row.textContent, 'Off');
});

test('audio panel: the footer line does not claim the site ships no files', (t) => {
  // The dark pond is one real file, so "No files" became a false promise on
  // a page a visitor is listening to (5 Dec 2026).
  const env = setup();
  t.after(() => env.window.close());
  const hint = env.panel.querySelector('.audio-hint');
  assert.ok(hint, 'the panel lost its footer line');
  const text = hint.textContent;
  assert.ok(!/\bno files\b/i.test(text), 'the footer still says there are no files');
  assert.ok(/pond/i.test(text), 'the footer does not name the pond file it now ships');
});

test('audio panel: no row sets the native disabled property', () => {
  // aria-disabled is a statement, not a behaviour: a row that sets .disabled
  // leaves the tab order, which is the only way a screen reader reaches it.
  assert.equal(/\.disabled\s*=/.test(component), false,
    'a row sets the native disabled property, so the row leaves the tab order and its state cannot be heard');
});

test('audio panel, negative control: a row back on the native property goes unheard', (t) => {
  const reverted = component.replace('lock(ambience, !p.master);', 'ambience.disabled = !p.master;');
  assert.notEqual(reverted, component, 'the guard sample no longer matches the component');
  const env = setup({ prefs: { master: false }, source: reverted });
  t.after(() => env.window.close());
  assert.notEqual(env.ambience.getAttribute('aria-disabled'), 'true',
    'the announcement assertion does not bite when the row reverts to the native property');
  assert.equal(/\.disabled\s*=/.test(reverted), true, 'the source guard does not see the revert');
});

test('audio panel: a disabled switch label still reads at 4.5:1 in both themes', () => {
  const variables = fs.readFileSync(path.join(root, 'css/base/variables.css'), 'utf8');
  const theme = fs.readFileSync(path.join(root, 'css/base/theme.css'), 'utf8');
  const toggle = fs.readFileSync(path.join(root, 'css/components/audio-toggle.css'), 'utf8');

  // Pull one token's raw value out of a named block (e.g. :root, html[data-theme="dark"]).
  const blockValue = (css, header, prop) => {
    const start = css.indexOf(header);
    assert.notEqual(start, -1, `missing block ${header}`);
    const open = css.indexOf('{', start);
    const close = css.indexOf('}', open);
    const body = css.slice(open + 1, close);
    const m = body.match(new RegExp(`--${prop}\\s*:\\s*([^;]+);`));
    assert.ok(m, `missing --${prop} in ${header}`);
    return m[1].trim();
  };
  const varValue = (css, name) => {
    const m = css.match(new RegExp(`--${name}\\s*:\\s*([^;]+);`));
    assert.ok(m, `missing --${name}`);
    return m[1].trim();
  };
  // Resolve a `var(--token)` reference down to the hex defined in variables.css.
  const resolveToken = (ref) => {
    const v = ref.match(/var\((--[a-z0-9-]+)\)/i);
    assert.ok(v, `not a var() reference: ${ref}`);
    const hex = varValue(variables, v[1].slice(2));
    assert.match(hex, /^#[0-9a-f]{6}$/i, `unresolved colour ${v[1]} -> ${hex}`);
    return hex;
  };

  // Light --theme-text-secondary -> --neutral-700 (#495057);
  // dark  --theme-text-secondary -> --neutral-300 (#dee2e6).
  const lightText = resolveToken(blockValue(theme, ':root', 'theme-text-secondary'));
  const darkText = resolveToken(blockValue(theme, 'html[data-theme="dark"]', 'theme-text-secondary'));
  // The colour a disabled switch inherited before the override: --theme-text.
  const lightBase = resolveToken(blockValue(theme, ':root', 'theme-text'));
  const darkBase = resolveToken(blockValue(theme, 'html[data-theme="dark"]', 'theme-text'));

  const disabledMatch = toggle.match(/\.audio-switch\[aria-disabled="true"\]\s*\{([^}]*)\}/);
  assert.ok(disabledMatch, 'missing .audio-switch[aria-disabled="true"] rule');
  const disabled = disabledMatch[1];

  // WCAG 2.x relative luminance and contrast ratio.
  const hexToRgb = (hex) => {
    const h = hex.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  };
  const channel = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const luminance = (rgb) => 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  const contrast = (a, b) => {
    const la = luminance(hexToRgb(a));
    const lb = luminance(hexToRgb(b));
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };
  const blend = (fg, bg, alpha) => {
    const f = hexToRgb(fg);
    const b = hexToRgb(bg);
    return '#' + f.map((c, i) => Math.round(alpha * c + (1 - alpha) * b[i])
      .toString(16).padStart(2, '0')).join('');
  };

  // The panel is rgba(var(--theme-bg-rgb), 0.92) over the page background, which
  // resolves to the page colour itself: white in light, black in dark.
  const panelBg = { light: '#ffffff', dark: '#000000' };

  // Theme tokens are defined in theme.css (mapping onto variables.css ramps);
  // resolve each one to hex per theme.
  const themeHex = {
    light: { 'theme-text-secondary': lightText, 'theme-text': lightBase },
    dark: { 'theme-text-secondary': darkText, 'theme-text': darkBase }
  };

  // The colour the label actually paints today: an explicit colour token wins;
  // otherwise an opacity dims the inherited --theme-text onto the panel.
  const effective = (name) => {
    const colorM = disabled.match(/(?:^|[\s;])color\s*:\s*([^;]+);/i);
    if (colorM) {
      const ref = colorM[1].trim();
      const v = ref.match(/var\((--[a-z0-9-]+)\)/i);
      assert.ok(v, `disabled colour is not a theme token: ${ref}`);
      const token = v[1].slice(2);
      if (themeHex[name][token]) return themeHex[name][token];
      return resolveToken(ref); // a token defined straight in variables.css
    }
    const opM = disabled.match(/opacity\s*:\s*([0-9.]+)/i);
    if (opM) return blend(name === 'dark' ? darkBase : lightBase, panelBg[name], parseFloat(opM[1]));
    assert.fail('.audio-switch:disabled sets neither a colour token nor an opacity');
  };

  const light = contrast(effective('light'), panelBg.light);
  const dark = contrast(effective('dark'), panelBg.dark);
  assert.ok(light >= 4.5 && dark >= 4.5,
    `disabled switch label contrast light ${light.toFixed(2)}:1 / dark ${dark.toFixed(2)}:1, both must be >= 4.5:1`);

  // The read-only shape: no opacity dimming, a token colour that stays readable.
  assert.equal(/opacity\s*:/i.test(disabled), false,
    '.audio-switch:disabled dims the label with opacity instead of the read-only shape');
  assert.match(disabled, /(?:^|[\s;])color\s*:/i,
    '.audio-switch:disabled sets no explicit colour token');

  // A locked row must not wear the control's chrome: the pill outline is what
  // says "switchable", so leaving it on makes a locked row read as switched
  // off. A pill is a control; a bare state word is information (read-only
  // shape, Carbon Disabled states).
  assert.match(disabled, /(?:^|[\s;])border(?:-color)?\s*:\s*(?:transparent|0|none)\b/i,
    '.audio-switch:disabled still draws the pill border, so a locked row reads as a switchable control');

  // Locking a row must not reflow it: the disabled block leaves padding alone.
  assert.equal(/\bpadding\b/i.test(disabled), false,
    '.audio-switch:disabled changes padding, so a row reflows when it locks');

  // Negative control: the old shape dimmed --theme-text to 40% over the panel
  // (light #212529 -> #a6a8a9, ~2.4:1), so the guard is shown to bite.
  const oldLight = blend(lightBase, panelBg.light, 0.4);
  const oldDark = blend(darkBase, panelBg.dark, 0.4);
  assert.ok(contrast(oldLight, panelBg.light) < 4.5,
    `negative control did not bite: old light shape measured ${contrast(oldLight, panelBg.light).toFixed(2)}:1`);
  assert.ok(contrast(oldDark, panelBg.dark) < 4.5,
    `negative control did not bite: old dark shape measured ${contrast(oldDark, panelBg.dark).toFixed(2)}:1`);
});

test('audio panel, cascade: a locked row that is On still paints the read-only word', () => {
  // The defect this guards: `.audio-switch.is-on` painted the pill at (0,3,1),
  // so it out-ranked the read-only shape `.audio-switch[aria-disabled="true"]`
  // at (0,2,0). A row that is On in its stored preference while Master is Off
  // (two clicks: ambience On, then Master Off) therefore kept the accent pill
  // and white text, the exact opposite of the file's own rule at :166-171 and
  // of the assertion above. It was in none of the captured frames.
  //
  // So assert on the cascade for the real element state, not on the file's
  // bytes: for <html data-theme> > button.audio-switch.is-on[aria-disabled=true]
  // the winning declaration for colour, border, background and cursor must be
  // the read-only shape, and an unlocked On row must keep the live pill.
  const css = fs.readFileSync(path.join(root, 'css/components/audio-toggle.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');

  // One rule per top-level selector; @-blocks are skipped (their inner rules
  // are still parsed). Comments are gone, so no body text is mistaken for code.
  const rules = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].trim();
    if (!selector || selector.startsWith('@')) continue;
    const decls = m[2].split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
      const i = d.indexOf(':');
      return { prop: d.slice(0, i).trim().toLowerCase(), value: d.slice(i + 1).trim() };
    });
    rules.push({ order: rules.length, selectors: selector.split(',').map((s) => s.trim()), decls });
  }

  // Specificity as (ids, classes/attrs/pseudo-classes, types). :not() counts
  // once as a pseudo-class; its argument here is one attribute, equal weight.
  const specificity = (sel) => {
    let a = 0, b = 0, c = 0;
    const s = sel.replace(/:not\([^)]*\)/g, ':not');
    const TOKEN = /#[\w-]+|\.[\w-]+|\[[^\]]*\]|::?[a-z-]+(?:\([^)]*\))?|[a-z][\w-]*/gi;
    for (const token of s.match(TOKEN) || []) {
      if (token.startsWith('#')) a++;
      else if (token.startsWith('.') || token.startsWith('[') || token.startsWith(':')) {
        if (token.startsWith('::')) c++; else b++;
      } else c++;
    }
    return [a, b, c];
  };
  const cmp = (x, y) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

  // The synthetic state: a detail row under an <html data-theme> ancestor.
  const html = (theme) => ({
    tag: 'html', classes: new Set(), attrs: theme ? { 'data-theme': theme } : {}, disabled: false, parent: null
  });
  const row = (theme, locked) => ({
    tag: 'button',
    classes: new Set(['audio-switch', 'is-on']),
    attrs: locked ? { 'aria-disabled': 'true' } : {},
    disabled: false,
    parent: html(theme)
  });

  const compoundMatches = (compound, el) => {
    if (!el) return false;
    // Plain parts first, with :not() removed so its argument attribute is not
    // read as a requirement (it is a requirement *not* to match).
    const base = compound.replace(/:not\([^)]*\)/g, '');
    const type = base.match(/^([a-z][\w-]*)/i);
    if (type && type[1].toLowerCase() !== el.tag) return false;
    for (const cls of base.match(/\.[\w-]+/g) || []) {
      if (!el.classes.has(cls.slice(1))) return false;
    }
    for (const attr of base.match(/\[[^\]]*\]/g) || []) {
      const m = attr.match(/^\[([\w-]+)(?:=["']([^"']*)["'])?\]$/);
      if (!m) return false;
      if (el.attrs[m[1]] !== (m[2] === undefined ? '' : m[2])) return false;
    }
    for (const not of compound.match(/:not\([^)]*\)/g) || []) {
      if (compoundMatches(not.slice(5, -1), el)) return false;
    }
    if (/:disabled\b/.test(base) && !el.disabled) return false;
    return true;
  };
  const selectorMatches = (sel, el) => {
    const parts = sel.trim().split(/\s+/);
    if (!compoundMatches(parts[parts.length - 1], el)) return false;
    let node = el.parent;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (node && !compoundMatches(parts[i], node)) node = node.parent;
      if (!node) return false;
      node = node.parent;
    }
    return true;
  };

  // Treat `border: 1px solid <colour>` as writing border-colour, so the base
  // rule cannot hide behind the shorthand.
  const shorthandColour = (value) => {
    const m = value.match(/^\s*(?:[0-9.]+[a-z]*\s+){0,3}(.+)$/i);
    return m ? m[1].trim() : value;
  };
  const writes = (decl, prop) => prop === 'color' ? decl.prop === 'color'
    : prop === 'cursor' ? decl.prop === 'cursor'
      : prop === 'background' ? (decl.prop === 'background' || decl.prop === 'background-color')
        : prop === 'border-color' ? (decl.prop === 'border-color' || decl.prop === 'border')
          : false;
  const valueFor = (decl, prop) => prop === 'border-color' && decl.prop === 'border'
    ? shorthandColour(decl.value) : decl.value;

  const winner = (el, prop) => {
    let best = null;
    for (const rule of rules) {
      for (const sel of rule.selectors) {
        if (!selectorMatches(sel, el)) continue;
        const spec = specificity(sel);
        for (const decl of rule.decls) {
          if (!writes(decl, prop)) continue;
          // File order breaks a specificity tie; later wins.
          if (!best || cmp(spec, best.spec) >= 0) best = { spec, value: valueFor(decl, prop) };
        }
      }
    }
    return best && best.value;
  };

  for (const theme of ['light', 'dark']) {
    const locked = row(theme, true);
    assert.equal(winner(locked, 'color'), 'var(--theme-text-secondary)',
      `${theme}: a locked On row does not paint the read-only word`);
    assert.equal(winner(locked, 'border-color'), 'transparent',
      `${theme}: a locked On row still draws the pill border, so it reads as a control`);
    const bg = winner(locked, 'background');
    assert.ok(!bg || /^(transparent|none)$/i.test(bg),
      `${theme}: a locked On row keeps the accent fill (${bg})`);
    assert.equal(winner(locked, 'cursor'), 'not-allowed',
      `${theme}: a locked On row does not show the read-only cursor`);
  }

  // The guard must not touch the live pill: an unlocked On row keeps its paint.
  const liveLight = winner(row('light', false), 'color');
  const liveDark = winner(row('dark', false), 'color');
  assert.equal(liveLight, 'var(--white)', `the live light On pill lost its text colour (${liveLight})`);
  assert.match(liveDark, /var\(--accent-300/, `the live dark On pill lost its text colour (${liveDark})`);
});

test('audio toggle: acts as a dialog trigger without aria-pressed and reflects master state in aria-label', (t) => {
  const env = setup({ prefs: { master: false } });
  t.after(() => env.window.close());

  assert.equal(env.btn.hasAttribute('aria-pressed'), false, 'dialog trigger must not carry aria-pressed');
  assert.equal(env.btn.getAttribute('aria-haspopup'), 'dialog');
  assert.equal(env.btn.getAttribute('aria-controls'), 'audioPanel');
  assert.equal(env.btn.getAttribute('aria-expanded'), 'false');
  assert.equal(env.btn.getAttribute('aria-label'), 'Sound options (off)');
  assert.equal(env.btn.classList.contains('is-on'), false);

  // Clicking #audioToggle opens the dialog and updates aria-expanded without toggling master.
  env.btn.click();
  assert.equal(env.panel.hidden, false);
  assert.equal(env.btn.getAttribute('aria-expanded'), 'true');
  assert.equal(env.btn.hasAttribute('aria-pressed'), false);
  assert.equal(env.btn.getAttribute('aria-label'), 'Sound options (off)');

  // Turning master on inside the panel updates aria-label and .is-on, still without aria-pressed.
  env.master.click();
  assert.equal(env.btn.getAttribute('aria-label'), 'Sound options (on)');
  assert.equal(env.btn.classList.contains('is-on'), true);
  assert.equal(env.btn.hasAttribute('aria-pressed'), false);

  // External soundchange updates aria-label as well.
  env.state.master = false;
  env.window.dispatchEvent(new env.window.CustomEvent('soundchange'));
  assert.equal(env.btn.getAttribute('aria-label'), 'Sound options (off)');
  assert.equal(env.btn.classList.contains('is-on'), false);
  assert.equal(env.btn.hasAttribute('aria-pressed'), false);

  // Clicking #audioToggle again closes the dialog and resets aria-expanded.
  env.btn.click();
  assert.equal(env.panel.hidden, true);
  assert.equal(env.btn.getAttribute('aria-expanded'), 'false');
});

test('audio panel: volume buttons keep mutually exclusive aria-pressed on mount, click, locked master, and soundchange', (t) => {
  const env = setup({ prefs: { master: true, level: 'low' } });
  t.after(() => env.window.close());

  // Initial mount (default low).
  assert.equal(env.low.getAttribute('aria-pressed'), 'true');
  assert.equal(env.med.getAttribute('aria-pressed'), 'false');
  assert.equal(env.low.classList.contains('is-on'), true);
  assert.equal(env.med.classList.contains('is-on'), false);

  // Click Med -> Med pressed, Low unpressed.
  env.panel.hidden = false;
  env.med.click();
  assert.equal(env.low.getAttribute('aria-pressed'), 'false');
  assert.equal(env.med.getAttribute('aria-pressed'), 'true');
  assert.equal(env.low.classList.contains('is-on'), false);
  assert.equal(env.med.classList.contains('is-on'), true);

  // Click Low -> Low pressed, Med unpressed.
  env.low.click();
  assert.equal(env.low.getAttribute('aria-pressed'), 'true');
  assert.equal(env.med.getAttribute('aria-pressed'), 'false');

  // External soundchange to med updates aria-pressed on both buttons.
  env.state.level = 'med';
  env.window.dispatchEvent(new env.window.CustomEvent('soundchange'));
  assert.equal(env.low.getAttribute('aria-pressed'), 'false');
  assert.equal(env.med.getAttribute('aria-pressed'), 'true');

  // Unknown level falls back to Low pressed.
  env.state.level = 'unknown';
  env.window.dispatchEvent(new env.window.CustomEvent('soundchange'));
  assert.equal(env.low.getAttribute('aria-pressed'), 'true');
  assert.equal(env.med.getAttribute('aria-pressed'), 'false');
});

test('audio panel: volume buttons update aria-pressed when master is off and default safely without SoundManager', (t) => {
  const locked = setup({ prefs: { master: false, level: 'low' } });
  t.after(() => locked.window.close());
  locked.panel.hidden = false;

  assert.equal(locked.low.getAttribute('aria-pressed'), 'true');
  assert.equal(locked.med.getAttribute('aria-pressed'), 'false');

  locked.med.click();
  assert.equal(locked.low.getAttribute('aria-pressed'), 'false');
  assert.equal(locked.med.getAttribute('aria-pressed'), 'true');

  locked.low.click();
  assert.equal(locked.low.getAttribute('aria-pressed'), 'true');
  assert.equal(locked.med.getAttribute('aria-pressed'), 'false');

  const noManager = setup({ withSoundManager: false });
  t.after(() => noManager.window.close());
  assert.equal(noManager.low.getAttribute('aria-pressed'), 'true');
  assert.equal(noManager.med.getAttribute('aria-pressed'), 'false');
  assert.equal(noManager.btn.hasAttribute('aria-pressed'), false);
  assert.equal(noManager.btn.getAttribute('aria-label'), 'Sound options (off)');
});

test('audio panel, contrast: light-mode active toggle, switch, and segment buttons use --theme-primary and clear 4.5:1', () => {
  const audioCss = fs.readFileSync(path.join(root, 'css/components/audio-toggle.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const themeCss = fs.readFileSync(path.join(root, 'css/base/theme.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const varsCss = fs.readFileSync(path.join(root, 'css/base/variables.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');

  const ruleBody = (css, selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
    return m ? m[1] : '';
  };

  const toggleRule = ruleBody(audioCss, 'html[data-theme="light"] .audio-toggle.is-on');
  const switchRule = ruleBody(audioCss, 'html[data-theme="light"] .audio-switch.is-on:not([aria-disabled="true"])');
  const segRule = ruleBody(audioCss, 'html[data-theme="light"] .audio-seg-btn.is-on');

  assert.ok(toggleRule, 'missing light .audio-toggle.is-on rule');
  assert.ok(switchRule, 'missing light .audio-switch.is-on:not([aria-disabled="true"]) rule');
  assert.ok(segRule, 'missing light .audio-seg-btn.is-on rule');

  assert.match(toggleRule, /color:\s*var\(--theme-primary\)/);
  assert.match(switchRule, /background:\s*var\(--theme-primary\)/);
  assert.match(switchRule, /border-color:\s*var\(--theme-primary-hover\)/);
  assert.match(switchRule, /color:\s*var\(--white\)/);
  assert.match(segRule, /color:\s*var\(--theme-primary\)/);

  // Verify semantic mapping in theme.css
  assert.match(themeCss, /html\[data-theme="light"\]\s*\{[\s\S]*?--theme-primary:\s*var\(--primary-800\)/);
  assert.match(themeCss, /html\[data-theme="light"\]\s*\{[\s\S]*?--theme-primary-hover:\s*var\(--primary-900\)/);

  const hexFor = (token) => {
    const m = varsCss.match(new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `missing token ${token} in variables.css`);
    return m[1];
  };
  const rgbFor = (token) => {
    const m = varsCss.match(new RegExp(`${token}:\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)`));
    assert.ok(m, `missing RGB token ${token} in variables.css`);
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };

  const parseHex = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16));
  const lum = (rgb) => {
    const chan = rgb.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
  };
  const ratio = (a, b) => {
    const la = lum(a);
    const lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };
  const composite = (fg, alpha, bg) => fg.map((c, i) => c * alpha + bg[i] * (1 - alpha));

  const white = [255, 255, 255];
  const primary800 = parseHex(hexFor('--primary-800'));
  const primary500Rgb = rgbFor('--primary-500-rgb');
  const tintBg = composite(primary500Rgb, 0.14, white);

  const switchRatio = ratio(white, primary800);
  const segRatio = ratio(primary800, tintBg);

  assert.ok(switchRatio >= 4.5, `.audio-switch.is-on light contrast ${switchRatio.toFixed(2)}:1 must be >= 4.5:1`);
  assert.ok(segRatio >= 4.5, `.audio-seg-btn.is-on / .audio-toggle.is-on light contrast ${segRatio.toFixed(2)}:1 must be >= 4.5:1`);

  // Negative control: the old --primary-500 fill and --primary-600 tint text fail 4.5:1.
  const primary500 = parseHex(hexFor('--primary-500'));
  const primary600 = parseHex(hexFor('--primary-600'));
  assert.ok(ratio(white, primary500) < 4.5, 'negative control: old --primary-500 switch fill must fail 4.5:1');
  assert.ok(ratio(primary600, tintBg) < 4.5, 'negative control: old --primary-600 segment ink must fail 4.5:1');
});

test('audio panel: portals onto document.body while keeping #audioToggle inside #glassNav .nav-controls', (t) => {
  const env = setup({ withDialogFocus: true });
  t.after(() => env.cleanup());

  const navControls = env.document.querySelector('#glassNav .nav-controls');
  assert.equal(env.btn.parentElement, navControls, '#audioToggle must remain inside #glassNav .nav-controls');
  assert.equal(env.panel.parentElement, env.document.body, '#audioPanel must mount directly on document.body');
});

test('audio panel: positions from button rect on desktop and clears inline offsets at <= 860px', (t) => {
  const env = setup({ withDialogFocus: true });
  t.after(() => env.cleanup());

  let width = 1280;
  let height = 800;
  Object.defineProperty(env.window, 'innerWidth', { get: () => width, configurable: true });
  Object.defineProperty(env.window, 'innerHeight', { get: () => height, configurable: true });
  env.btn.getBoundingClientRect = () => ({ top: 16, bottom: 56, left: 1020, right: 1060, width: 40, height: 40 });

  env.btn.click();
  assert.equal(env.panel.hidden, false);
  assert.equal(env.panel.style.top, '66px');
  assert.equal(env.panel.style.right, '220px');

  // Crossing into mobile clears inline coordinates so the CSS bottom sheet rules take over.
  width = 600;
  env.window.dispatchEvent(new env.window.Event('resize'));
  assert.equal(env.panel.style.top, '');
  assert.equal(env.panel.style.right, '');

  // Returning to desktop recalculates clamped coordinates.
  width = 1280;
  env.window.dispatchEvent(new env.window.Event('resize'));
  assert.equal(env.panel.style.top, '66px');
  assert.equal(env.panel.style.right, '220px');
});

test('audio panel: integrates with DialogFocus for Tab trapping and Escape focus return', (t) => {
  const env = setup({ prefs: { master: false }, withDialogFocus: true });
  t.after(() => env.cleanup());

  env.btn.focus();
  env.btn.click();
  assert.equal(env.panel.hidden, false);
  assert.equal(env.window.DialogFocus.isActive(env.panel), true);
  assert.equal(env.document.activeElement, env.master);

  // Shift+Tab from the first control wraps to the last control (#audioLevelMed).
  env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(env.document.activeElement, env.med);

  // Tab from the last control wraps back to the first control (#audioMasterSwitch).
  env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  assert.equal(env.document.activeElement, env.master);

  // Escape closes the panel, deactivates DialogFocus, and returns focus to #audioToggle.
  env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(env.panel.hidden, true);
  assert.equal(env.btn.getAttribute('aria-expanded'), 'false');
  assert.equal(env.window.DialogFocus.isActive(env.panel), false);
  assert.equal(env.document.activeElement, env.btn);
});

test('audio panel nonmodal fallback: restores opener on toggle but preserves a legitimate outside focus on dismiss', (t) => {
  const env = setup({ withDialogFocus: false });
  t.after(() => env.cleanup());
  const outside = env.document.getElementById('outsideTarget');

  // Toggle close restores focus to #audioToggle.
  env.btn.click();
  assert.equal(env.document.activeElement, env.master);
  env.btn.click();
  assert.equal(env.panel.hidden, true);
  assert.equal(env.document.activeElement, env.btn);

  // Outside click closes without pulling focus back to #audioToggle.
  env.btn.click();
  outside.focus();
  outside.click();
  assert.equal(env.panel.hidden, true);
  assert.equal(env.document.activeElement, outside);

  // nav:popover-open from another source closes without pulling focus back to #audioToggle.
  env.btn.click();
  outside.focus();
  env.window.dispatchEvent(new env.window.CustomEvent('nav:popover-open', { detail: { source: 'nav' } }));
  assert.equal(env.panel.hidden, true);
  assert.equal(env.document.activeElement, outside);

  // page:ready closes without pulling focus back to #audioToggle.
  env.btn.click();
  outside.focus();
  env.window.dispatchEvent(new env.window.CustomEvent('page:ready'));
  assert.equal(env.panel.hidden, true);
  assert.equal(env.document.activeElement, outside);
});

test('audio panel: fallback Escape and initial focus keep working without DialogFocus', (t) => {
  const env = setup({ withDialogFocus: false });
  t.after(() => env.cleanup());

  assert.equal(env.window.DialogFocus, undefined);
  env.btn.click();
  assert.equal(env.panel.hidden, false);
  assert.equal(env.document.activeElement, env.master);

  env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(env.panel.hidden, true);
  assert.equal(env.btn.getAttribute('aria-expanded'), 'false');
  assert.equal(env.document.activeElement, env.btn);
});

test('audio panel: clamps the measured height, not an assumed 120px', (t) => {
  const env = setup({ withDialogFocus: true });
  t.after(() => env.cleanup());
  Object.defineProperty(env.window, 'innerWidth', { get: () => 1000 });
  Object.defineProperty(env.window, 'innerHeight', { get: () => 350 });
  Object.defineProperty(env.panel, 'offsetHeight', { get: () => 220 });
  env.btn.getBoundingClientRect = () => ({ bottom: 200, right: 950 });
  env.btn.click();
  assert.equal(env.panel.style.top, '118px');
  assert.ok(Number.parseInt(env.panel.style.top) + env.panel.offsetHeight <= 338);
});

test('audio panel: another popover can close without stranding focus in hidden content', (t) => {
  const env = setup({ withDialogFocus: true });
  t.after(() => env.cleanup());
  for (const event of ['nav:popover-open', 'page:ready']) {
    env.btn.click();
    assert.equal(env.document.activeElement, env.master);
    env.window.dispatchEvent(new env.window.CustomEvent(event, { detail: { source: 'nav' } }));
    assert.equal(env.panel.hidden, true);
    assert.equal(env.document.activeElement, env.btn);
  }
});

test('audio panel: remount recovers a removed panel or nav without duplicate IDs or stale dialogs', (t) => {
  const env = setup({ withDialogFocus: true });
  t.after(() => env.cleanup());
  env.btn.click();
  env.panel.remove();
  env.window.dispatchEvent(new env.window.CustomEvent('page:ready'));
  assert.equal(env.document.querySelectorAll('#audioToggle').length, 1);
  assert.equal(env.document.querySelectorAll('#audioPanel').length, 1);
  assert.equal(env.window.DialogFocus.isActive(env.panel), false);
  const b = env.document.getElementById('audioToggle');
  const p = env.document.getElementById('audioPanel');
  b.click();
  assert.equal(env.window.DialogFocus.isActive(p), true);
  env.document.getElementById('glassNav').remove();
  env.window.dispatchEvent(new env.window.CustomEvent('page:ready'));
  assert.equal(env.document.querySelectorAll('#audioPanel').length, 1);
  assert.equal(env.document.querySelectorAll('#audioToggle').length, 1);
  assert.equal(env.window.DialogFocus.isActive(p), false);
  assert.notEqual(env.document.getElementById('audioPanel'), p);
});

test('audio modal: outside dismiss restores opener without permitting background focus', (t) => {
  const env = setup({ withDialogFocus: true });
  t.after(() => env.cleanup());
  const outside = env.document.getElementById('outsideTarget');
  env.btn.click();
  assert.equal(outside.hasAttribute('inert'), true, 'a real pointer click cannot activate an inert control');
  assert.equal(env.document.activeElement, env.master);
  // A real pointer press on inert background blurs the focused switch
  // before the document click event. Reproduce that ordering (not an
  // impossible focus on an inert background button).
  env.master.blur();
  assert.equal(env.document.activeElement.id, '', 'focus has moved to the document/body');
  env.document.body.click();
  assert.equal(env.panel.hidden, true);
  assert.equal(env.document.activeElement.id, 'audioToggle', 'modal dismiss restores opener despite pointer blur');
  assert.equal(outside.hasAttribute('inert'), false);
});

test('audio modal: trapped dialog owns background inertness and releases only its marks before restoring focus', (t) => {
  const env = setup({ withDialogFocus: true });
  t.after(() => env.cleanup());
  const outside = env.document.getElementById('outsideTarget');
  const prior = env.document.createElement('section');
  prior.setAttribute('inert', '');
  env.document.body.appendChild(prior);
  env.btn.focus();
  env.btn.click();
  assert.equal(env.panel.getAttribute('aria-modal'), 'true');
  assert.equal(env.document.getElementById('glassNav').hasAttribute('inert'), true);
  assert.equal(outside.hasAttribute('inert'), true);
  assert.equal(env.panel.hasAttribute('inert'), false);
  assert.equal(prior.hasAttribute('inert'), true);
  assert.equal(env.document.activeElement, env.master);
  env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(env.panel.hidden, true);
  assert.equal(env.document.getElementById('glassNav').hasAttribute('inert'), false);
  assert.equal(outside.hasAttribute('inert'), false);
  assert.equal(prior.hasAttribute('inert'), true, 'an unrelated pre-existing inert marker survives close');
  assert.equal(env.document.activeElement, env.btn);
});

test('audio modal: new top dialog can focus, reopening lower audio restores its inert scope', (t) => {
  const env = setup({ withDialogFocus: true });
  t.after(() => env.cleanup());
  env.btn.click();
  const newer = env.document.createElement('div');
  newer.setAttribute('role', 'dialog');
  newer.innerHTML = '<button id="newerControl" type="button">Privacy close</button>';
  env.document.body.appendChild(newer);
  env.window.DialogFocus.activate(newer, { initialFocus: '#newerControl' });
  assert.equal(newer.hasAttribute('inert'), false, 'higher dialog is not left inert');
  assert.equal(env.panel.hasAttribute('aria-modal'), false, 'lower dialog suspended');
  assert.equal(env.document.activeElement.id, 'newerControl');
  env.window.DialogFocus.deactivate(true, newer);
  newer.remove();
  assert.equal(env.panel.getAttribute('aria-modal'), 'true');
  assert.equal(env.document.getElementById('outsideTarget').hasAttribute('inert'), true);
  assert.equal(env.document.activeElement, env.master);
  env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(env.document.getElementById('outsideTarget').hasAttribute('inert'), false);
});

test('audio modal: dynamically inserted siblings and re-enabled nav cannot escape inert scope', async (t) => {
  const env = setup({ withDialogFocus: true });
  t.after(() => env.cleanup());
  env.btn.click();
  const dynamic = env.document.createElement('button');
  dynamic.textContent = 'Inserted background button';
  env.document.body.appendChild(dynamic);
  const nav = env.document.getElementById('glassNav');
  nav.removeAttribute('inert');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(dynamic.hasAttribute('inert'), true);
  assert.equal(nav.hasAttribute('inert'), true);
  env.document.dispatchEvent(new env.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(dynamic.hasAttribute('inert'), false);
  assert.equal(nav.hasAttribute('inert'), false);
});


test('audio modal: router releases modal before swapping and focusing the destination', (t) => {
  const env = setup({ withDialogFocus: true });
  t.after(() => env.cleanup());
  env.btn.click();
  assert.equal(env.document.activeElement, env.master);
  assert.equal(env.document.getElementById('outsideTarget').hasAttribute('inert'), true);
  env.window.dispatchEvent(new env.window.CustomEvent('page:transition-start'));
  assert.equal(env.panel.hidden, true, 'release before the router swaps and focuses');
  assert.equal(env.window.DialogFocus.isActive(env.panel), false);
  assert.equal(env.document.getElementById('outsideTarget').hasAttribute('inert'), false);
  const heading = env.document.createElement('h1');
  heading.setAttribute('tabindex', '-1');
  heading.textContent = 'Destination';
  env.document.body.appendChild(heading);
  heading.focus();
  env.window.dispatchEvent(new env.window.CustomEvent('page:ready'));
  assert.equal(env.document.activeElement, heading, 'page:ready does not steal router focus');
});
