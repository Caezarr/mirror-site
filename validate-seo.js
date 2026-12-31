#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { XMLParser } = require('fast-xml-parser');

let exitCode = 0;

function error(message) {
  console.error(`❌ ${message}`);
  exitCode = 1;
}

function success(message) {
  console.log(`✅ ${message}`);
}

function validateJsonLd(filePath) {
  const html = fs.readFileSync(filePath, 'utf-8');
  const dom = new JSDOM(html);
  const document = dom.window.document;
  
  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  
  if (scripts.length === 0) {
    if (filePath.endsWith('404.html')) {
      success(`${filePath}: No JSON-LD (expected for 404 page)`);
      return;
    }
    error(`${filePath}: No JSON-LD found`);
    return;
  }
  
  const jsonLdBlocks = [];
  
  scripts.forEach((script, index) => {
    try {
      const data = JSON.parse(script.textContent);
      jsonLdBlocks.push(data);
      
      if (!data['@context']) {
        error(`${filePath} block ${index + 1}: Missing @context`);
      }
      
      if (!data['@type'] && !data['@graph']) {
        error(`${filePath} block ${index + 1}: Missing @type or @graph`);
      }
      
      checkForEmptyFields(data, filePath, index + 1);
      
      if (data['@graph']) {
        data['@graph'].forEach((item, graphIndex) => {
          if (!item['@type']) {
            error(`${filePath} block ${index + 1} graph item ${graphIndex + 1}: Missing @type`);
          }
        });
      }
      
    } catch (e) {
      error(`${filePath} block ${index + 1}: Invalid JSON: ${e.message}`);
    }
  });
  
  const types = [];
  jsonLdBlocks.forEach((block, index) => {
    if (block['@graph']) {
      block['@graph'].forEach(item => {
        if (item['@type']) types.push(item['@type']);
      });
    } else if (block['@type']) {
      types.push(block['@type']);
    }
  });
  
  const typeCounts = {};
  types.forEach(type => {
    typeCounts[type] = (typeCounts[type] || 0) + 1;
  });
  
  for (const [type, count] of Object.entries(typeCounts)) {
    if (count > 1) {
      error(`${filePath}: Duplicate @type "${type}" found ${count} times`);
    }
  }
  
  success(`${filePath}: Valid JSON-LD (${scripts.length} block(s), ${types.length} type(s))`);
}

function checkForEmptyFields(obj, filePath, blockIndex, path = '') {
  for (const [key, value] of Object.entries(obj)) {
    const currentPath = path ? `${path}.${key}` : key;
    
    if (key.startsWith('@')) continue;
    
    if (value === '' || value === null || value === undefined) {
      error(`${filePath} block ${blockIndex}: Empty field at ${currentPath}`);
    } else if (typeof value === 'string' && 
               (value.toLowerCase().includes('placeholder') || 
                value.toLowerCase().includes('todo') ||
                value.toLowerCase().includes('example'))) {
      error(`${filePath} block ${blockIndex}: Placeholder value at ${currentPath}: "${value}"`);
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      checkForEmptyFields(value, filePath, blockIndex, currentPath);
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (typeof item === 'object' && item !== null) {
          checkForEmptyFields(item, filePath, blockIndex, `${currentPath}[${index}]`);
        }
      });
    }
  }
}

function validateSitemap() {
  const sitemapPath = path.join(__dirname, 'sitemap.xml');
  
  if (!fs.existsSync(sitemapPath)) {
    error('sitemap.xml not found');
    return;
  }
  
  const xml = fs.readFileSync(sitemapPath, 'utf-8');
  const parser = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: true
  });
  
  const result = parser.parse(xml);
  
  if (!result.urlset || !result.urlset.url) {
    error('sitemap.xml: Invalid structure');
    return;
  }
  
  const urls = Array.isArray(result.urlset.url) ? result.urlset.url : [result.urlset.url];
  const now = new Date();
  
  urls.forEach(url => {
    if (!url.lastmod) {
      error(`sitemap.xml: Missing lastmod for ${url.loc}`);
      return;
    }
    
    const lastmod = url.lastmod.toString();
    
    if (lastmod === '1970-01-01' || lastmod === '2000-01-01') {
      error(`sitemap.xml: Placeholder date for ${url.loc}: ${lastmod}`);
    }
    
    const date = new Date(lastmod);
    if (isNaN(date.getTime())) {
      error(`sitemap.xml: Invalid date format for ${url.loc}: ${lastmod}`);
    } else if (date > now) {
      error(`sitemap.xml: Future date for ${url.loc}: ${lastmod}`);
    } else {
      success(`sitemap.xml: Valid lastmod for ${url.loc} (${lastmod})`);
    }
  });
}

const SITE_URL = 'https://caezarr.github.io/mirror-site/';

// Indexable pages and the public URL GitHub Pages serves them at.
const INDEXABLE_PAGES = {
  'index.html': SITE_URL,
  'privacy/index.html': `${SITE_URL}privacy/`,
  'support/index.html': `${SITE_URL}support/`
};

