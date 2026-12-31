#!/usr/bin/env node
/**
 * Offline link and asset checker for the static site.
 *
 * Resolves every local href/src in the HTML pages (and manifest icons) to a
 * file in the repository. Also checks sitemap.xml <loc> URLs, JSON-LD
 * url/logo/image/contentUrl/item/privacyPolicy/softwareHelp values, and
 * local site URLs in llms.txt. Absolute paths
 * under /mirror-site/ and absolute URLs on https://caezarr.github.io/mirror-site/
 * are mapped to the repo root, matching how GitHub Pages serves this project
 * site. External URLs are not fetched, so the check is deterministic in CI.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { XMLParser } = require('fast-xml-parser');

const ROOT = __dirname;
const SITE_URL = 'https://caezarr.github.io/mirror-site/';
const BASE_PATH = '/mirror-site/';
const PAGES = ['index.html', '404.html', 'privacy/index.html', 'support/index.html'];

let failures = 0;

/** Map a reference found in `fromFile` to a repo path, or null if external. */
function toRepoPath(ref, fromFile) {
  // MAILTO:/TEL:/DATA: (any case) and protocol-relative //host/... are not repo files.
  if (!ref || ref.startsWith('#') || /^(mailto|tel|data):/i.test(ref) || ref.startsWith('//')) {
    return null;
  }
  let p;
  if (ref.startsWith(SITE_URL)) p = ref.slice(SITE_URL.length);
  else if (/^[a-z]+:\/\//i.test(ref)) return null;
  else if (ref.startsWith(BASE_PATH)) p = ref.slice(BASE_PATH.length);
  else if (ref.startsWith('/')) return { invalid: `root-relative path outside ${BASE_PATH}` };
  else p = path.posix.join(path.posix.dirname(fromFile), ref);
  p = p.split(/[?#]/)[0];
  if (p === '' || p === '.' || p.endsWith('/')) p = path.posix.join(p, 'index.html');
  return { file: path.posix.normalize(p) };
}

function check(ref, fromFile, where, { local = false } = {}) {
  const target = toRepoPath(ref, fromFile);
  if (!target) {
    if (local) {
      failures++;
      console.error(`❌ ${fromFile}: ${where} "${ref}" is not a local site URL`);
    }
    return;
  }
  if (target.invalid) {
    failures++;
    console.error(`❌ ${fromFile}: ${where} "${ref}" is a ${target.invalid}`);
  } else if (!fs.existsSync(path.join(ROOT, target.file))) {
    failures++;
    console.error(`❌ ${fromFile}: ${where} "${ref}" -> missing ${target.file}`);
  }
}

/** Walk JSON-LD and resolve local `url`, `logo`, and `image` values. */
function checkJsonLdUrls(value, fromFile, where) {
  if (value == null) return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => checkJsonLdUrls(item, fromFile, `${where}[${i}]`));
    return;
  }
  if (typeof value !== 'object') return;
  for (const [key, nested] of Object.entries(value)) {
    const here = where ? `${where}.${key}` : key;
    if (key === 'url' || key === 'logo' || key === 'image' || key === 'contentUrl' || key === 'item' || key === 'privacyPolicy' || key === 'softwareHelp') {
      if (typeof nested === 'string') check(nested, fromFile, `JSON-LD ${here}`);
      else checkJsonLdUrls(nested, fromFile, here);
    } else if (nested && typeof nested === 'object') {
      checkJsonLdUrls(nested, fromFile, here);
    }
  }
}

for (const page of PAGES) {
  const { document } = new JSDOM(fs.readFileSync(path.join(ROOT, page), 'utf-8')).window;
  document.querySelectorAll('[href]').forEach((el) => check(el.getAttribute('href'), page, `<${el.tagName.toLowerCase()} href>`));
  document.querySelectorAll('[src]').forEach((el) => check(el.getAttribute('src'), page, `<${el.tagName.toLowerCase()} src>`));
  document.querySelectorAll('meta[property="og:image"], meta[name="twitter:image"]').forEach((el) => check(el.getAttribute('content'), page, 'meta image'));
  document.querySelectorAll('img').forEach((el) => {
    if (!el.hasAttribute('alt')) {
      failures++;
      console.error(`❌ ${page}: <img> without alt`);
    }
    if (!el.getAttribute('width') || !el.getAttribute('height')) {
      failures++;
      console.error(`❌ ${page}: <img> missing width/height`);
    }
  });
  const ids = new Set([...document.querySelectorAll('[id]')].map((el) => el.id));
  document.querySelectorAll('a[href^="#"]').forEach((el) => {
    const id = el.getAttribute('href').slice(1);
    if (id && !ids.has(id)) {
      failures++;
      console.error(`❌ ${page}: in-page link #${id} has no target`);
    }
  });
  document.querySelectorAll('script[type="application/ld+json"]').forEach((script, index) => {
    let data;
    try {
      data = JSON.parse(script.textContent);
    } catch (e) {
      failures++;
      console.error(`❌ ${page}: JSON-LD block ${index + 1} is not valid JSON: ${e.message}`);
      return;
    }
    checkJsonLdUrls(data, page, `block ${index + 1}`);
  });
}

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'site.webmanifest'), 'utf-8'));
for (const icon of manifest.icons || []) check(icon.src, 'site.webmanifest', 'icon');
check(manifest.start_url, 'site.webmanifest', 'start_url');
check(manifest.scope, 'site.webmanifest', 'scope');

const sitemapPath = path.join(ROOT, 'sitemap.xml');
if (!fs.existsSync(sitemapPath)) {
  failures++;
  console.error('❌ sitemap.xml: file not found');
} else {
  const sitemap = new XMLParser().parse(fs.readFileSync(sitemapPath, 'utf-8'));
  const entries = sitemap.urlset && sitemap.urlset.url;
  const urls = entries ? (Array.isArray(entries) ? entries : [entries]) : [];
  if (urls.length === 0) {
    failures++;
    console.error('❌ sitemap.xml: no <loc> URLs found');
  }
  for (const entry of urls) {
    const loc = entry && entry.loc != null ? String(entry.loc) : '';
    check(loc, 'sitemap.xml', '<loc>', { local: true });
  }
}

const llmsPath = path.join(ROOT, 'llms.txt');
if (!fs.existsSync(llmsPath)) {
  failures++;
  console.error('❌ llms.txt: file not found');
} else {
  const llms = fs.readFileSync(llmsPath, 'utf-8');
  const escaped = SITE_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const localUrls = llms.match(new RegExp(`${escaped}[^\\s)]*`, 'g')) || [];
  if (localUrls.length === 0) {
    failures++;
    console.error('❌ llms.txt: no local site URLs found');
  }
  for (const url of localUrls) check(url, 'llms.txt', 'local URL', { local: true });
}

if (failures) {
  console.error(`\n❌ ${failures} broken link(s) or asset(s)`);
  process.exit(1);
}
console.log(`✅ Links and assets resolve in ${PAGES.length} pages`);
