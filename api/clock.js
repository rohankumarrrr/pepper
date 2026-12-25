'use strict';

let last = '';
function stamp() {
  let t = new Date().toISOString();
  if (t <= last) t = new Date(Date.parse(last) + 1).toISOString();
  return (last = t);
}

function stampOtherThan(...read) {
  let t = stamp();
  while (read.includes(t)) t = stamp();
  return t;
}

module.exports = { stamp, stampOtherThan };
