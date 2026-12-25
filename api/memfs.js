'use strict';
function memfs() {
  const files = new Map(), dirs = new Set(['/']);
  const norm = p => { const out = []; for (const part of String(p).split('/')) { if (!part || part === '.') continue; if (part === '..') out.pop(); else out.push(part); } return '/' + out.join('/'); };
  const parents = p => { const parts = p.split('/').filter(Boolean); for (let i = 1; i < parts.length; i++) dirs.add('/' + parts.slice(0, i).join('/')); };
  const missing = (p, call) => Object.assign(new Error(`ENOENT: no such file or directory, ${call} '${p}'`), { code: 'ENOENT' });
  const isDir = p => dirs.has(p) || [...files.keys()].some(f => f.startsWith(p === '/' ? '/' : p + '/'));
  return {
    files,
    existsSync: p => { p = norm(p); return files.has(p) || isDir(p); },
    readFileSync: p => { p = norm(p); if (!files.has(p)) throw missing(p, 'open'); return files.get(p); },
    writeFileSync: (p, data) => { p = norm(p); parents(p); files.set(p, typeof data === 'string' ? data : String(data)); },
    appendFileSync: (p, data) => { p = norm(p); parents(p); files.set(p, (files.get(p) || '') + data); },
    renameSync: (a, b) => { a = norm(a); b = norm(b); if (!files.has(a)) throw missing(a, 'rename'); parents(b); files.set(b, files.get(a)); files.delete(a); },
    mkdirSync: p => { p = norm(p); parents(p); dirs.add(p); },
    unlinkSync: p => { p = norm(p); if (!files.delete(p)) throw missing(p, 'unlink'); },
    rmSync: p => { p = norm(p); files.delete(p); for (const f of [...files.keys()]) if (f.startsWith(p + '/')) files.delete(f); dirs.delete(p); },
    readdirSync: p => {
      p = norm(p);
      if (!isDir(p)) throw missing(p, 'scandir');
      const pre = p === '/' ? '/' : p + '/', names = new Set();
      for (const f of [...files.keys(), ...dirs]) if (f.startsWith(pre) && f.length > pre.length) names.add(f.slice(pre.length).split('/')[0]);
      return [...names].sort();
    },
    statSync: p => { p = norm(p); if (!files.has(p) && !isDir(p)) throw missing(p, 'stat'); return { mtimeMs: 0, isDirectory: () => !files.has(p), isFile: () => files.has(p), size: files.has(p) ? files.get(p).length : 0 }; },
  };
}
module.exports = { memfs };