function readSitemapLocs() {
  const sitemapPath = path.join(__dirname, 'sitemap.xml');
  if (!fs.existsSync(sitemapPath)) return [];
  const result = new XMLParser().parse(fs.readFileSync(sitemapPath, 'utf-8'));
  const urls = result.urlset && result.urlset.url;
  if (!urls) return [];
  return (Array.isArray(urls) ? urls : [urls]).map(url => String(url.loc));
}

/**
 * Cross-checks the head of every indexable page against the sitemap:
 * one canonical pointing at the page's own URL, og:url equal to it,
 * a unique title (≤60 chars) and description (70–160 chars), WebPage
 * JSON-LD name/description matching those, and a sitemap entry for each
 * page (and no sitemap entry without a page).
 */
function validateCanonicals() {
  const sitemapLocs = readSitemapLocs();
  const seenTitles = new Map();
  const seenDescriptions = new Map();

  for (const [file, expectedUrl] of Object.entries(INDEXABLE_PAGES)) {
    const filePath = path.join(__dirname, file);
    if (!fs.existsSync(filePath)) continue; // already reported by validateJsonLd
    const { document } = new JSDOM(fs.readFileSync(filePath, 'utf-8')).window;
    let ok = true;
    const fail = (message) => { ok = false; error(`${file}: ${message}`); };

    const canonicals = document.querySelectorAll('link[rel="canonical"]');
    if (canonicals.length !== 1) {
      fail(`expected exactly 1 canonical link, found ${canonicals.length}`);
    } else if (canonicals[0].getAttribute('href') !== expectedUrl) {
      fail(`canonical "${canonicals[0].getAttribute('href')}" should be "${expectedUrl}"`);
    }

    const ogUrl = document.querySelector('meta[property="og:url"]');
    if (!ogUrl || ogUrl.getAttribute('content') !== expectedUrl) {
      fail(`og:url should be "${expectedUrl}"`);
    }

    const robots = document.querySelector('meta[name="robots"]');
    if (robots && /noindex/i.test(robots.getAttribute('content') || '')) {
      fail('indexable page is marked noindex');
    }

    const title = (document.querySelector('title')?.textContent || '').trim();
    const description = (document.querySelector('meta[name="description"]')?.getAttribute('content') || '').trim();
    if (!title) fail('missing <title>');
    if (!description) fail('missing meta description');
    if (title.length > 60) {
      fail(`<title> is ${title.length} characters; keep at or below 60 so search results do not truncate it`);
    }
    if (description.length < 70 || description.length > 160) {
      fail(`meta description is ${description.length} characters; keep 70–160 so snippets are neither thin nor truncated`);
    }
    if (title && seenTitles.has(title)) fail(`<title> duplicates ${seenTitles.get(title)}`);
    if (description && seenDescriptions.has(description)) fail(`meta description duplicates ${seenDescriptions.get(description)}`);
    seenTitles.set(title, file);
    seenDescriptions.set(description, file);

    const page = jsonLdItems(filePath).find((item) => item['@type'] === 'WebPage');
    if (!page) {
      fail('WebPage JSON-LD missing');
    } else {
      if ((page.name || '').toString().trim() !== title) {
        fail(`WebPage JSON-LD name "${page.name || ''}" should match <title>`);
      }
      if ((page.description || '').toString().trim() !== description) {
        fail('WebPage JSON-LD description should match meta description');
      }
    }

    if (!sitemapLocs.includes(expectedUrl)) fail(`${expectedUrl} is missing from sitemap.xml`);

    if (ok) success(`${file}: canonical, og:url, title and description consistent`);
  }

  const knownUrls = new Set(Object.values(INDEXABLE_PAGES));
  for (const loc of sitemapLocs) {
    if (!knownUrls.has(loc)) error(`sitemap.xml: ${loc} does not match any indexable page`);
  }
}

const OG_IMAGE_URL = `${SITE_URL}og.png`;
const ALL_PAGES = [...Object.keys(INDEXABLE_PAGES), '404.html'];

function metaContent(document, selector) {
  const el = document.querySelector(selector);
  return (el && el.getAttribute('content') || '').trim();
}

/**
 * Unfurlers copy og:title / twitter:title independently of <title>. If they
 * drift, search results and share cards disagree. Indexable pages also need
 * twitter:creator so cards on privacy/support attribute the same account as home.
 */
