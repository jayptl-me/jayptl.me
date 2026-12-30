// A year of public GitHub contributions, saved at build time so that no visitor's browser ever calls GitHub. Any trouble keeps the last saved year: this never fails a build.
import fs from 'node:fs';

const OUT = new URL('../site/commits.json', import.meta.url), ACCOUNT = 'jayptl-me';

export function parse(html) {
  const byId = new Map();
  for (const [tag] of html.matchAll(/<td\b[^>]*>/g)) { const at = n => tag.match(new RegExp(`\\b${n}="([^"]*)"`))?.[1], date = at('data-date'), level = at('data-level'); if (/^\d{4}-\d\d-\d\d$/.test(date || '') && /^[0-4]$/.test(level || '')) byId.set(at('id'), { date, level: +level, count: 0 }); }
  for (const m of html.matchAll(/<tool-tip\b[^>]*\bfor="([^"]+)"[^>]*>([^<]*)/g)) { const d = byId.get(m[1]), n = /^\s*([\d,]+) contribution/.exec(m[2]); if (d && n) d.count = +n[1].replace(/,/g, ''); }
  return [...byId.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

if (import.meta.main) try {
  const r = await fetch(`https://github.com/users/${ACCOUNT}/contributions`, { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const days = parse(await r.text()); if (days.length < 300) throw new Error(days.length + ' days');
  const total = days.reduce((n, d) => n + d.count, 0); if (!total) throw new Error('an empty year');
  const payload = JSON.stringify({ from: days[0].date, to: days.at(-1).date, total, levels: days.map(d => d.level).join('') }) + '\n';
  const tmp = new URL(`../site/commits.${process.pid}.${Date.now()}.tmp`, import.meta.url);
  try {
    fs.writeFileSync(tmp, payload);
    fs.renameSync(tmp, OUT);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
  console.log(`${total} contributions, ${days[0].date} to ${days.at(-1).date}`);
} catch (e) { console.warn('GitHub year not refreshed, keeping the saved one:', e.message); }
