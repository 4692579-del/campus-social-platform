const { runSource } = require('./vm-source');
const path = require('node:path');

function profileSaveQueue(users, wx) {
  const timers = new Map();
  let id = 0;
  const module = { exports: {} };
  runSource(path.join(__dirname, '../../miniprogram/services/publish-queue.js'), {
    module, wx,
    require: name => ({ './user': users, '../utils/cui-refresh-drawing': require('../../miniprogram/utils/cui-refresh-drawing') })[name],
    setInterval: () => ++id, clearInterval() {},
    setTimeout(run) { timers.set(++id, run); return id; },
    clearTimeout(token) { timers.delete(token); },
  });
  return { queue: module.exports, finish() {
    for (let i = 0; i < 2; i++) {
      const next = timers.entries().next().value;
      if (!next) throw new Error('Expected a pending publish progress frame');
      timers.delete(next[0]);
      next[1]();
    }
  } };
}

module.exports = { profileSaveQueue };
