'use strict';
const WORD_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

function js(src, from = 0, to = src.length) {
  const found = [], braces = [];
  let i = from, last = '';
  const push = (start, end) => found.push({ start, end, text: src.slice(start, end) });
  const regexAllowed = () => {
    if (!last) return true;
    if (/[\w$]$/.test(last)) return WORD_BEFORE_REGEX.has(last);
    return !/[)\]}]$/.test(last);
  };
  while (i < to) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { const e = src.indexOf('\n', i); const end = e < 0 || e > to ? to : e; push(i, end); i = end; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); const end = e < 0 ? to : e + 2; push(i, end); i = end; continue; }
    if (c === '"' || c === "'") { i++; while (i < to && src[i] !== c && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1; i++; last = 'str'; continue; }
    if (c === '`' || (c === '}' && braces.length && braces[braces.length - 1] === 0)) {
      if (c === '}') braces.pop();
      i++;
      while (i < to && src[i] !== '`') { if (src[i] === '\\') { i += 2; continue; } if (src[i] === '$' && src[i + 1] === '{') { braces.push(0); i += 2; break; } i++; }
      if (src[i] === '`') { i++; last = 'str'; } else last = '{';
      continue;
    }
    if (c === '{') { if (braces.length) braces[braces.length - 1]++; last = '{'; i++; continue; }
    if (c === '}') { if (braces.length) braces[braces.length - 1]--; last = '}'; i++; continue; }
    if (c === '/' && regexAllowed()) {
      i++; let cls = false;
      while (i < to && src[i] !== '\n') { if (src[i] === '\\') { i += 2; continue; } if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; else if (src[i] === '/' && !cls) break; i++; }
      i++; while (/[a-z]/.test(src[i] || '')) i++;
      last = 'regex'; continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (/[\w$]/.test(c)) { let j = i; while (j < to && /[\w$]/.test(src[j])) j++; last = src.slice(i, j); i = j; continue; }
    last = c; i++;
  }
  return found;
}

function css(src, from = 0, to = src.length) {
  const found = [];
  let i = from;
  while (i < to) {
    const c = src[i];
    if (c === '"' || c === "'") { i++; while (i < to && src[i] !== c && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1; i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); const end = e < 0 ? to : e + 2; found.push({ start: i, end, text: src.slice(i, end) }); i = end; continue; }
    i++;
  }
  return found;
}

function html(src) {
  const found = [];
  const re = /<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script>|<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  for (let m; (m = re.exec(src));) {
    if (m[0].startsWith('<!--')) { found.push({ start: m.index, end: m.index + m[0].length, text: m[0] }); continue; }
    const body = m[2] != null ? m[2] : m[3], at = m.index + m[0].indexOf(body, m[0].indexOf('>') + 1);
    if (m[2] != null && /\bsrc=/.test(m[1] || '')) continue;
    found.push(...(m[2] != null ? js(src, at, at + body.length) : css(src, at, at + body.length)));
  }
  return found;
}

function sh(src) {
  const found = [];
  let i = 0, q = null;
  while (i < src.length) {
    const c = src[i];
    if (q) { if (c === '\\' && q === '"') i++; else if (c === q) q = null; i++; continue; }
    if (c === "'" || c === '"') { q = c; i++; continue; }
    if (c === '\\') { i += 2; continue; }
    if (c === '#' && (i === 0 || /[\s;|&(]/.test(src[i - 1])) && !(i === 0 && src[1] === '!')) { const e = src.indexOf('\n', i); const end = e < 0 ? src.length : e; found.push({ start: i, end, text: src.slice(i, end) }); i = end; continue; }
    i++;
  }
  return found;
}

function sql(src) {
  const found = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "'") { i++; while (i < src.length && src[i] !== "'") i++; i++; continue; }
    if (c === '-' && src[i + 1] === '-') { const e = src.indexOf('\n', i); const end = e < 0 ? src.length : e; found.push({ start: i, end, text: src.slice(i, end) }); i = end; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); const end = e < 0 ? src.length : e + 2; found.push({ start: i, end, text: src.slice(i, end) }); i = end; continue; }
    i++;
  }
  return found;
}

const KIND = [[/\.(m?js)$/, js], [/\.css$/, css], [/\.html$/, html], [/\.sh$/, sh], [/\.sql$/, sql], [/\.jsonc$/, (s) => js(s)]];
const kindOf = file => (KIND.find(([re]) => re.test(file)) || [])[1] || null;
const comments = (file, src) => { const k = kindOf(file); return k ? k(src) : []; };
const lineOf = (src, at) => src.slice(0, at).split('\n').length;

module.exports = { comments, kindOf, lineOf };
