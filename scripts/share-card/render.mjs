// Renders scripts/share-card/card.html to assets/share-card.png (1200 x 630).
// Run on a build box that has Playwright Chromium, never on the owner's Mac:
//   node scripts/share-card/render.mjs
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

export const DEFAULT_CARD_PATH = path.join(here, 'card.html');
export const DEFAULT_OUT = path.join(root, 'assets', 'share-card.png');

export async function renderShareCard({
  out = process.argv[2] || DEFAULT_OUT,
  cardPath = DEFAULT_CARD_PATH,
  chromium = null
} = {}) {
  const launcher = chromium || (await import('playwright')).chromium;
  const browser = await launcher.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(cardPath).href);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: out, type: 'png' });
    console.log(`share-card: wrote ${out}`);
    return out;
  } finally {
    await browser.close();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await renderShareCard();
}
