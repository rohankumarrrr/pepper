'use strict';
const MCP = require('../../api/mcp.js');

const ASKED = { simulation: P => P.S.decisions.map(d => ({ id: d.id })) };
function answers(P) {
  const out = {};
  for (const t of MCP.TOOLS.filter(x => x.view)) for (const a of ASKED[t.name] ? ASKED[t.name](P) : [{}]) out[[t.name, ...Object.values(a)].join('/')] = t.view(P, a);
  out.calendar = MCP.calendarOf(P);
  return out;
}

module.exports = { answers };
