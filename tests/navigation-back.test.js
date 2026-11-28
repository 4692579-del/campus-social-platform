const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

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
  vm.runInNewContext(fs.readFileSync(require.resolve(`../miniprogram/components/${component}/index`), 'utf8'), {
    Component: value => { definition = value; }, require: () => press.exports,
  });
  const button = { ...definition.methods, data: { disabled: false, glassPressed: false },
    setData(patch, done) { Object.assign(this.data, patch); if (done) { if (deferRender) renders.push(done); else done(); } },
    triggerEvent: name => events.push(name) };
  return { button, timers, events, renders,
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

test('个人主页返回键和搜索键共用峰值触发，并分别接回各自的导航入口', () => {
  const profile = fs.readFileSync('miniprogram/pages/profile/index.wxml', 'utf8');
  assert.match(profile, /<profile-nav-button[^>]*class="profile-menu-toggle"[^>]*bind:activate="backToHome"/);
  assert.match(profile, /<profile-nav-button[^>]*class="profile-search-button"[^>]*bind:activate="openSearch"/);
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
