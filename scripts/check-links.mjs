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

// Decode the HTML entities that appear in attribute values and text in a
// single pass, so an already-decoded "&" can never be decoded a second time
// (e.g. "&amp;lt;" stays "&lt;" rather than becoming "<").
const ENTITIES = { amp: '&', quot: '"', '#39': "'", apos: "'", lt: '<', gt: '>', nbsp: ' ' };
const decode = (s) => s.replace(/&(amp|quot|#39|apos|lt|gt|nbsp);/g, (_, name) => ENTITIES[name]);

// Minimal HTML tokenizer (zero dependencies). Walks the document once and
// returns start tags (with parsed attributes) and text nodes. Comments,
// doctypes, processing instructions, end tags and the contents of raw-text
// elements (<script>, <style>, ...) are consumed structurally rather than
// stripped with regular expressions, so ids and hrefs inside JS strings or
// commented-out markup are never mistaken for real markup.
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);
const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';
const isAlpha = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');

function tokenize(html) {
  const tags = [];
  const texts = [];
  const len = html.length;
  let i = 0;
  let textStart = 0;
  const flushText = (end) => {
    if (end > textStart) texts.push(html.slice(textStart, end));
  };
  const skipPast = (needle, from) => {
    const at = html.indexOf(needle, from);
    return at === -1 ? len : at + needle.length;
  };

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    const next = html[lt + 1];

    if (html.startsWith('<!--', lt)) {
      flushText(lt);
      // A comment ends at "-->" or "--!>"; "<!-->" and "<!--->" are empty comments.
      if (html.startsWith('>', lt + 4) || html.startsWith('->', lt + 4)) {
        i = textStart = html.indexOf('>', lt + 4) + 1;
      } else {
        const a = skipPast('-->', lt + 4);
        const b = skipPast('--!>', lt + 4);
        i = textStart = Math.min(a, b);
      }
    } else if (next === '!' || next === '?') {
      flushText(lt);
      i = textStart = skipPast('>', lt + 2);
    } else if (next === '/' && isAlpha(html[lt + 2] ?? '')) {
      flushText(lt);
      i = textStart = skipPast('>', lt + 2);
    } else if (isAlpha(next ?? '')) {
      flushText(lt);
      // Tag name
      let j = lt + 1;
      while (j < len && !isSpace(html[j]) && html[j] !== '/' && html[j] !== '>') j++;
      const name = html.slice(lt + 1, j).toLowerCase();
      const attrsStart = j;
      const attrs = [];
      // Attributes
      while (j < len) {
        while (j < len && (isSpace(html[j]) || html[j] === '/')) j++;
        if (j >= len || html[j] === '>') break;
        const nameStart = j;
        while (j < len && !isSpace(html[j]) && html[j] !== '/' && html[j] !== '>' && (html[j] !== '=' || j === nameStart)) j++;
        const attrName = html.slice(nameStart, j).toLowerCase();
        let k = j;
        while (k < len && isSpace(html[k])) k++;
        let value = null;
        if (html[k] === '=') {
          k++;
          while (k < len && isSpace(html[k])) k++;
          const q = html[k];
          if (q === '"' || q === "'") {
            const end = html.indexOf(q, k + 1);
            const stop = end === -1 ? len : end;
            value = html.slice(k + 1, stop);
            j = stop + 1;
          } else {
            const vStart = k;
            while (k < len && !isSpace(html[k]) && html[k] !== '>') k++;
            value = html.slice(vStart, k);
            j = k;
          }
        }
        attrs.push({ name: attrName, value });
      }
      const rawAttrs = html.slice(attrsStart, Math.min(j, len));
      tags.push({ name, attrs, rawAttrs });
      i = textStart = Math.min(j + 1, len);
      if (RAW_TEXT.has(name)) {
        // Skip raw-text content up to the matching (case-insensitive) end tag.
        const lower = html.toLowerCase();
        let end = lower.indexOf('</' + name, i);
        while (end !== -1) {
          const after = lower[end + 2 + name.length];
          if (after === undefined || isSpace(after) || after === '>' || after === '/') break;
          end = lower.indexOf('</' + name, end + 1);
        }
        if (name === 'title' || name === 'textarea') {
          // Escapable raw text: still visible text, but never markup.
          flushText(end === -1 ? len : end);
        }
        i = textStart = end === -1 ? len : skipPast('>', end);
      }
    } else {
      // A bare "<" that does not start markup is ordinary text.
      i = lt + 1;
    }
  }
  flushText(len);
  return { tags, texts };
}

