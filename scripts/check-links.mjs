#!/usr/bin/env node
// Site-wide link and anchor checker.
//
// Scans every HTML page in public/ and reports:
//   - placeholder links (href="#", href="", javascript:void(0), "TODO" etc.)
//   - same-page anchors (#section) that point at an id that does not exist
//   - cross-page anchors (/services#gutters) whose target page lacks that id
//   - internal links/assets (href/src/srcset) that resolve to no file or
//     _redirects rule
//   - duplicate ids on a page (an anchor to a duplicated id is ambiguous)
//   - leftover placeholder text (lorem ipsum, TODO, [placeholder], XXX-XXXX)
//
// Usage: node scripts/check-links.mjs [--strict]
// Without --strict it always exits 0 so it can run as a report in the build.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const strict = process.argv.includes('--strict');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.html')) out.push(p);
  }
  return out;
}

const decode = (s) =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// Strip <script>/<style>/comments so ids and hrefs inside JS strings or
// commented-out markup are not mistaken for real markup.
const stripNonMarkup = (html) =>
  html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

const pages = walk(root);
const pageInfo = new Map(); // url path -> { file, ids:Set }

function urlForFile(file) {
  let rel = '/' + relative(root, file).split('\\').join('/');
  rel = rel.replace(/\.html$/, '');
  if (rel.endsWith('/index')) rel = rel.slice(0, -'index'.length) || '/';
  return rel;
}

for (const file of pages) {
  const html = stripNonMarkup(readFileSync(file, 'utf8'));
  const ids = new Map();
  for (const m of html.matchAll(/\s(?:id|name)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'>]+))/gi)) {
    m[1] = m[1] ?? m[2] ?? m[3];
    const tagStart = html.lastIndexOf('<', m.index);
    const tag = html.slice(tagStart, m.index + 1);
    // name= only counts as an anchor on <a name="...">
    if (/^\s*name/i.test(m[0].trimStart()) && !/^<a\b/i.test(tag)) continue;
    if (/^\s*id/i.test(m[0].trimStart())) ids.set(m[1], (ids.get(m[1]) || 0) + 1);
    else if (!ids.has(m[1])) ids.set(m[1], 1);
  }
  pageInfo.set(urlForFile(file), { file, html, ids });
}

// _redirects sources (simple prefix/splat match)
const redirectRules = [];
const redirectsFile = join(root, '_redirects');
if (existsSync(redirectsFile)) {
  for (const line of readFileSync(redirectsFile, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    redirectRules.push(t.split(/\s+/)[0]);
  }
}
// netlify.toml [[redirects]] from = "..."
const toml = join(root, '..', 'netlify.toml');
if (existsSync(toml)) {
  for (const m of readFileSync(toml, 'utf8').matchAll(/^\s*from\s*=\s*"([^"]+)"/gm)) redirectRules.push(m[1]);
}
const redirectMatches = (path) =>
  redirectRules.some((from) => {
    const re = new RegExp(
      '^' + from.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*|\*/g, '.*').replace(/:[A-Za-z]+/g, '[^/]+') + '/?$'
    );
    return re.test(path);
  });

function resolvePage(path) {
  const clean = path.replace(/\/+$/, '') || '/';
  const candidates = [clean, clean.replace(/\.html$/, ''), clean === '/' ? '/' : clean + '/'];
  for (const c of candidates) if (pageInfo.has(c)) return pageInfo.get(c);
  return null;
}

function fileExists(path) {
  const p = join(root, decodeURIComponent(path));
  if (existsSync(p) && statSync(p).isFile()) return true;
  if (existsSync(p + '.html')) return true;
  if (existsSync(join(p, 'index.html'))) return true;
  return false;
}

const problems = {
  placeholder: [],
  missingAnchor: [],
  missingCrossAnchor: [],
  brokenInternal: [],
  duplicateId: [],
  placeholderText: [],
};

const PLACEHOLDER_HREF = /^(#|javascript:\s*(void\(0\)|;)?|todo|tbd|placeholder|url|link|\$\{.*\}|\{\{.*\}\})$/i;
const PLACEHOLDER_TEXT = [
  /lorem ipsum/i,
  /\[(?:placeholder|insert[^\]]*|your [^\]]*|todo)\]/i,
  /\bTODO\b|\bFIXME\b|\bTBD\b/,
  /\b(?:555)[-.\s]\d{3}[-.\s]?\d{4}\b|\(?XXX\)?[-.\s]XXX[-.\s]XXXX/i,
  /example\.com/i,
];