function validateSocialText() {
  for (const file of ALL_PAGES) {
    const filePath = path.join(__dirname, file);
    if (!fs.existsSync(filePath)) continue;
    const { document } = new JSDOM(fs.readFileSync(filePath, 'utf-8')).window;
    let ok = true;
    const fail = (message) => { ok = false; error(`${file}: ${message}`); };

    const title = (document.querySelector('title')?.textContent || '').trim();
    const description = metaContent(document, 'meta[name="description"]');
    if (metaContent(document, 'meta[property="og:title"]') !== title) {
      fail('og:title must match <title>');
    }
    if (metaContent(document, 'meta[name="twitter:title"]') !== title) {
      fail('twitter:title must match <title>');
    }
    if (metaContent(document, 'meta[property="og:description"]') !== description) {
      fail('og:description must match meta description');
    }
    if (metaContent(document, 'meta[name="twitter:description"]') !== description) {
      fail('twitter:description must match meta description');
    }

    if (Object.prototype.hasOwnProperty.call(INDEXABLE_PAGES, file)) {
      if (metaContent(document, 'meta[name="twitter:creator"]') !== '@the__caezar') {
        fail('twitter:creator should be "@the__caezar"');
      }
    }

    if (ok) success(`${file}: title and description match OG/Twitter cards`);
  }
}

/**
 * Share cards need an absolute https image URL plus the real pixel size of
 * og.png (1200×630). Relative paths get dropped by crawlers; missing
 * width/height makes some unfurlers guess a tiny thumbnail.
 */
function validateSocialImages() {
  for (const file of ALL_PAGES) {
    const filePath = path.join(__dirname, file);
    if (!fs.existsSync(filePath)) continue;
    const { document } = new JSDOM(fs.readFileSync(filePath, 'utf-8')).window;
    let ok = true;
    const fail = (message) => { ok = false; error(`${file}: ${message}`); };

    const ogImage = metaContent(document, 'meta[property="og:image"]');
    const twitterImage = metaContent(document, 'meta[name="twitter:image"]');
    if (!/^https:\/\//i.test(ogImage)) {
      fail(`og:image must be an absolute https URL, got "${ogImage}"`);
    } else if (ogImage !== OG_IMAGE_URL) {
      fail(`og:image "${ogImage}" should be "${OG_IMAGE_URL}"`);
    }
    if (!/^https:\/\//i.test(twitterImage)) {
      fail(`twitter:image must be an absolute https URL, got "${twitterImage}"`);
    } else if (twitterImage !== OG_IMAGE_URL) {
      fail(`twitter:image "${twitterImage}" should be "${OG_IMAGE_URL}"`);
    }

    const width = metaContent(document, 'meta[property="og:image:width"]');
    const height = metaContent(document, 'meta[property="og:image:height"]');
    if (width !== '1200') fail(`og:image:width should be "1200", got "${width}"`);
    if (height !== '630') fail(`og:image:height should be "630", got "${height}"`);

    if (!metaContent(document, 'meta[property="og:image:alt"]')) fail('missing og:image:alt');
    if (!metaContent(document, 'meta[name="twitter:image:alt"]')) fail('missing twitter:image:alt');
    if (!metaContent(document, 'meta[name="twitter:card"]')) fail('missing twitter:card');

    if (ok) success(`${file}: OG/Twitter image is absolute https with 1200×630`);
  }
}

/**
 * Single-language site: html[lang] plus og:locale. hreflang is omitted on
 * purpose — Google only needs it when there are alternate language URLs.
 */
function validateLang() {
  for (const file of ALL_PAGES) {
    const filePath = path.join(__dirname, file);
    if (!fs.existsSync(filePath)) continue;
    const { document } = new JSDOM(fs.readFileSync(filePath, 'utf-8')).window;
    let ok = true;
    const fail = (message) => { ok = false; error(`${file}: ${message}`); };

    const lang = (document.documentElement.getAttribute('lang') || '').trim();
    if (lang !== 'en') fail(`html lang should be "en", got "${lang}"`);

    const locale = metaContent(document, 'meta[property="og:locale"]');
    if (locale !== 'en_US') fail(`og:locale should be "en_US", got "${locale}"`);

    if (ok) success(`${file}: html lang=en and og:locale=en_US`);
  }
}

/**
 * Every page, including the 404 document GitHub Pages serves for unknown
 * paths, must expose a skip link to main and the same primary nav so
 * keyboard and screen-reader users can leave an error page.
 */
function validateSkipLinks() {
  for (const file of ALL_PAGES) {
    const filePath = path.join(__dirname, file);
    if (!fs.existsSync(filePath)) continue;
    const { document } = new JSDOM(fs.readFileSync(filePath, 'utf-8')).window;
    let ok = true;
    const fail = (message) => { ok = false; error(`${file}: ${message}`); };

    const skip = document.querySelector('a.skip-link');
    if (!skip) {
      fail('missing skip link');
    } else if (skip.getAttribute('href') !== '#main') {
      fail(`skip link href "${skip.getAttribute('href')}" should be "#main"`);
    }

    if (!document.querySelector('main#main')) fail('missing <main id="main">');
    if (!document.querySelector('header.site-header')) fail('missing site header');
    if (!document.querySelector('nav[aria-label="Primary"]')) {
      fail('missing primary navigation');
    }

    if (ok) success(`${file}: skip link and primary nav present`);
  }
}

