const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runSource } = require('./helpers/vm-source');
const { glassMaterialStyle } = require('../miniprogram/utils/dock-transparency');

function fixture() {
  let app, definition, host, listener, id = 0;
  const timers = new Map(), window = { windowWidth: 375, windowHeight: 812 };
  const page = { selectComponent: selector => selector === '#glass-toast' ? host : null };
  const getCurrentPages = () => [{}, page];
  runSource('miniprogram/app.js', { App: value => { app = value; }, require: () => ({}), getCurrentPages });
  runSource('miniprogram/components/glass-toast/index.js', {
    Component: value => { definition = value; }, getCurrentPages,
    require: () => require('../miniprogram/utils/dock-transparency'),
    wx: {
      getStorageSync: key => key === 'dockBlur' ? 11 : undefined,
      getWindowInfo: () => ({ ...window }),
      onKeyboardHeightChange: fn => { listener = fn; },
      offKeyboardHeightChange: fn => { assert.equal(fn, listener); listener = null; },
    },
    setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id; },
    clearTimeout(key) { timers.delete(key); },
  });
  const toast = { ...definition.methods, data: structuredClone(definition.data),
    setData(patch) { Object.assign(this.data, patch); } };
  return { app, toast, window, timers,
    mount() {
      host = toast;
      definition.lifetimes.attached.call(toast);
      definition.lifetimes.ready.call(toast);
    },
    keyboard: height => listener?.({ height }),
    resize: () => definition.pageLifetimes.resize.call(toast),
    hide: () => definition.pageLifetimes.hide.call(toast),
    detach: () => definition.lifetimes.detached.call(toast),
    next(ms) {
      assert.equal(timers.size, 1);
      const [[key, timer]] = timers;
      assert.equal(timer.ms, ms);
      timers.delete(key);
      return timer.fn;
    },
  };
}

test('页面挂载前只保留最新提示，使用底栏材质并沿用停留时间和弹窗退场', () => {
  const f = fixture();
  f.app.showGlassToast({ title: '第一条' });
  f.app.showGlassToast({ title: '已保存', icon: 'success', mask: true });
  f.mount();
  const data = f.toast.data;
  assert.equal(data.title, '已保存');
  assert.equal(data.glassStyle, glassMaterialStyle(11));
  assert.equal(data.visible, true);
  assert.equal(data.icon, undefined);
  f.next(1500)();
  assert.equal(data.closing, true);
  const stale = f.next(210);
  f.app.showGlassToast({ title: '重试', duration: 2400, icon: 'error' });
  stale();
  assert.equal(data.visible, true);
  assert.equal(data.closing, false);
  f.next(2400)();
  f.next(210)();
  assert.equal(data.visible, false);
});

test('键盘只扣减尚未缩窗的部分，页面隐藏和卸载隔离旧计时器', () => {
  const f = fixture();
  f.mount();
  f.keyboard(300);
  f.app.showGlassToast({ title: '输入中' });
  assert.equal(f.toast.data.bottom, 300);
  f.window.windowHeight = 512;
  f.resize();
  assert.equal(f.toast.data.bottom, 0);
  f.window.windowHeight = 812;
  f.resize();
  assert.equal(f.toast.data.bottom, 300);
  f.keyboard(0);
  assert.equal(f.toast.data.bottom, 0);
  const late = f.next(1500);
  f.hide();
  late();
  assert.equal(f.toast.data.visible, false);
  assert.equal(f.timers.size, 0);
  f.detach();
});

test('每个正式路由挂载一次提示，主分包均无原生 Toast，提示无图标、遮罩或触摸拦截', () => {
  const root = path.resolve('miniprogram');
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const config = JSON.parse(read('app.json'));
  assert.equal(config.usingComponents['glass-toast'], '/components/glass-toast/index');
  for (const route of [...config.pages, ...config.subpackages.flatMap(p => p.pages.map(name => p.root + '/' + name))]) {
    const page = read(route + '.wxml').replace(/<include src="..\/..\/shell\/main.wxml" \/>/, () => read('shell/main.wxml'));
    assert.equal(page.match(/<glass-toast id="glass-toast"/g)?.length, 1, route);
  }
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (file.endsWith('.js')) assert.doesNotMatch(read(file), /\.(showToast|hideToast)\b/, file);
  }
  const markup = read('components/glass-toast/index.wxml');
  assert.match(markup, /dock-glass-surface.*rim: true/);
  assert.doesNotMatch(markup, /<image|<icon|backdrop|catchtouch|bindtap/);
  const css = read('components/glass-toast/index.wxss');
  assert.match(css, /pointer-events: none/);
  assert.match(css, /nav-glass.wxss/);
  assert.match(css, /glass-dialog-motion.wxss/);
  assert.match(read('styles/glass-dialog.wxss'), /glass-dialog-motion.wxss/);
});