const pages = walk(root);
const pageInfo = new Map(); // url path -> { file, ids:Set }

function urlForFile(file) {
  let rel = '/' + relative(root, file).split('\\').join('/');
  rel = rel.replace(/\.html$/, '');
  if (rel.endsWith('/index')) rel = rel.slice(0, -'index'.length) || '/';
  return rel;
}

for (const file of pages) {
  const { tags, texts } = tokenize(readFileSync(file, 'utf8'));
  const ids = new Map();
  for (const { name: tag, attrs } of tags) {
    for (const { name, value } of attrs) {
      if (!value || (name !== 'id' && name !== 'name')) continue;
      const v = decode(value);
      if (name === 'id') ids.set(v, (ids.get(v) || 0) + 1);
      // name= only counts as an anchor on <a name="...">
      else if (tag === 'a' && !ids.has(v)) ids.set(v, 1);
    }
  }
  pageInfo.set(urlForFile(file), { file, tags, texts, ids });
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

const LINK_TAGS = new Set(['a', 'link', 'area', 'img', 'source', 'script', 'iframe', 'form', 'use']);
const LINK_ATTRS = new Set(['href', 'src', 'action', 'srcset', 'xlink:href']);

const PLACEHOLDER_HREF = /^(#|javascript:\s*(void\(0\)|;)?|todo|tbd|placeholder|url|link|\$\{.*\}|\{\{.*\}\})$/i;
const PLACEHOLDER_TEXT = [
  /lorem ipsum/i,
  /\[(?:placeholder|insert[^\]]*|your [^\]]*|todo)\]/i,
  /\bTODO\b|\bFIXME\b|\bTBD\b/,
  /\b(?:555)[-.\s]\d{3}[-.\s]?\d{4}\b|\(?XXX\)?[-.\s]XXX[-.\s]XXXX/i,
  /example\.com/i,
];

for (const [url, { file, tags, texts, ids }] of pageInfo) {
  const where = relative(join(root, '..'), file);

  for (const [id, count] of ids) if (count > 1) problems.duplicateId.push(`${where}: id="${id}" appears ${count} times`);

  // Visible text only, for placeholder copy.
  const text = decode(texts.join(' ')).replace(/\s+/g, ' ');
  for (const re of PLACEHOLDER_TEXT) {
    const m = text.match(re);
    if (m) {
      const i = m.index;
      problems.placeholderText.push(`${where}: "…${text.slice(Math.max(0, i - 40), i + 40).trim()}…"`);
    }
  }

  const refs = [];
  for (const { name: tag, attrs, rawAttrs } of tags) {
    if (!LINK_TAGS.has(tag)) continue;
    for (const { name: attr, value } of attrs) {
      if (!LINK_ATTRS.has(attr) || value === null) continue;
      const raw = decode(value.trim());
      if (attr === 'srcset') {
        for (const part of raw.split(',')) {
          const u = part.trim().split(/\s+/)[0];
          if (u) refs.push({ tag, attr, value: u });
        }
      } else refs.push({ tag, attr, value: raw });
    }
    if (tag === 'a' && !attrs.some((a) => a.name === 'href' || a.name === 'id' || a.name === 'name')) {
      problems.placeholder.push(`${where}: <a${rawAttrs.slice(0, 80)}> has no href`);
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
