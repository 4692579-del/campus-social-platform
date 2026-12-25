const { runSource } = require('./helpers/vm-source');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const base = path.resolve(__dirname, '../miniprogram/components/liquid-glass-switch');
const load = name => require(path.resolve(base, name));
const { TOKENS } = load('./switch-settings');
const { createSwitchSession } = load('./switch-motion');

function createMockCanvas({ available }) {
  let lost = false;
  let frames = [];
  const uniforms = {};
  const names = ['uCanvas', 'uLens', 'uFlex', 'uTrack'];
  const listeners = new Map();
  let uploads = 0;
  const draws = [];
  const gl = new Proxy({
    NO_ERROR: 0,
    get drawingBufferWidth() { return node.width; },
    get drawingBufferHeight() { return node.height; },
    getParameter: name => name === 'VERSION' ? 'WebGL 2.0' : 8,
    getContextAttributes: () => ({ alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true }),
    isContextLost: () => lost,
    createShader: () => ({}),
    createProgram: () => ({}),
    getShaderParameter: () => true,
    getProgramParameter: (_, key) => key === 'ACTIVE_UNIFORMS' ? names.length : true,
    getActiveUniform: (_, i) => ({ name: names[i] }),
    getUniformLocation: (_, name) => name,
    getError: () => 0,
    getExtension: () => ({ loseContext() { lost = true; } }),
    texImage2D() { uploads++; },
    uniform4f(key, ...values) { uniforms[key] = values; },
    drawArrays(_, __, count) {
      assert.equal(count, 3);
      draws.push({ ...uniforms });
    },
  }, { get: (target, prop) => target[prop] ?? (/^[A-Z_0-9]+$/.test(prop) ? prop : () => {}) });
  const node = {
    getContext: () => available ? gl : null,
    requestAnimationFrame(cb) { frames.push(cb); return cb; },
    cancelAnimationFrame(cb) { frames = frames.filter(frame => frame !== cb); },
    addEventListener(name, handler) { listeners.set(name, handler); },
    removeEventListener(name) { listeners.delete(name); },
  };
  return {
    node, draws, uploads: () => uploads,
    tick(now) { frames.shift()?.(now); },
    pending: () => frames.length,
    lose() { lost = true; listeners.get('webglcontextlost')?.({ preventDefault() {} }); },
    restore() { lost = false; listeners.get('webglcontextrestored')?.(); },
  };
}

function mount({ checked = false, initialized = true, deferred = false, disabled = false, available = true, ready = true } = {}) {
  const gpu = createMockCanvas({ available });
  const impacts = [], writes = [];
  const events = [];
  let definition;
  let now = 1000;
  runSource(path.join(base, 'index.js'), {
    Component: value => { definition = value; },
    require: name => name.endsWith('/liquid-glass-lens') ? { defaultClock: () => now } : load(name),
    wx: {
      nextTick: fn => fn(),
      getWindowInfo: () => ({ pixelRatio: 3 }),
      vibrateShort: opts => impacts.push(opts.type),
    },
  });
  const data = Object.fromEntries(Object.entries(definition.properties).map(([key, value]) => [key, value.value]));
  const component = {
    ...definition.methods,
    data: { ...data, ...definition.data, checked, initialized, deferred, disabled },
    setData(patch, done) { writes.push(patch); Object.assign(this.data, patch); done?.(); },
    triggerEvent(name, detail) { events.push([name, detail && { ...detail }]); },
    createSelectorQuery() {
      return {
        select() { return this; }, fields() { return this; },
        exec(fn) { fn([{ node: gpu.node }, { left: 100, top: 200 }]); },
      };
    },
  };
  definition.lifetimes.attached.call(component);
  if (ready) definition.lifetimes.ready.call(component);

  return {
    component, gpu, events, impacts, writes,
    ready() { definition.lifetimes.ready.call(component); },
    setProps(values) {
      Object.assign(component.data, values);
      if ('checked' in values || 'initialized' in values) {
        definition.observers['checked, initialized'].call(component, component.data.checked, component.data.initialized);
      }
      for (const [name, value] of Object.entries(values)) definition.observers[name]?.call(component, value);
    },
    setProp(name, value) { this.setProps({ [name]: value }); },
    touch(phase, x, id = 1, dt = 0) {
      now += dt;
      component['onTouch' + phase]({ timeStamp: now, changedTouches: [{ identifier: id, clientX: 100 + x, clientY: 214 }] });
    },
    step(count = 1) {
      for (let i = 0; i < count; i++) { now += 1000 / 60; gpu.tick(now); }
    },
    hide() { definition.pageLifetimes.hide.call(component); },
    show() { definition.pageLifetimes.show.call(component); },
    detach() { definition.lifetimes.detached.call(component); },
  };
}

