const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { comments, kindOf, lineOf } = require('./helpers/comments.js');

const root = path.join(__dirname, '..');
const EXTERNAL = ['Plaid', 'SimpleFIN', 'Cloudflare', 'D1', 'wrangler', 'Fidelity', 'Chase', 'Amex', 'Yahoo Finance', 'Google', 'Safari', 'iOS', 'Node', 'RFC 5545'];
const ALLOWED = [
  /^(?:\/\/|\/\*|#|--)\s*SPDX-License-Identifier: \S/,
  /^(?:\/\/|\/\*)\s*eslint-disable(?:-next-line|-line)?\s+\S+(?:,\s*\S+)*\s+--\s+\S/,
  /^(?:\/\/|\/\*)\s*@ts-expect-error\s+\S/,
  /^#\s*shellcheck disable=SC\d+(?:,SC\d+)*\s+--\s+\S/,
  new RegExp(`^(?:\\/\\/|\\/\\*|#|--|<!--)\\s*External: (?:${EXTERNAL.join('|')})\\b[^\\n]*$`),
];
const rule = `Say it in a name, a type, a test or the commit message instead. Only these stay: a license header (SPDX-License-Identifier), a tool directive with its reason (eslint-disable-next-line <rule> -- <why>), or a one-line note on something outside this repo that it can't change, starting "External: <System> " with <System> one of ${EXTERNAL.join(', ')}.`;
const code = () => execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n')
  .filter(f => f && kindOf(f) && fs.existsSync(path.join(root, f)));
const offences = (file, src) => comments(file, src)
  .filter(c => !ALLOWED.some(r => r.test(c.text.trimEnd().replace(/\s*(\*\/|-->)$/, ''))))
  .map(c => `${file}:${lineOf(src, c.start)} has a comment ("${c.text.replace(/\s+/g, ' ').slice(0, 70)}"). ${rule}`);

test('the code has no comments but a license header, a tool directive with its reason, or an External note', () => {
  const files = code();
  assert.ok(files.includes('core/budget.js') && files.includes('ui/style.css') && files.includes('worker/src/index.js'), 'scans every kind of code');
  assert.deepStrictEqual(files.flatMap(f => offences(f, fs.readFileSync(path.join(root, f), 'utf8'))), []);
});

test('the check finds comments in each language, and not in strings, regexes or URLs', () => {
  const found = (file, src) => offences(file, src).length;
  assert.strictEqual(found('a.js', "const u = 'http://x/*y*/', r = /\\/\\/[/*]/g, t = `//${1 / 2}/*`; // why"), 1);
  assert.strictEqual(found('a.js', 'const x = 1; /* why */\nconst y = 2;'), 1);
  assert.strictEqual(found('a.css', '.a { background: url(//x/y.png); } /* why */'), 1);
  assert.strictEqual(found('a.html', '<p>//</p><!-- why --><script>let a = 1; // why</script><style>a{}/* why */</style>'), 3);
  assert.strictEqual(found('a.sh', '#!/bin/sh\necho "#x" ${#HOME} $#\n# why'), 1);
  assert.strictEqual(found('a.sql', "SELECT '--x';\n-- why"), 1);
  assert.strictEqual(found('a.js', '// External: Plaid drops a pending row once its posted row arrives.'), 0);
  assert.strictEqual(found('a.js', '// External: our importer drops a pending row.'), 1, 'an External note names an outside system');
  assert.strictEqual(found('a.js', '// eslint-disable-next-line no-eval -- the formula is the user\'s own'), 0);
  assert.strictEqual(found('a.js', '// eslint-disable-next-line no-eval'), 1, 'a directive needs its reason');
});
