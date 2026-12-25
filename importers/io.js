let over = null;
module.exports = {
  use(io) { over = io || null; },
  get fs() { return over ? over.fs : require('fs'); },
  get root() { return over ? over.root : require('path').join(__dirname, '..'); },
};