test('UiUi 原始尺寸与默认色传入 WebGL2，静态与动画共用几何，无逐帧纹理上传', () => {
  const f = mount({ checked: true });
  assert.equal(f.component.data.webglActive, true);
  assert.equal(f.component.data.trackStyle, 'width:63px;height:28px;');
  assert.equal(f.component.data.thumbStyle, 'top:2px;width:37px;height:24px;');
  assert.equal(f.component.data.thumbLeft, 2);
  assert.equal(f.component.data.thumbRight, 24);
  assert.equal(TOKENS.accent, '#34C759');
  const [u] = f.gpu.draws;
  assert.deepEqual(u.uCanvas, [477, 300, 48, 32]);
  assert.deepEqual(u.uLens, [42.5, 14, 37, 24]);
  assert.deepEqual(u.uFlex, [1, 1, 0, 0]);
  assert.deepEqual(u.uTrack, [52/255,199/255,89/255,1]);
  f.setProp('activeColor', '#4775fa');
  assert.deepEqual(f.gpu.draws.at(-1).uTrack, [71/255,117/255,250/255,1]);
  assert.equal(f.gpu.uploads(), 0);
  f.detach();
});

test('长按收敛后停止调度，保留透镜并能继续拖动，隐藏和卸载终止动画', () => {
  const f = mount();
  f.touch('Start', 20);
  f.step(220);
  assert.equal(f.gpu.pending(), 0);
  assert.equal(f.component.data.motionVisible, true);
  assert.deepEqual(f.gpu.draws.at(-1).uLens, [29 - 26/3, 14, 58, 115/3]);
  assert.deepEqual(f.gpu.draws.at(-1).uFlex, [1, 1, 1, 1]);
  const writes = f.writes.length;
  f.touch('Move', 55);
  f.step(30);
  assert.ok(f.gpu.draws.at(-1).uLens[0] > 42.5);
  assert.equal(f.writes.length, writes);
  f.hide();
  assert.equal(f.gpu.pending(), 0);
  assert.equal(f.component.data.motionVisible, false);
  f.show();
  f.touch('End', 55);
  assert.deepEqual(f.events, []);
  f.touch('Start', 20);
  f.step(3);
  f.detach();
  assert.equal(f.gpu.pending(), 0);
});

test('按压时尺寸越过目标但材质封顶，松手中心临界阻尼抵达终点，触感与提交各一次', () => {
  const f = mount();
  assert.equal(f.component.data.motionVisible, false);
  f.touch('Start', 20);
  f.step(8);
  assert.equal(f.component.data.motionVisible, true);
  assert.ok(f.gpu.draws.at(-1).uLens[2] > 58);
  assert.equal(f.gpu.draws.at(-1).uFlex[3], 1);
  f.touch('End', 20);
  f.component.onSwitchTap();
  assert.deepEqual(f.events, [['change', { value: true, source: 'tap' }]]);
  assert.equal(f.component.data.visualChecked, true);

  f.setProp('checked', true);
  f.step(150);
  assert.deepEqual(f.impacts, ['light']);
  assert.ok(f.gpu.draws.every(u => u.uLens[0] < 43));
  assert.equal(f.gpu.draws.at(-1).uTrack[3], 1);
  assert.equal(f.gpu.draws.at(-1).uFlex[3], 0);
  assert.equal(f.component.data.motionVisible, false);
  assert.equal(f.component.data.restingChecked, true);
  assert.equal(f.gpu.pending(), 0);
  f.detach();
});