/**
 * Lighthouse flags tap targets under 48×48 CSS pixels. Header/footer
 * nav links and the brand mark are text-sized without padding, so the
 * stylesheet must give them a 48px min-height.
 */
function validateTapTargets() {
  const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf-8');
  const rules = [
    { name: 'nav a', pattern: /nav a\s*\{[^}]*min-height:\s*48px/ },
    { name: '.brand', pattern: /\.brand\s*\{[^}]*min-height:\s*48px/ },
    { name: '.text-link', pattern: /\.text-link\s*\{[^}]*min-height:\s*48px/ }
  ];
  let ok = true;
  for (const rule of rules) {
    if (!rule.pattern.test(css)) {
      ok = false;
      error(`styles.css: ${rule.name} needs min-height 48px for tap targets`);
    }
  }
  if (ok) success('styles.css: brand, nav links, and text-link have 48px tap targets');
}

/**
 * robots.txt must advertise the same sitemap this repo ships, and must not
 * Disallow the indexable URLs listed in that sitemap.
 */
function validateRobotsTxt() {
  const robotsPath = path.join(__dirname, 'robots.txt');
  if (!fs.existsSync(robotsPath)) {
    error('robots.txt not found');
    return;
  }

  const lines = fs.readFileSync(robotsPath, 'utf-8').split(/\r?\n/).map((line) => line.trim());
  const sitemapLocs = lines
    .filter((line) => /^sitemap:/i.test(line))
    .map((line) => line.replace(/^sitemap:\s*/i, '').trim());
  const expectedSitemap = `${SITE_URL}sitemap.xml`;

  if (sitemapLocs.length !== 1) {
    error(`robots.txt: expected exactly 1 Sitemap directive, found ${sitemapLocs.length}`);
  } else if (sitemapLocs[0] !== expectedSitemap) {
    error(`robots.txt: Sitemap "${sitemapLocs[0]}" should be "${expectedSitemap}"`);
  } else {
    success(`robots.txt: Sitemap points at ${expectedSitemap}`);
  }

  const disallowPaths = lines
    .filter((line) => /^disallow:/i.test(line))
    .map((line) => line.replace(/^disallow:\s*/i, '').trim());

  for (const blocked of disallowPaths) {
    if (blocked === '/' || blocked === '') {
      error(`robots.txt: Disallow "${blocked || '/'}" blocks the whole site`);
    }
    for (const pageUrl of Object.values(INDEXABLE_PAGES)) {
      const sitePath = new URL(pageUrl).pathname;
      if (blocked === sitePath || (blocked !== '/' && sitePath.startsWith(blocked))) {
        error(`robots.txt: Disallow "${blocked}" would hide ${pageUrl}`);
      }
    }
  }
}

/**
 * One h1 per page, not buried in complementary/navigation landmarks, and
 * heading ranks that increase by at most one so the outline is usable.
 */
function validateHeadings() {
  for (const file of ALL_PAGES) {
    const filePath = path.join(__dirname, file);
    if (!fs.existsSync(filePath)) continue;
    const { document } = new JSDOM(fs.readFileSync(filePath, 'utf-8')).window;
    let ok = true;
    const fail = (message) => { ok = false; error(`${file}: ${message}`); };

    const headings = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')];
    const h1s = headings.filter((el) => el.tagName === 'H1');
    if (h1s.length !== 1) {
      fail(`expected exactly 1 h1, found ${h1s.length}`);
    } else if (h1s[0].closest('aside, nav, footer')) {
      fail('h1 must not be inside aside, nav, or footer');
    }

    let prev = 0;
    for (const heading of headings) {
      const level = Number(heading.tagName[1]);
      if (prev === 0 && level !== 1) {
        fail(`first heading is ${heading.tagName}, expected H1`);
      } else if (prev && level > prev + 1) {
        fail(`heading jumps from h${prev} to h${level}`);
      }
      prev = level;
    }

    if (ok) success(`${file}: one h1 and sequential heading order`);
  }
}

const SOFTWARE_ID = `${SITE_URL}#software`;
const WEBSITE_ID = `${SITE_URL}#website`;
const WEBPAGE_ID = `${SITE_URL}#webpage`;
const ORGANIZATION_ID = `${SITE_URL}#organization`;
const PRIMARY_IMAGE_ID = `${SITE_URL}#primaryimage`;
const LOGO_IMAGE_URL = `${SITE_URL}logo.png`;
const LOGO_SIZE = 512;
const PRIVACY_URL = `${SITE_URL}privacy/`;
const SUPPORT_URL = `${SITE_URL}support/`;
const PRIVACY_WEBPAGE_ID = `${PRIVACY_URL}#webpage`;
const SUPPORT_WEBPAGE_ID = `${SUPPORT_URL}#webpage`;
const PRIVACY_BREADCRUMB_ID = `${PRIVACY_URL}#breadcrumb`;
const SUPPORT_BREADCRUMB_ID = `${SUPPORT_URL}#breadcrumb`;

