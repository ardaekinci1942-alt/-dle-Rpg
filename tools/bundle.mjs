/**
 * Single-file build.
 *
 * Folds the production bundle into one self-contained .html: the stylesheet
 * and script are inlined, and every PNG becomes a data URI in a lookup table
 * the asset loader consults before falling back to a URL.
 *
 * That table exists because the game builds asset paths at runtime
 * (`sprites/${id}.png`), so no bundler can rewrite them into imports. It is
 * the difference between a build that needs a web server and one that runs
 * from a file, an email attachment, or an artifact page.
 *
 *   npm run build && node tools/bundle.mjs [out.html] [--fragment]
 *
 * `--fragment` emits body content only - no doctype, html, head or body tags -
 * for hosts that supply their own document skeleton. The title tag is kept and
 * placed first, and the heavy asset table is pushed to the end so a host that
 * scans only the opening bytes still finds the name.
 */

import { readFile, readdir, writeFile, stat } from 'node:fs/promises';
import { join, relative, extname } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const ASSETS = join(DIST, 'assets');
const args = process.argv.slice(2);
const FRAGMENT = args.includes('--fragment');
const OUT = args.find((a) => !a.startsWith('--'))
  ?? join(ROOT, FRAGMENT ? 'aether-idle.fragment.html' : 'aether-idle.html');

const MIME = { '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else out.push(full);
  }
  return out;
}

const files = await walk(ASSETS);
const inline = {};
let assetBytes = 0;

for (const file of files) {
  if (extname(file) !== '.png') continue;
  // Keys match what `assetUrl` is asked for: paths relative to assets/.
  const key = relative(ASSETS, file).split(/[\\/]/).join('/');
  const buf = await readFile(file);
  assetBytes += buf.length;
  inline[key] = `data:${MIME['.png']};base64,${buf.toString('base64')}`;
}

let html = await readFile(join(DIST, 'index.html'), 'utf8');

// Inline the stylesheet.
let css = '';
const cssMatch = html.match(/<link[^>]+href="([^"]+\.css)"[^>]*>/);
if (cssMatch) {
  css = await readFile(join(DIST, cssMatch[1].replace(/^\.?\//, '')), 'utf8');
  html = html.replace(cssMatch[0], `<style>${css}</style>`);
}

// Inline the script, after the asset table so the loader sees it on first read.
const jsMatch = html.match(/<script[^>]+src="([^"]+\.js)"[^>]*><\/script>/);
if (!jsMatch) throw new Error('no module script found in dist/index.html');
// The map file is not carried into a single-file build, so the comment
// pointing at it would only ever resolve to a 404 in someone's devtools.
const js = (await readFile(join(DIST, jsMatch[1].replace(/^\.?\//, '')), 'utf8'))
  .replace(/\s*\/\/# sourceMappingURL=\S+\s*$/, '');

const table = `<script>window.__AETHER_ASSETS__=${JSON.stringify(inline)};</script>`;
html = html.replace(jsMatch[0], `${table}\n<script type="module">${js}</script>`);

// The favicon and manifest have nowhere to resolve to in a single file.
html = html.replace(/<link rel="manifest"[^>]*>/, '');
const icon = inline['ui/emblem.png'];
if (icon) html = html.replace(/<link rel="(icon|apple-touch-icon)"[^>]*>/g,
  (m) => m.replace(/href="[^"]*"/, `href="${icon}"`));

if (FRAGMENT) {
  // Assembled from the pieces rather than scraped back out of the document:
  // Vite emits the module script into <head>, so extracting <body> alone
  // would drop the whole game and leave a stylesheet behind.
  const title = (html.match(/<title>([^<]*)<\/title>/) ?? [, 'Aether Idle'])[1];
  html = [
    `<title>${title}</title>`,
    `<style>${css}</style>`,
    '<div id="app"></div>',
    table,
    `<script type="module">${js}</script>`,
    '',
  ].join('\n');
}

await writeFile(OUT, html, 'utf8');
const size = (await stat(OUT)).size;
console.log(`${relative(ROOT, OUT)}  ${(size / 1024 / 1024).toFixed(2)} MB`
  + `  (${files.length} assets, ${(assetBytes / 1024).toFixed(0)} KB raw)`);