test('WebGL2 首帧不切换静止画面，真实状态已知时可以在预热前点击', () => {
  const f = mount({ ready: false });
  assert.equal(f.component.data.webglActive, false);
  f.component.onSwitchTap();
  assert.deepEqual(f.events, [['change', { value: true, source: 'tap' }]]);
  assert.equal(f.component.data.restingChecked, true);
  f.ready();
  assert.equal(f.component.data.webglActive, true);
  assert.equal(f.component.data.motionVisible, false);
  assert.equal(f.component.data.restingChecked, true);
  f.detach();
});

test('首次读取账号状态直接显示真实开关状态，不播放开场跳动', () => {
  const f = mount({ initialized: false, disabled: true });
  f.setProps({ checked: true, initialized: true, disabled: false });
  assert.equal(f.component.data.visualChecked, true);
  assert.equal(f.component.data.restingChecked, true);
  assert.equal(f.component.data.motionVisible, false);
  assert.equal(f.gpu.pending(), 0);
  assert.deepEqual(f.events, []);
  f.detach();
});

test('短拖沿用轻点的待切换目标，第二指及取消不会重复提交', () => {
  const f = mount();
  f.touch('Start', 20);
  f.touch('Start', 0, 2, 15);
  f.touch('End', 0, 2, 10);
  assert.deepEqual(f.events, []);
  f.touch('Move', 28, 1, 10);
  f.step();
  f.touch('End', 29, 1, 6);
  assert.deepEqual(f.events, [['change', { value: true, source: 'drag' }]]);

  f.touch('Start', 48);
  f.touch('Move', 19, 1, 10);
  f.touch('Cancel', 19);
  f.component.onSwitchTap();
  assert.equal(f.events.length, 1);
  f.step(160);
  assert.equal(f.component.data.visualChecked, true);
  f.detach();
});

test('两步验证根据面板状态播放原版开启和关闭动效，期间不重复提交', () => {
  const f = mount({ deferred: true });
  f.touch('Start', 19);
  f.touch('Move', 48, 1, 50);
  f.touch('End', 48, 1, 40);
  assert.deepEqual(f.events, [['change', { value: true, source: 'drag' }]]);
  assert.equal(f.component.data.visualChecked, false);
  f.setProps({ checked: true, blocked: true });
  assert.equal(f.component.data.visualChecked, true);
  f.step(12);
  assert.ok(f.gpu.draws.at(-1).uLens[0] > 38);
  assert.ok(f.gpu.draws.at(-1).uFlex[3] > 0);
  f.step(160);
  assert.equal(f.component.data.restingChecked, true);
  f.setProps({ checked: false, blocked: false });
  f.step(12);
  assert.ok(f.gpu.draws.at(-1).uLens[0] < 25);
  assert.equal(f.gpu.draws.at(-1).uFlex[3], 0);
  assert.equal(f.component.data.motionVisible, true);
  f.step(160);
  assert.equal(f.component.data.restingChecked, false);
  assert.deepEqual(f.events, [['change', { value: true, source: 'drag' }]]);
  f.detach();
});

test('禁用、上下文丢失和缺少 WebGL2 时仍遵守开关状态', () => {
  const disabled = mount({ disabled: true });
  disabled.touch('Start', 20);
  disabled.component.onSwitchTap();
  assert.deepEqual(disabled.events, [['disabledtap', undefined]]);
  disabled.detach();

  const live = mount({ checked: true });
  live.gpu.lose();
  assert.equal(live.component.data.webglActive, false);
  live.gpu.restore();
  assert.equal(live.component.data.webglActive, true);
  live.hide();
  assert.equal(live.gpu.pending(), 0);
  live.show();
  assert.equal(live.component.data.visualChecked, true);
  live.detach();

  const fallback = mount({ available: false });
  fallback.component.onSwitchTap();
  assert.equal(fallback.component.data.webglActive, false);
  assert.equal(fallback.component.data.visualChecked, true);
  assert.deepEqual(fallback.events, [['change', { value: true, source: 'tap' }]]);
  fallback.detach();
});

