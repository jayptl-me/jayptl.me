// The retired banner and FAB are absent from delivered UI. Keep only the
// actual privacy settings dialog styling, including its live focus, motion,
// theme, and responsive states.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = fs.readFileSync(path.join(root, 'css/components/consent-banner.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'js/components/consent-banner.js'), 'utf8');
const retired = /\.(?:consent-banner(?:-[\w-]+)?|consent-btn(?:-[\w-]+)?|consent-settings-toggle(?:-[\w-]+)?|consent-status-indicator(?:-[\w-]+)?|consent-switch-input)(?![\w-])/;

test('privacy stylesheet ships no retired banner, FAB or hidden-input switch selectors', () => {
  const removed = [];
  postcss.parse(css).walkRules(rule => { for (const selector of rule.selectors) if (retired.test(selector)) removed.push(selector); });
  assert.deepEqual(removed, []);
  assert.ok(!/className\s*=\s*['"`][^'"`]*(?:consent-btn|consent-settings-toggle|consent-status-indicator|consent-switch-input|consent-banner(?:-|['"`]))/.test(js));
});

test('live dialog and switch retain color, accessibility and responsive styles', () => {
  const parsed = postcss.parse(css);
  const rules = new Map();
  parsed.walkRules(r => {
    for (const selector of r.selectors) {
      const path = r.parent?.type === 'atrule' ? r.parent.params : '';
      rules.set(path + '|' + selector, r);
    }
  });
  const need = (path, selector, prop) => {
    const found = rules.get(path + '|' + selector);
    assert.ok(found, path + ' ' + selector + ' must be styled');
    assert.ok(found.nodes.some(n => n.type === 'decl' && n.prop === prop), path + ' ' + selector + ' ' + prop);
  };
  need('', '.consent-settings-dialog', 'position');
  need('', '.consent-settings-dialog-content', 'max-width');
  need('', '.consent-settings-dialog-close:focus-visible', 'outline');
  need('', '.consent-switch', 'width');
  need('', '.consent-switch .switch-handle', 'transform');
  need('', '.consent-switch.is-on .switch-handle', 'transform');
  need('', 'html[data-theme="dark"] .consent-status-value.accepted', 'background');
  need('', 'html[data-theme="dark"] .consent-status-value.declined', 'color');
  need('(max-width: 768px)', '.consent-settings-dialog-content', 'max-width');
  need('(prefers-reduced-motion: reduce)', '.consent-settings-dialog-content', 'animation');
  need('(prefers-reduced-motion: reduce)', '.consent-switch .switch-handle', 'transition');
});
