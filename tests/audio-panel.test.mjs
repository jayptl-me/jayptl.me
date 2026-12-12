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

const DEFAULT_PREFS = { master: true, ambience: false, bed: false, motifs: false, level: 'low' };

function setup({ theme = 'light', prefs = {}, source = component, withSoundManager = true } = {}) {
  const window = new Window({ url: 'https://jayptl.me/' });
  const document = window.document;
  // The shipped script takes its immediate init path, as it does when deferred.
  Object.defineProperty(document, 'readyState', { get: () => 'complete', configurable: true });
  document.documentElement.setAttribute('data-theme', theme);
  // The minimal shell the mount expects: the island nav and its controls.
  document.body.innerHTML = ''
    + '<nav id="glassNav"><div class="nav-controls">'
    + '<button type="button" class="theme-toggle">Theme</button>'
    + '</div></nav>';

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
  return {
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

test('audio panel: active switches and volume buttons meet 4.5:1 contrast in both themes', () => {
  const variables = fs.readFileSync(path.join(root, 'css/base/variables.css'), 'utf8');
  const theme = fs.readFileSync(path.join(root, 'css/base/theme.css'), 'utf8');
  const toggle = fs.readFileSync(path.join(root, 'css/components/audio-toggle.css'), 'utf8');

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
  const expandHex = (hex) => {
    const h = hex.replace('#', '');
    if (h.length === 3) return '#' + h.split('').map((c) => c + c).join('');
    return '#' + h;
  };
  const hexToRgb = (hex) => {
    const h = expandHex(hex).replace('#', '');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  };
  const rgbToHex = (rgb) => '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
  const blendRgb = (fg, bg, alpha) => fg.map((c, i) => alpha * c + (1 - alpha) * bg[i]);
  const channel = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const luminance = (rgb) => 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  const contrastRgb = (a, b) => {
    const la = luminance(a);
    const lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };

  // Resolve a theme token from theme.css down to its hex colour in variables.css.
  const resolveThemeToken = (themeName, prop) => {
    const header = themeName === 'dark' ? 'html[data-theme="dark"]' : 'html[data-theme="light"]';
    const raw = blockValue(theme, header, prop);
    if (/^#[0-9a-f]{3,6}$/i.test(raw)) return expandHex(raw);
    const v = raw.match(/var\((--[a-z0-9-]+)\)/i);
    assert.ok(v, `unresolved theme token --${prop} (${themeName}): ${raw}`);
    const hex = varValue(variables, v[1].slice(2));
    assert.match(hex, /^#[0-9a-f]{6}$/i, `unresolved variable ${v[1]} -> ${hex}`);
    return hex;
  };

  const themeTokens = {
    light: {
      'theme-primary': resolveThemeToken('light', 'theme-primary'),
      'theme-primary-active': resolveThemeToken('light', 'theme-primary-active')
    },
    dark: {
      'theme-primary': resolveThemeToken('dark', 'theme-primary'),
      'theme-primary-active': resolveThemeToken('dark', 'theme-primary-active')
    }
  };

  // Resolve a CSS colour declaration (hex, var(--token[, fallback]), or
  // rgba(r, g, b, a) / rgba(var(--*-rgb), a)) into an opaque RGB tuple
  // composited over `surfaceRgb`.
  const resolvePaint = (value, themeName, surfaceRgb) => {
    const trimmed = value.trim();
    const rgbaVar = trimmed.match(/^rgba?\(\s*var\((--[a-z0-9-]+)\)(?:\s*,\s*([0-9.]+))?\s*\)$/i);
    if (rgbaVar) {
      const rgbStr = varValue(variables, rgbaVar[1].slice(2));
      const parts = rgbStr.split(',').map((n) => parseFloat(n.trim()));
      assert.equal(parts.length, 3, `expected 3 RGB channels for ${rgbaVar[1]}, got: ${rgbStr}`);
      const alpha = rgbaVar[2] !== undefined ? parseFloat(rgbaVar[2]) : 1;
      return alpha < 1 ? blendRgb(parts, surfaceRgb, alpha) : parts;
    }
    const rgba = trimmed.match(/^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/i);
    if (rgba) {
      const rgb = [parseFloat(rgba[1]), parseFloat(rgba[2]), parseFloat(rgba[3])];
      const alpha = rgba[4] !== undefined ? parseFloat(rgba[4]) : 1;
      return alpha < 1 ? blendRgb(rgb, surfaceRgb, alpha) : rgb;
    }
    if (/^#[0-9a-f]{3,6}$/i.test(trimmed)) return hexToRgb(trimmed);
    const varMatch = trimmed.match(/^var\((--[a-z0-9-]+)(?:\s*,\s*([^)]+))?\)$/i);
    assert.ok(varMatch, `unsupported colour value: ${trimmed}`);
    const token = varMatch[1].slice(2);
    if (themeTokens[themeName][token]) return hexToRgb(themeTokens[themeName][token]);
    return hexToRgb(varValue(variables, token));
  };

  const ruleBody = (pattern, label) => {
    const m = toggle.match(pattern);
    assert.ok(m, `missing ${label} rule`);
    return m[1];
  };
  const decl = (body, prop) => {
    const m = body.match(new RegExp(`(?:^|[\\s;])${prop}\\s*:\\s*([^;]+);`, 'i'));
    assert.ok(m, `missing ${prop} declaration`);
    return m[1].trim();
  };

  const switchRules = {
    light: ruleBody(/html\[data-theme="light"\]\s+\.audio-switch\.is-on:not\(\[aria-disabled="true"\]\)\s*\{([^}]*)\}/, 'light active switch'),
    dark: ruleBody(/html\[data-theme="dark"\]\s+\.audio-switch\.is-on:not\(\[aria-disabled="true"\]\)[^{]*\{([^}]*)\}/, 'dark active switch')
  };
  const segRules = {
    light: ruleBody(/html\[data-theme="light"\]\s+\.audio-seg-btn\.is-on\s*\{([^}]*)\}/, 'light active volume button'),
    dark: ruleBody(/html\[data-theme="dark"\]\s+\.audio-seg-btn\.is-on[^{]*\{([^}]*)\}/, 'dark active volume button')
  };

  const panelSurface = {
    light: hexToRgb('#ffffff'),
    dark: hexToRgb('#000000')
  };

  for (const mode of ['light', 'dark']) {
    const swBg = resolvePaint(decl(switchRules[mode], 'background'), mode, panelSurface[mode]);
    const swFg = resolvePaint(decl(switchRules[mode], 'color'), mode, swBg);
    const swRatio = contrastRgb(swFg, swBg);
    assert.ok(swRatio >= 4.5,
      `${mode} .audio-switch.is-on contrast ${swRatio.toFixed(2)}:1 (${rgbToHex(swFg)} on ${rgbToHex(swBg)}) must be >= 4.5:1`);

    const segBg = resolvePaint(decl(segRules[mode], 'background'), mode, panelSurface[mode]);
    const segFg = resolvePaint(decl(segRules[mode], 'color'), mode, segBg);
    const segRatio = contrastRgb(segFg, segBg);
    assert.ok(segRatio >= 4.5,
      `${mode} .audio-seg-btn.is-on contrast ${segRatio.toFixed(2)}:1 (${rgbToHex(segFg)} on ${rgbToHex(segBg)}) must be >= 4.5:1`);
  }

  // Light-mode edge case: translucent panel (rgba(255,255,255,0.92)) over shaded
  // light surfaces (--skeu-bg, --neutral-300) must still keep active volume text >= 4.5:1.
  for (const bgToken of ['skeu-bg', 'neutral-300']) {
    const pageRgb = hexToRgb(varValue(variables, bgToken));
    const panelOverPage = blendRgb([255, 255, 255], pageRgb, 0.92);
    const segBg = resolvePaint(decl(segRules.light, 'background'), 'light', panelOverPage);
    const segFg = resolvePaint(decl(segRules.light, 'color'), 'light', segBg);
    const ratio = contrastRgb(segFg, segBg);
    assert.ok(ratio >= 4.5,
      `light .audio-seg-btn.is-on over --${bgToken} contrast ${ratio.toFixed(2)}:1 must be >= 4.5:1`);
  }

  // Negative controls: the previous light-mode pairings (#fff on --primary-500 and
  // --primary-600 on 14% blue tint over white) both failed WCAG 2.2 SC 1.4.3.
  const oldSwitchRatio = contrastRgb(hexToRgb('#ffffff'), hexToRgb(varValue(variables, 'primary-500')));
  const oldSegBg = blendRgb([33, 150, 243], panelSurface.light, 0.14);
  const oldSegRatio = contrastRgb(hexToRgb(varValue(variables, 'primary-600')), oldSegBg);
  assert.ok(oldSwitchRatio < 4.5,
    `negative control did not bite: old light switch measured ${oldSwitchRatio.toFixed(2)}:1`);
  assert.ok(oldSegRatio < 4.5,
    `negative control did not bite: old light volume button measured ${oldSegRatio.toFixed(2)}:1`);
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

