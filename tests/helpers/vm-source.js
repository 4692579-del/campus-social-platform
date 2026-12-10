const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function runSource(filename, context) {
  const absolute = path.resolve(filename);
  return vm.runInNewContext(fs.readFileSync(absolute, 'utf8'), context, { filename: absolute });
}

function loadWxModule(filename, wx, globals = {}) {
  const module = { exports: {} };
  runSource(path.join(__dirname, '../../miniprogram', filename), { ...globals, wx, module });
  return module.exports;
}

module.exports = { runSource, loadWxModule };