function jsonLdBlocks(filePath) {
  const { document } = new JSDOM(fs.readFileSync(filePath, 'utf-8')).window;
  return [...document.querySelectorAll('script[type="application/ld+json"]')].map((script) => JSON.parse(script.textContent));
}

function jsonLdItems(filePath) {
  const items = [];
  for (const block of jsonLdBlocks(filePath)) {
    if (block['@graph']) items.push(...block['@graph']);
    else items.push(block);
  }
  return items;
}

/**
 * featureList is taken from the homepage principle headings. Privacy and
 * support WebPage nodes point at the SoftwareApplication @id, and the
 * privacy datePublished matches the visible effective date.
 */
function validateStructuredDataLinks() {
  const homePath = path.join(__dirname, 'index.html');
  const { document: home } = new JSDOM(fs.readFileSync(homePath, 'utf-8')).window;
  const app = jsonLdItems(homePath).find((item) => item['@type'] === 'SoftwareApplication');
  if (!app) {
    error('index.html: SoftwareApplication JSON-LD missing');
    return;
  }

  let ok = true;
  if (app.inLanguage !== 'en') {
    ok = false;
    error(`index.html: SoftwareApplication inLanguage should be "en", got "${app.inLanguage || ''}"`);
  }
  if (!Array.isArray(app.featureList) || app.featureList.length === 0) {
    ok = false;
    error('index.html: SoftwareApplication is missing featureList');
  } else {
    const headings = [...home.querySelectorAll('.cards h3')].map((el) => el.textContent.trim());
    for (const name of headings) {
      if (!app.featureList.includes(name)) {
        ok = false;
        error(`index.html: featureList missing on-page principle "${name}"`);
      }
    }
  }
  if (ok) success('index.html: SoftwareApplication featureList matches principle headings');

  const subpages = {
    'privacy/index.html': (doc, page) => {
      const published = (doc.querySelector('time[datetime]')?.getAttribute('datetime') || '').trim();
      if (!published) {
        error('privacy/index.html: missing time[datetime] for the policy effective date');
        return;
      }
      if (page.datePublished !== published) {
        error(`privacy/index.html: WebPage datePublished "${page.datePublished || ''}" should be "${published}"`);
      } else {
        success('privacy/index.html: WebPage datePublished matches the effective date');
      }
    }
  };

  for (const file of ['privacy/index.html', 'support/index.html']) {
    const filePath = path.join(__dirname, file);
    const page = jsonLdItems(filePath).find((item) => item['@type'] === 'WebPage');
    if (!page) {
      error(`${file}: WebPage JSON-LD missing`);
      continue;
    }
    const aboutId = page.about && page.about['@id'];
    if (aboutId !== SOFTWARE_ID) {
      error(`${file}: WebPage about @id should be "${SOFTWARE_ID}"`);
    } else {
      success(`${file}: WebPage about points at SoftwareApplication`);
    }
    if (subpages[file]) {
      const { document } = new JSDOM(fs.readFileSync(filePath, 'utf-8')).window;
      subpages[file](document, page);
    }
  }
}

/**
 * Privacy and support are already WebPage nodes that point at #website and
 * #software. The homepage document was only SoftwareApplication + WebSite,
 * so crawlers had no WebPage whose mainEntity is the app, and og.png was a
 * bare URL without width, height, or caption.
 */
function validateHomePageGraph() {
  const filePath = path.join(__dirname, 'index.html');
  const items = jsonLdItems(filePath);
  const page = items.find((item) => item['@type'] === 'WebPage');
  const image = items.find((item) => item['@type'] === 'ImageObject');
  const app = items.find((item) => item['@type'] === 'SoftwareApplication');
  const site = items.find((item) => item['@type'] === 'WebSite');
  let ok = true;
  const fail = (message) => { ok = false; error(message); };

  if (!page) {
    fail('index.html: homepage is missing WebPage JSON-LD');
  } else {
    if (page['@id'] !== WEBPAGE_ID) fail(`index.html: WebPage @id should be "${WEBPAGE_ID}"`);
    if (page.url !== SITE_URL) fail(`index.html: WebPage url should be "${SITE_URL}"`);
    if ((page.mainEntity && page.mainEntity['@id']) !== SOFTWARE_ID) {
      fail(`index.html: WebPage mainEntity @id should be "${SOFTWARE_ID}"`);
    }
    if ((page.about && page.about['@id']) !== SOFTWARE_ID) {
      fail(`index.html: WebPage about @id should be "${SOFTWARE_ID}"`);
    }
    if ((page.isPartOf && page.isPartOf['@id']) !== WEBSITE_ID) {
      fail(`index.html: WebPage isPartOf @id should be "${WEBSITE_ID}"`);
    }
    if ((page.primaryImageOfPage && page.primaryImageOfPage['@id']) !== PRIMARY_IMAGE_ID) {
      fail(`index.html: WebPage primaryImageOfPage @id should be "${PRIMARY_IMAGE_ID}"`);
    }
  }

  if (!image) {
    fail('index.html: homepage is missing ImageObject JSON-LD for og.png');
  } else {
    if (image['@id'] !== PRIMARY_IMAGE_ID) fail(`index.html: ImageObject @id should be "${PRIMARY_IMAGE_ID}"`);
    if ((image.url || image.contentUrl) !== OG_IMAGE_URL) {
      fail(`index.html: ImageObject url should be "${OG_IMAGE_URL}"`);
    }
    if (Number(image.width) !== 1200) fail(`index.html: ImageObject width should be 1200, got "${image.width}"`);
    if (Number(image.height) !== 630) fail(`index.html: ImageObject height should be 630, got "${image.height}"`);
    if (!(image.caption || '').toString().trim()) fail('index.html: ImageObject is missing caption');
  }

  const appImageId = app && app.image && typeof app.image === 'object' ? app.image['@id'] : '';
  if (appImageId !== PRIMARY_IMAGE_ID) {
    fail(`index.html: SoftwareApplication.image should reference "${PRIMARY_IMAGE_ID}"`);
  }

  if (site && !(site.description || '').toString().trim()) {
    fail('index.html: WebSite JSON-LD is missing description');
  }

  if (ok) success('index.html: WebPage mainEntity and ImageObject 1200×630 are consistent');
}

