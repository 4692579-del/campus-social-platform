const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runSource } = require('./helpers/vm-source');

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
  let modal;
  runSource('miniprogram/components/glass-dialog/index.js', {
    Component: value => { modal = value; },
    require: () => require('../miniprogram/utils/dock-transparency'),
    wx: { getWindowInfo: () => window },
    setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id; },
    clearTimeout(key) { timers.delete(key); },
  });
  const dialog = { ...modal.methods, data: structuredClone(modal.data),
    setData(patch) { Object.assign(this.data, patch); } };
  const toast = { selectComponent: key => key === '#notice' ? dialog : null, ...definition.methods, data: structuredClone(definition.data),
    setData(patch) { Object.assign(this.data, patch); } };
  return { app, toast, dialog, window, timers,
    resume: () => definition.pageLifetimes.show.call(toast),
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

test('启动和后续提示都必须按蓝色“好”确认，等待、遮罩、重复通知均不能顶掉当前提示', async () => {
  const f = fixture();
  const { dialog, timers } = f;
  f.app.showGlassToast({ title: '已退出登录', duration: 1 });
  f.app.showGlassToast({ title: '已保存' });
  f.mount();
  assert.equal(dialog.data.visible, true);
  assert.equal(dialog.data.title, '已退出登录');
  assert.equal(dialog.data.confirmText, '好');
  assert.equal(dialog.data.confirmTone, 'primary');
  assert.equal(dialog.data.showCancel, false);
  dialog.onBackdropTap();
  f.app.showGlassToast({ title: '已保存' });
  assert.equal(dialog.data.title, '已退出登录');
  assert.equal(timers.size, 0);
  dialog.onConfirm();
  dialog.onConfirm();
  f.next(404)();
  await Promise.resolve();
  assert.equal(dialog.data.title, '已保存');
  assert.equal(dialog.data.visible, true);
  assert.equal(timers.size, 0);
  dialog.onConfirm();
  f.next(404)();
  await Promise.resolve();
  assert.equal(dialog.data.visible, false);
});

test('键盘只扣减尚未缩窗的部分，切后台保留未确认的提示', () => {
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
  f.hide();
  f.resume();
  assert.equal(f.dialog.data.visible, true);
  assert.equal(f.dialog.data.title, '输入中');
  assert.equal(f.timers.size, 0);
  f.detach();
});

test('每个正式路由挂载一次提示，主分包均无原生 Toast，统一使用正式确认弹窗', () => {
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
  assert.match(markup, /<root-portal>[\s\S]*<glass-dialog id="notice"/);
  const css = read('styles/glass-dialog.wxss');
  assert.match(css, /\.glass-dialog-btn\.is-primary:not\(\[disabled\]\)::before \{ background: var\(--theme-blue, #0088FF\);/);
});
