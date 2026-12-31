const { loadWxModule, runSource } = require('./vm-source');
const path = require('node:path');

function loadPostActions(users, square, wx = {}, getCurrentPages = () => [], publishQueue = {}) {
  const context = { module: { exports: {} }, wx, getCurrentPages, setTimeout, clearTimeout,
    require: name => {
      if (name === '../services/chat') return loadWxModule('services/chat.js', wx, { require: () => users });
      if (name === './glass-dialog') return loadWxModule('utils/glass-dialog.js', wx);
      if (name.includes('services/user')) return users;
      if (name.includes('services/square')) return square;
      if (name.includes('publish-queue')) return publishQueue;
      return require(path.join('../../miniprogram/utils', name));
    } };
  runSource(path.join(__dirname, '../../miniprogram/utils/post-actions.js'), context);
  return context.module.exports;
}
function applyPageData(data, values) {
  for (const [key, value] of Object.entries(values)) {
    const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.');
    let target = data;
    for (const part of parts.slice(0, -1)) target = target[part];
    target[parts.at(-1)] = value;
  }
}
const postMenuAnchor = { left: 340, top: 160, width: 24, bottom: 184 };
function choosePostMenu(page, action, kind = 'post') {
  const { CLOSE_DURATION, SOURCE_RETURN_MS } = require('../../miniprogram/utils/post-popover');
  const delay = page.data.postPopover?.circle ? CLOSE_DURATION : SOURCE_RETURN_MS;
  page.onPostPopoverSelect({ currentTarget: { dataset: { kind, action } } });
  return new Promise(resolve => setTimeout(resolve, delay + 20));
}

function controlRemovalCanvas(page, rect) {
  let finishCapture, nextFrame;
  const capture = new Promise(resolve => { finishCapture = resolve; });
  const canvas = { getContext: () => ({ scale() {} }),
    requestAnimationFrame(callback) { nextFrame = callback; return 1; },
    cancelAnimationFrame() { nextFrame = null; } };
  const context = { module: { exports: {} }, wx: {}, setTimeout, clearTimeout, require(name) {
    if (name.endsWith('post-removal-pixels')) return { cardPixels: () => capture };
    if (name.endsWith('post-removal-sand')) return {
      SWEEP_MS: 1450, GRAIN_LIFE_MS: 860, UPWARD_ROOM: 190,
      createSandFrame: () => ({ flying: [], tiles: [{}], released: 0 }),
      paintSand(sand, elapsed) {
        if (elapsed >= 12) sand.flying = [{}];
        if (elapsed >= 1450) sand.released = 1;
      },
    };
    return { getSessionVersion: () => 0 };
  } };
  runSource(path.join(__dirname, '../../miniprogram/utils/post-removal-motion.js'), context);
  Object.assign(page, context.module.exports);
  page.selectComponent = () => ({});
  page.createSelectorQuery = () => {
    let callback;
    return {
      select() { return this; },
      boundingClientRect(fn) { callback = fn; return this; },
      fields() {},
      exec(fn) { if (callback) callback(rect); else fn([{ node: canvas }]); },
    };
  };
  return {
    async finishCapture(pixels = { surface: {} }) {
      finishCapture(pixels);
      await new Promise(resolve => setImmediate(resolve));
    },
    renderFrame(elapsed) {
      page._postRemoval.startedAt = Date.now() - elapsed;
      nextFrame();
    },
  };
}

module.exports = { loadPostActions, applyPageData, postMenuAnchor, choosePostMenu, controlRemovalCanvas };