/**
 * Google's Organization logo guidelines require a crawlable image at least
 * 112×112px that represents the brand, not a 1200×630 share card. The logo
 * is nested on Organization so it does not duplicate the og.png ImageObject
 * at @graph level.
 */
function validateOrganizationLogo() {
  const filePath = path.join(__dirname, 'index.html');
  const org = jsonLdItems(filePath).find((item) => item['@type'] === 'Organization');
  if (!org) {
    error('index.html: Organization JSON-LD missing');
    return;
  }

  const logo = org.logo;
  if (!logo || typeof logo === 'string') {
    error('index.html: Organization.logo must be an ImageObject, not a URL string');
    return;
  }
  if (logo['@type'] !== 'ImageObject') {
    error('index.html: Organization.logo @type should be ImageObject');
    return;
  }

  let ok = true;
  const logoUrl = logo.url || logo.contentUrl || '';
  if (logoUrl !== LOGO_IMAGE_URL) {
    ok = false;
    error(`index.html: Organization.logo url should be "${LOGO_IMAGE_URL}"`);
  }
  if (/og\.png$/i.test(logoUrl)) {
    ok = false;
    error('index.html: Organization.logo must not use the OG share image');
  }
  const width = Number(logo.width);
  const height = Number(logo.height);
  if (width !== LOGO_SIZE) {
    ok = false;
    error(`index.html: Organization.logo width should be ${LOGO_SIZE}, got "${logo.width}"`);
  }
  if (height !== LOGO_SIZE) {
    ok = false;
    error(`index.html: Organization.logo height should be ${LOGO_SIZE}, got "${logo.height}"`);
  }
  if (width !== height) {
    ok = false;
    error(`index.html: Organization.logo must be square, got ${width}×${height}`);
  }
  if (width < 112 || height < 112) {
    ok = false;
    error(`index.html: Organization.logo must be at least 112×112px, got ${width}×${height}`);
  }

  if (ok) success(`index.html: Organization.logo is a ${LOGO_SIZE}×${LOGO_SIZE} ImageObject`);
}

/**
 * Crawlers treat disconnected JSON-LD nodes as separate documents.
 * Organization.privacyPolicy and SoftwareApplication.softwareHelp must
 * point at the real pages; those pages need stable @id values, a
 * publisher, and a breadcrumb @id that matches their BreadcrumbList.
 */
function validateGraphCrossLinks() {
  const homePath = path.join(__dirname, 'index.html');
  const org = jsonLdItems(homePath).find((item) => item['@type'] === 'Organization');
  const app = jsonLdItems(homePath).find((item) => item['@type'] === 'SoftwareApplication');

  if (!org || org.privacyPolicy !== PRIVACY_URL) {
    error(`index.html: Organization.privacyPolicy should be "${PRIVACY_URL}"`);
  } else {
    success('index.html: Organization.privacyPolicy points at the privacy page');
  }

  const help = app && (typeof app.softwareHelp === 'string'
    ? app.softwareHelp
    : app.softwareHelp && app.softwareHelp.url);
  if (help !== SUPPORT_URL) {
    error(`index.html: SoftwareApplication.softwareHelp should be "${SUPPORT_URL}"`);
  } else {
    success('index.html: SoftwareApplication.softwareHelp points at the support page');
  }

  const pages = {
    'privacy/index.html': { pageId: PRIVACY_WEBPAGE_ID, crumbId: PRIVACY_BREADCRUMB_ID },
    'support/index.html': { pageId: SUPPORT_WEBPAGE_ID, crumbId: SUPPORT_BREADCRUMB_ID }
  };

  for (const [file, expected] of Object.entries(pages)) {
    const items = jsonLdItems(path.join(__dirname, file));
    const page = items.find((item) => item['@type'] === 'WebPage');
    const crumbs = items.find((item) => item['@type'] === 'BreadcrumbList');
    let ok = true;
    const fail = (message) => { ok = false; error(`${file}: ${message}`); };

    if (!page) {
      fail('WebPage JSON-LD missing');
      continue;
    }
    if (page['@id'] !== expected.pageId) fail(`WebPage @id should be "${expected.pageId}"`);
    if ((page.breadcrumb && page.breadcrumb['@id']) !== expected.crumbId) {
      fail(`WebPage breadcrumb @id should be "${expected.crumbId}"`);
    }
    if ((page.publisher && page.publisher['@id']) !== ORGANIZATION_ID) {
      fail(`WebPage publisher @id should be "${ORGANIZATION_ID}"`);
    }
    if (!crumbs) {
      fail('BreadcrumbList JSON-LD missing');
    } else if (crumbs['@id'] !== expected.crumbId) {
      fail(`BreadcrumbList @id should be "${expected.crumbId}"`);
    }

    if (ok) success(`${file}: WebPage @id, publisher, and breadcrumb are linked`);
  }
}

