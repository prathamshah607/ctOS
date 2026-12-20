// Loads app.js into a fresh VM context without starting the map, so tests can read and call its top-level code.
// Not a test file itself (node --test runs tests/*.test.cjs).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'app.js'), 'utf8')
  .replace(/^import .*\n/gm, '')
  .replace(/main\(\)\.catch\([^\n]*\);\s*$/, '');

function loadApp(globals = {}) {
  const elements = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, { textContent: '', innerHTML: '', insertAdjacentHTML() {} });
      return elements.get(id);
    },
  };
  const context = vm.createContext({ console, document, setTimeout, clearTimeout, AbortSignal, ...globals });
  vm.runInContext(source, context);
  // Arrays and objects made inside the VM have the VM's prototypes; round-trip through JSON to compare them.
  const evaluate = expression => vm.runInContext(expression, context);
  const plain = expression => JSON.parse(JSON.stringify(evaluate(expression)));
  return { context, evaluate, plain, document };
}

const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
module.exports = { loadApp, root, source, readJson };