test('开关和轨道独立临界阻尼，60/120 Hz 同时刻对齐，程序变更不抬起', () => {
  const critical = (t, response) => {
    const wt = 2 * Math.PI * t / response;
    return 1 - (1 + wt) * Math.exp(-wt);
  };
  for (const rate of [60, 120]) {
    for (const on of [true, false]) {
      const session = createSwitchSession(!on);
      for (let i = 1; i <= rate / 2; i++) {
        session.step(on, 1 / rate);
        const { center, lens, well } = session.frame();
        const travel = critical(i/rate, .3);
        const tint = critical(i/rate, on ? .68 : .4);
        assert.ok(Math.abs(center - (on ? 20.5 + travel*22 : 42.5 - travel*22)) < 1e-10);
        assert.ok(Math.abs(well - (on ? tint : 1-tint)) < 1e-10);
        assert.equal(lens.lift, 0);
        assert.equal(lens.w, 37);
      }
    }
  }
});

test('每次越过 25pt 后重置拖动起点，反向拖回不提交，不重复触发触感', () => {
  const f = mount();
  f.touch('Start',20);
  f.touch('Move',45);
  f.step(8);
  assert.equal(f.gpu.draws.at(-1).uTrack[3], 0);
  f.touch('Move',46);
  f.step(8);
  const partial = f.gpu.draws.at(-1).uTrack[3];
  assert.ok(partial > 0 && partial < 1);
  f.touch('Move',21);
  assert.deepEqual(f.impacts,['light']);
  f.touch('Move',20);
  f.step(8);
  assert.ok(f.gpu.draws.at(-1).uTrack[3] < partial);
  f.touch('End',20);
  f.component.onSwitchTap();
  assert.deepEqual(f.impacts,['light','light']);
  assert.deepEqual(f.events,[]);
  f.detach();
});

test('确认中不预先变色，上下文丢失或 blocked 打断拖动后不接收迟到的点击', () => {
  for (const block of [false,true]) {
    const f = mount({deferred:true});
    f.touch('Start',20);
    f.touch('Move',60);
    f.step(20);
    assert.equal(f.gpu.draws.at(-1).uTrack[3], 0);
    if (block) { f.setProp('blocked',true); f.setProp('blocked',false); }
    else { f.gpu.lose(); f.gpu.restore(); }
    f.touch('End',60);
    f.component.onSwitchTap();
    assert.deepEqual(f.events,[]);
    assert.deepEqual(f.impacts,[]);
    f.detach();
  }
});

test('设置页的两个开关继续共用原版渲染组件，样式层只做静态布局', () => {
  const settings = path.resolve(base, '../../pages/settings/section');
  const wxml = fs.readFileSync(settings + '.wxml', 'utf8');
  const switchMarkup = fs.readFileSync(path.join(base, 'index.wxml'), 'utf8');
  const json = JSON.parse(fs.readFileSync(settings + '.json', 'utf8'));
  assert.equal(json.usingComponents['liquid-glass-switch'], '/components/liquid-glass-switch/index');
  assert.equal(wxml.match(/<liquid-glass-switch/g)?.length, 2);
  assert.equal(wxml.match(/initialized="{{!!security}}"/g)?.length, 2);
  assert.match(wxml, /\bdeferred="{{true}}"/);
  assert.match(switchMarkup, /lgs-gl-canvas {{motionVisible \? 'is-gl-visible'/);
  assert.doesNotMatch(switchMarkup, /<regular-glass\b/);
  assert.match(fs.readFileSync(path.join(base, 'index.wxss'), 'utf8'), /\.lgs-thumb-fallback\s*\{[^}]*background:\s*#fff;/);
  assert.doesNotMatch(fs.readFileSync(path.join(base, 'index.wxss'), 'utf8'), /@keyframes|\b(?:animation|transition):/);
});
