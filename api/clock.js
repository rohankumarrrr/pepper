'use strict';

let last = '';
function stamp() {
  let t = new Date().toISOString();
  if (t <= last) t = new Date(Date.parse(last) + 1).toISOString();
  return (last = t);
}

module.exports = { stamp };
