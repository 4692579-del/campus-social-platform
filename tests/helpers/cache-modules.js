const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Each mock mini program has its own module globals, clock and wx storage.
module.exports = function installCacheModules(context) {
  const modules = new Map();
  const previous = context.require;
  context.require = name => {
    if (!['./display-cache', './image-cache'].includes(name)) return previous(name);
    if (!modules.has(name)) {
      const child = { ...context, module: { exports: {} } };
      vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../miniprogram/services', name + '.js'), 'utf8'), child);
      modules.set(name, child.module.exports);
    }
    return modules.get(name);
  };
};