/**
 * Google Search recommends a square raster favicon larger than 48×48 in
 * addition to SVG. Every page (including 404) must expose the 512×512 PNG
 * as rel=icon and apple-touch-icon, and the manifest must list it.
 */
function validateFavicon() {
  const expectedHref = {
    'index.html': './logo.png',
    'privacy/index.html': '../logo.png',
    'support/index.html': '../logo.png',
    '404.html': '/mirror-site/logo.png'
  };

  for (const file of ALL_PAGES) {
    const filePath = path.join(__dirname, file);
    if (!fs.existsSync(filePath)) continue;
    const { document } = new JSDOM(fs.readFileSync(filePath, 'utf-8')).window;
    let ok = true;
    const fail = (message) => { ok = false; error(`${file}: ${message}`); };
    const href = expectedHref[file];

    const png = document.querySelector('link[rel="icon"][type="image/png"]');
    if (!png) {
      fail('missing PNG favicon link');
    } else {
      if (png.getAttribute('href') !== href) {
        fail(`PNG favicon href "${png.getAttribute('href')}" should be "${href}"`);
      }
      const sizes = (png.getAttribute('sizes') || '').trim();
      const match = /^(\d+)x(\d+)$/.exec(sizes);
      if (!match) {
        fail(`PNG favicon sizes should be like "512x512", got "${sizes}"`);
      } else {
        const width = Number(match[1]);
        const height = Number(match[2]);
        if (width !== height) fail(`PNG favicon must be square, got ${sizes}`);
        if (width < 48) fail(`PNG favicon should be larger than 48×48, got ${sizes}`);
      }
    }

    const apple = document.querySelector('link[rel="apple-touch-icon"]');
    if (!apple) {
      fail('missing apple-touch-icon');
    } else if (apple.getAttribute('href') !== href) {
      fail(`apple-touch-icon href "${apple.getAttribute('href')}" should be "${href}"`);
    }

    if (ok) success(`${file}: PNG favicon and apple-touch-icon point at logo.png`);
  }

  const manifestPath = path.join(__dirname, 'site.webmanifest');
  if (!fs.existsSync(manifestPath)) {
    error('site.webmanifest not found');
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  const pngIcon = (manifest.icons || []).find((icon) => icon.type === 'image/png');
  if (!pngIcon) {
    error('site.webmanifest: missing image/png icon');
  } else if (pngIcon.src !== './logo.png') {
    error(`site.webmanifest: PNG icon src "${pngIcon.src}" should be "./logo.png"`);
  } else if (pngIcon.sizes !== '512x512') {
    error(`site.webmanifest: PNG icon sizes should be "512x512", got "${pngIcon.sizes}"`);
  } else {
    success('site.webmanifest: PNG icon is 512×512 logo.png');
  }
}

/**
 * Google's SoftwareApplication rich result requires Offer.price when an
 * Offer is present. Pricing is not decided, so the app node must omit
 * offers entirely rather than ship an incomplete or invented price.
 */
function validateNoOffer() {
  const filePath = path.join(__dirname, 'index.html');
  const { document } = new JSDOM(fs.readFileSync(filePath, 'utf-8')).window;
  const scripts = document.querySelectorAll('script[type="application/ld+json"]');
  let sawApp = false;
  let ok = true;

  const visit = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      obj.forEach(visit);
      return;
    }
    const types = [].concat(obj['@type'] || []);
    if (types.includes('SoftwareApplication')) {
      sawApp = true;
      if (Object.prototype.hasOwnProperty.call(obj, 'offers')) {
        ok = false;
        error('index.html: SoftwareApplication must not declare offers; pricing is not decided');
      }
    }
    if (types.includes('Offer')) {
      ok = false;
      error('index.html: JSON-LD must not include an Offer (pricing is not decided)');
    }
    if (obj['@graph']) visit(obj['@graph']);
    for (const [key, value] of Object.entries(obj)) {
      if (key.startsWith('@')) continue;
      if (value && typeof value === 'object') visit(value);
    }
  };

  scripts.forEach((script) => visit(JSON.parse(script.textContent)));
  if (!sawApp) {
    error('index.html: SoftwareApplication JSON-LD missing');
    return;
  }
  if (ok) success('index.html: SoftwareApplication has no Offer or price');
}

