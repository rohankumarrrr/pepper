'use strict';
const Demo = require('../../api/demo.js');

const asText = v => (typeof v === 'string' ? v : JSON.stringify(v));
function demoSeed(day) {
  const B = Demo.build(day);
  return { docs: Object.fromEntries(Object.entries(B.docs).map(([k, v]) => [k, asText(v)])), series: B.series };
}

module.exports = { demoSeed };
