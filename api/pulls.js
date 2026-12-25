'use strict';

const ASKS_BANKS = new Set(['manual', 'mcp', 'connection']);

class Pulls {
  constructor(run) { this.run = run; this.running = null; this.source = null; this.next = null; this.relabelWanted = false; }
  start(source, force) {
    this.relabelWanted = false;
    this.source = source;
    this.running = this.run(source, force).finally(() => this.settle());
    return this.running;
  }
  settle() {
    this.running = null; this.source = null;
    const n = this.next;
    this.next = null;
    if (n) n.resolve(this.start(n.source, n.force));
    else if (this.relabelWanted) this.start('relabel');
  }
  pull(source, force) {
    if (!this.running) return this.start(source, force);
    if (this.source !== 'relabel' || source === 'relabel') return this.running;
    if (!this.next) { let resolve; const promise = new Promise(r => { resolve = r; }); this.next = { source, force, promise, resolve }; }
    if (ASKS_BANKS.has(source)) this.next.source = source;
    this.next.force = this.next.force || force;
    return this.next.promise;
  }
  relabel() {
    this.relabelWanted = true;
    return this.running ? this.running.then(() => this.running) : this.start('relabel');
  }
}

module.exports = { Pulls, ASKS_BANKS };
