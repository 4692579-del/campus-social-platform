const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { saveBlur } = require('../miniprogram/utils/dock-blur');
const { glassMaterialStyle } = require('../miniprogram/utils/dock-transparency');

function fixture(deferRender = false, component = 'navigation-back') {
  let definition, now = 0;
  const timers = new Map();
  const events = [], renders = [];
  const timersContext = {
    Date: { now: () => now },
    setTimeout(fn, delay) { timers.set(fn, now + delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  };
  const press = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../miniprogram/utils/glass-button-press'), 'utf8'), { ...timersContext, module: press });
  const storage = new Map();
  const api = { getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value) };
  const componentPath = component === 'profile-nav-button' ? '../miniprogram/pages/profile/components' : '../miniprogram/components';
  vm.runInNewContext(fs.readFileSync(require.resolve(`${componentPath}/${component}/index`), 'utf8'), {
    Component: value => { definition = value; }, wx: api,
    require: name => name.endsWith('/glass-button-press') ? press.exports : require(`../miniprogram/${name.replace('../../', '')}`),
  });
  const button = { ...definition.methods, data: { ...definition.data, disabled: false, previewBlur: -1 },
    setData(patch, done) { Object.assign(this.data, patch); if (done) { if (deferRender) renders.push(done); else done(); } },
    triggerEvent: name => events.push(name) };
  return { button, timers, events, renders, api,
    attach() { definition.lifetimes.attached.call(button); },
    previewBlur(value) { button.data.previewBlur = value; button.updatePreviewBlur(value); },
    press() { button.onPressStart({ touches: [{}] }); },
    lift() { button.onPressEnd({ touches: [] }); },
    disable() { button.data.disabled = true; definition.observers.disabled.call(button, true); },
    hide() { definition.pageLifetimes.hide.call(button); },
    detach() { definition.lifetimes.detached.call(button); },
    advance(ms) {
      const end = now + ms;
      for (const [fn, time] of timers) {
        if (time > end) continue;
        now = time; timers.delete(fn); fn();
      }
      now = end;
    },
  };
}

test('共用返回键读取玻璃设置、跟随预览并在卸载时取消订阅', () => {
  const f = fixture();
  saveBlur(f.api, 3);
  f.attach();
  assert.equal(f.button.data.glassStyle, glassMaterialStyle(3));
  saveBlur(f.api, 13);
  assert.equal(f.button.data.glassStyle, glassMaterialStyle(13));
  f.previewBlur(7.25);
  saveBlur(f.api, 9);
  assert.equal(f.button.data.glassStyle, glassMaterialStyle(7.25));
  f.previewBlur(-1);
  assert.equal(f.button.data.glassStyle, glassMaterialStyle(9));
  f.detach();
  saveBlur(f.api, 3);
  assert.equal(f.button.data.glassStyle, glassMaterialStyle(9));
});

test('轻点共用返回键达到最大放大和高亮时即开始返回', () => {
  const f = fixture();
  f.press(); f.advance(35); f.lift();
  f.button.onBack(); f.button.onBack();
  f.advance(134);
  assert.equal(f.button.data.glassPressed, true);
  assert.deepEqual(f.events, []);
  f.advance(1);
  assert.equal(f.button.data.glassPressed, false);
  assert.deepEqual(f.events, ['back']);
});

test('长按持续高亮，已充分放大时松手直接返回，取消的触摸只复位', () => {
  const held = fixture();
  held.press(); held.advance(1000);
  assert.equal(held.button.data.glassPressed, true);
  assert.deepEqual(held.events, []);
  held.lift(); held.button.onBack();
  assert.equal(held.button.data.glassPressed, false);
  assert.deepEqual(held.events, ['back']);
  const cancelled = fixture();
  cancelled.press(); cancelled.button.onPressCancel();
  assert.equal(cancelled.button.data.glassPressed, false);
  cancelled.press(); cancelled.lift(); cancelled.advance(1000);
  assert.equal(cancelled.button.data.glassPressed, false);
  assert.deepEqual(cancelled.events, []);
});

test('个人主页三个顶栏按钮共用峰值触发，并分别接回各自的入口', () => {
  const profile = fs.readFileSync('miniprogram/pages/profile/index.wxml', 'utf8');
  assert.match(profile, /<profile-nav-button[^>]*class="profile-menu-toggle"[^>]*bind:activate="backToHome"/);
  assert.match(profile, /<profile-nav-button[^>]*class="profile-search-button"[^>]*fade-opacity="{{navActionsOpacity}}"[^>]*disabled="{{navActionsOpacity === 0}}"[^>]*bind:activate="openSearch"/);
  assert.match(profile, /<profile-nav-button[^>]*class="profile-more-button"[^>]*diameter="{{navButtonHeight \+ 8}}"[^>]*fade-opacity="{{navActionsOpacity}}"[^>]*bind:activate="openProfileUserMenu"/);
  assert.doesNotMatch(profile, /class="profile-user-menu"/);
  const navButton = fs.readFileSync('miniprogram/pages/profile/components/profile-nav-button/index.wxml', 'utf8');
  assert.match(navButton, /<button[\s\S]*?opacity: {{fadeOpacity}};/);
  const f = fixture(false, 'profile-nav-button');
  f.press(); f.lift(); f.button.activateAfterPress();
  f.advance(169); assert.equal(f.button.data.glassPressed, true); assert.deepEqual(f.events, []);
  f.advance(1); assert.equal(f.button.data.glassPressed, false); assert.deepEqual(f.events, ['activate']);
});

test('放大从视图更新后计时，隐藏时取消未完成的返回', () => {
  const f = fixture(true);
  f.button.onBack(); f.advance(500);
  assert.equal(f.button.data.glassPressed, true); assert.equal(f.timers.size, 0);
  f.renders.shift()(); f.advance(169);
  assert.equal(f.button.data.glassPressed, true); assert.deepEqual(f.events, []);
  f.hide(); f.advance(500);
  assert.equal(f.button.data.glassPressed, false);
  assert.deepEqual(f.events, []);
});

test('按压返回过渡期间禁用或离开页面时不触发迟到返回', () => {
  for (const cancel of ['disable', 'hide', 'detach']) {
    const f = fixture();
    f.button.onBack();
    f[cancel]();
    f.advance(1000);
    assert.deepEqual(f.events, [], cancel);
  }
});