const THEME_COLOR_LIGHT = '#f5f2eb';
const THEME_COLOR_DARK = '#161713';

/**
 * Browser chrome (and the web manifest) must use the same paper colors as
 * styles.css. A mismatch shows a flash of the wrong toolbar color.
 */
function validateThemeColor() {
  const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf-8');
  if (!/:root\s*\{[^}]*--paper:\s*#f5f2eb/i.test(css)) {
    error(`styles.css: light --paper should be ${THEME_COLOR_LIGHT}`);
  }
  if (!/@media \(prefers-color-scheme:\s*dark\)[\s\S]*--paper:\s*#161713/i.test(css)) {
    error(`styles.css: dark --paper should be ${THEME_COLOR_DARK}`);
  }

  for (const file of ALL_PAGES) {
    const filePath = path.join(__dirname, file);
    if (!fs.existsSync(filePath)) continue;
    const { document } = new JSDOM(fs.readFileSync(filePath, 'utf-8')).window;
    let ok = true;
    const fail = (message) => { ok = false; error(`${file}: ${message}`); };
    const byMedia = {};
    document.querySelectorAll('meta[name="theme-color"]').forEach((tag) => {
      byMedia[(tag.getAttribute('media') || '').trim()] = (tag.getAttribute('content') || '').trim();
    });
    if (byMedia['(prefers-color-scheme: light)'] !== THEME_COLOR_LIGHT) {
      fail(`light theme-color should be "${THEME_COLOR_LIGHT}"`);
    }
    if (byMedia['(prefers-color-scheme: dark)'] !== THEME_COLOR_DARK) {
      fail(`dark theme-color should be "${THEME_COLOR_DARK}"`);
    }
    if (ok) success(`${file}: theme-color matches page paper colors`);
  }

  const manifestPath = path.join(__dirname, 'site.webmanifest');
  if (!fs.existsSync(manifestPath)) {
    error('site.webmanifest not found');
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  if (manifest.background_color !== THEME_COLOR_LIGHT) {
    error(`site.webmanifest: background_color should be "${THEME_COLOR_LIGHT}"`);
  } else if (manifest.theme_color !== THEME_COLOR_DARK) {
    error(`site.webmanifest: theme_color should be "${THEME_COLOR_DARK}"`);
  } else {
    success('site.webmanifest: background and theme colors match page paper');
  }
}

function validate404() {
  const html404 = fs.readFileSync(path.join(__dirname, '404.html'), 'utf-8');
  const dom = new JSDOM(html404);
  const document = dom.window.document;
  
  const robotsMeta = document.querySelector('meta[name="robots"]');
  
  if (!robotsMeta) {
    error('404.html: Missing robots meta tag');
    return;
  }
  
  const content = (robotsMeta.getAttribute('content') || '').toLowerCase();
  if (!content.includes('noindex')) {
    error('404.html: robots meta tag does not include "noindex"');
  } else if (!/\bfollow\b/.test(content) || /\bnofollow\b/.test(content)) {
    error('404.html: robots meta should be "noindex, follow" so crawlers still follow links home');
  } else {
    success('404.html: Has noindex, follow robots meta tag');
  }
}

console.log('\n🔍 Validating SEO elements...\n');

const htmlFiles = [
  'index.html',
  'privacy/index.html',
  'support/index.html',
  '404.html'
];

htmlFiles.forEach(file => {
  const filePath = path.join(__dirname, file);
  if (fs.existsSync(filePath)) {
    validateJsonLd(filePath);
  } else {
    error(`${file}: File not found`);
  }
});

console.log('');
validateSitemap();

console.log('');
validateRobotsTxt();

console.log('');
validateCanonicals();

console.log('');
validateSocialText();

console.log('');
validateSocialImages();

console.log('');
validateLang();

console.log('');
validateSkipLinks();

console.log('');
validateTapTargets();

console.log('');
validateHeadings();

console.log('');
validateStructuredDataLinks();

console.log('');
validateHomePageGraph();

console.log('');
validateOrganizationLogo();

console.log('');
validateGraphCrossLinks();

console.log('');
validateFavicon();

console.log('');
validateNoOffer();

console.log('');
validateThemeColor();

console.log('');
validate404();

console.log('');

if (exitCode === 0) {
  console.log('✅ All SEO validation checks passed!\n');
} else {
  console.log('❌ SEO validation failed. Please fix the issues above.\n');
}

process.exit(exitCode);
