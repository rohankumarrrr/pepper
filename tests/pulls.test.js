const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { Pulls } = require(path.join(__dirname, '..', 'api', 'pulls.js'));

const rng = seed => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const ticks = async n => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };
const SOURCES = ['timer', 'manual', 'connection'];

async function story(make, seed) {
  const rand = rng(seed);
  let saved = 0, read = 0, clock = 0;
  const runs = [], asked = [], results = [];
  const pulls = make(async source => {
    const run = { source, from: clock, to: null };
    runs.push(run);
    await ticks(1 + Math.floor(rand() * 4));
    read = Math.max(read, saved);
    await ticks(Math.floor(rand() * 4));
    run.to = ++clock;
    return source === 'relabel' ? { ok: true } : { ok: true, summary: { source } };
  });
  for (let step = 0; step < 14; step++) {
    clock++;
    if (rand() < 0.5) { saved++; pulls.relabel(); } else {
      const source = SOURCES[Math.floor(rand() * SOURCES.length)];
      asked.push({ source, at: clock, running: runs.find(r => r.to == null && r.source !== 'relabel') || null });
      results.push(pulls.pull(source).then(r => ({ source, r })));
    }
    await ticks(Math.floor(rand() * 5));
  }
  const answered = await Promise.all(results);
  while (pulls.running) await pulls.running;
  await ticks(2);
  while (pulls.running) await pulls.running;
  return { saved, read, runs, asked, answered };
}

test('every answer saved on the To file card is read by a pull that starts after it, however saves and pulls interleave', async () => {
  for (let seed = 1; seed <= 400; seed++) {
    const { saved, read } = await story(run => new Pulls(run), seed);
    assert.strictEqual(read, saved, `seed ${seed}: the last pull read ${read} of ${saved} answers`);
  }
});

test('a Refresh, the timer or a new connection asked for during a relabel gets a pull of its own after it, with a summary', async () => {
  for (let seed = 1; seed <= 400; seed++) {
    const { runs, asked, answered } = await story(run => new Pulls(run), seed);
    for (const a of asked) {
      const ran = a.running || runs.find(r => r.source !== 'relabel' && r.from >= a.at);
      assert.ok(ran, `seed ${seed}: the ${a.source} pull asked at ${a.at} never ran`);
      if (a.source !== 'timer' && !a.running) assert.ok(runs.some(r => r.from >= a.at && (r.source === a.source || r.source === 'manual' || r.source === 'connection')), `seed ${seed}: ${a.source} at ${a.at} didn't ask the banks`);
    }
    for (const { source, r } of answered) assert.ok(r.summary, `seed ${seed}: the ${source} pull's caller got a relabel's answer`);
  }
});

test('the model fails on a relabel that joins the pull already running, which read the answers before the newest was saved', async () => {
  class Joins extends Pulls { relabel() { return this.pull('relabel'); } }
  const lost = [];
  for (let seed = 1; seed <= 400 && !lost.length; seed++) { const r = await story(run => new Joins(run), seed); if (r.read < r.saved) lost.push(seed); }
  assert.ok(lost.length, 'some interleaving loses an answer');
});

test('the model fails when a pull asked for during a relabel joins it and never asks the banks', async () => {
  class Joined extends Pulls { pull(source, force) { if (!this.running) return this.start(source, force); return this.running; } }
  let caught = false;
  for (let seed = 1; seed <= 400 && !caught; seed++) { const { answered } = await story(run => new Joined(run), seed); if (answered.some(a => !a.r.summary)) caught = true; }
  assert.ok(caught, 'some interleaving hands a Refresh a relabel\'s answer');
});