for (const [url, { file, html, ids }] of pageInfo) {
  const where = relative(join(root, '..'), file);

  for (const [id, count] of ids) if (count > 1) problems.duplicateId.push(`${where}: id="${id}" appears ${count} times`);

  // Visible text only, for placeholder copy.
  const text = decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
  for (const re of PLACEHOLDER_TEXT) {
    const m = text.match(re);
    if (m) {
      const i = m.index;
      problems.placeholderText.push(`${where}: "…${text.slice(Math.max(0, i - 40), i + 40).trim()}…"`);
    }
  }

  const refs = [];
  for (const m of html.matchAll(/<(a|link|area|img|source|script|iframe|form|use)\b([^>]*)>/gi)) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    for (const am of attrs.matchAll(/\s(href|src|action|srcset|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
      const attr = am[1].toLowerCase();
      const raw = decode((am[2] ?? am[3] ?? am[4] ?? '').trim());
      if (attr === 'srcset') {
        for (const part of raw.split(',')) {
          const u = part.trim().split(/\s+/)[0];
          if (u) refs.push({ tag, attr, value: u });
        }
      } else refs.push({ tag, attr, value: raw });
    }
    if (tag === 'a' && !/\shref\s*=/i.test(attrs) && !/\s(id|name)\s*=/i.test(attrs)) {
      problems.placeholder.push(`${where}: <a${attrs.slice(0, 80)}> has no href`);
    }
  }

  for (const { tag, attr, value } of refs) {
    if (tag === 'form' && value === '') continue; // empty action posts to self (Netlify Forms)
    if (PLACEHOLDER_HREF.test(value) || value === '') {
      problems.placeholder.push(`${where}: <${tag} ${attr}="${value}">`);
      continue;
    }
    if (/^(https?:|mailto:|tel:|sms:|data:|blob:|\/\/)/i.test(value)) continue;
    if (value.startsWith('/.netlify/')) continue; // platform endpoints (images, functions)
    if (value.startsWith('/api/')) continue; // served by functions

    const [beforeHash, hash] = value.split('#');
    const pathOnly = beforeHash.split('?')[0];

    if (pathOnly === '') {
      // same-page anchor
      if (hash && !ids.has(decodeURIComponent(hash)) && hash !== 'top') {
        problems.missingAnchor.push(`${where}: href="#${hash}" — no element with id="${hash}" on this page`);
      }
      continue;
    }

    const abs = pathOnly.startsWith('/') ? pathOnly : posix.join(posix.dirname(url.endsWith('/') ? url + 'x' : url), pathOnly);
    const target = resolvePage(abs);

    if (!target && !fileExists(abs) && !redirectMatches(abs)) {
      problems.brokenInternal.push(`${where}: <${tag} ${attr}="${value}"> — nothing at ${abs}`);
      continue;
    }
    if (hash && target && !target.ids.has(decodeURIComponent(hash)) && hash !== 'top') {
      problems.missingCrossAnchor.push(
        `${where}: href="${value}" — ${relative(join(root, '..'), target.file)} has no id="${hash}"`
      );
    }
  }
}

const sections = [
  ['Placeholder / empty links', problems.placeholder],
  ['Same-page anchors with no matching id', problems.missingAnchor],
  ['Links to another page whose #anchor does not exist', problems.missingCrossAnchor],
  ['Internal links or assets that resolve to nothing', problems.brokenInternal],
  ['Duplicate ids', problems.duplicateId],
  ['Leftover placeholder text', problems.placeholderText],
];

let total = 0;
console.log(`\nLink & anchor check — ${pageInfo.size} pages scanned\n`);
for (const [title, list] of sections) {
  const unique = [...new Set(list)];
  total += unique.length;
  console.log(`${unique.length ? '✗' : '✓'} ${title}: ${unique.length}`);
  for (const line of unique) console.log('    ' + line);
}
console.log(total ? `\n${total} issue(s) found.\n` : '\nAll links and anchors resolve.\n');

if (strict && total) process.exit(1);
