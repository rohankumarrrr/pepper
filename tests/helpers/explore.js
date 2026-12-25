'use strict';
const key = s => JSON.stringify(s);

function explore({ init, steps, invariant, goal, recovery, limit = 200000 }) {
  const seen = new Map([[key(init), { state: init, from: null, step: null }]]), queue = [init], edges = [];
  const pathTo = k => { const out = []; for (let n = seen.get(k); n && n.from !== null; n = seen.get(n.from)) out.unshift(n.step); return out; };
  while (queue.length) {
    const s = queue.shift(), k = key(s);
    for (const { name, next, broke } of steps(s)) {
      const nk = key(next);
      if (broke) return { ok: false, kind: 'safety', why: broke, path: pathTo(k).concat(name), states: seen.size };
      edges.push([k, name, nk]);
      if (seen.has(nk)) continue;
      seen.set(nk, { state: next, from: k, step: name });
      const bad = invariant && invariant(next);
      if (bad) return { ok: false, kind: 'safety', why: bad, path: pathTo(nk), states: seen.size };
      if (seen.size > limit) throw new Error(`more than ${limit} states: tighten the bounds`);
      queue.push(next);
    }
  }
  if (goal) {
    const done = new Set([...seen].filter(([, n]) => goal(n.state)).map(([k]) => k));
    for (let grew = true; grew;) { grew = false; for (const [a, name, b] of edges) if (!done.has(a) && recovery(name) && done.has(b)) { done.add(a); grew = true; } }
    const stuck = [...seen.keys()].find(k => !done.has(k));
    if (stuck) return { ok: false, kind: 'liveness', why: 'no way forward reaches the goal from here', path: pathTo(stuck), state: seen.get(stuck).state, states: seen.size };
  }
  return { ok: true, states: seen.size };
}

module.exports = { explore };
