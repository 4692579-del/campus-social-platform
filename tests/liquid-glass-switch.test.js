const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const base = path.resolve(__dirname, '../miniprogram/components/liquid-glass-switch');
const load = name => require(path.resolve(base, name));
const { VERTEX, FRAGMENT, UNIFORMS } = load('./switch-shader');
const { UNIT, TOKENS } = load('./switch-settings');
const { createSwitchSession } = load('./switch-motion');

function createMockCanvas({ available, typedUpload }) {
  let lost = false;
  let frames = [];
  let block;
  let error = 0;
  const listeners = new Map();
  const uploads = [];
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
    createBuffer: () => ({}),
    createTexture: () => ({}),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getUniformBlockIndex: () => 0,
    getUniformIndices: (_, names) => names.map(name => UNIFORMS.indexOf(name)),
    getActiveUniforms: (_, indices) => indices.map(i => i * 16),
    getActiveUniformBlockParameter: () => UNIFORMS.length * 16,
    getUniformLocation: (_, name) => name,
    getError() { const value = error; error = 0; return value; },
    getExtension: () => ({ loseContext() { lost = true; } }),
    texImage2D(...args) {
      if (typedUpload && args.length === 6) { error = 1281; return; }
      uploads.push(args);
    },
    bufferSubData(_, __, values) { block = values.slice(); },
    drawArrays(_, __, count) {
      assert.equal(count, 6);
      draws.push(Object.fromEntries(UNIFORMS.map((key, i) => [key, Array.from(block.slice(i * 4, i * 4 + 4))])));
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
    node, draws, uploads,
    tick(now) { frames.shift()?.(now); },
    pending: () => frames.length,
    lose() { lost = true; listeners.get('webglcontextlost')?.({ preventDefault() {} }); },
    restore() { lost = false; listeners.get('webglcontextrestored')?.(); },
  };
}

function mount({ checked = false, initialized = true, deferred = false, disabled = false, available = true, typedUpload = false, ready = true } = {}) {
  const gpu = createMockCanvas({ available, typedUpload });
  const fills = [];
  const events = [];
  let definition;
  let now = 1000;
  const context = {
    setTransform() {}, clearRect() {}, beginPath() {}, roundRect() {}, save() {}, restore() {},
    fill() { fills.push([this.fillStyle, this.globalAlpha]); },
    getImageData(_, __, width, height) {
      const data = new Uint8ClampedArray(width * height * 4);
      data.set([120, 80, 40, 128]);
      return { data };
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(base, 'index.js'), 'utf8'), {
    Component: value => { definition = value; },
    require: name => name.endsWith('/liquid-glass-lens') ? { defaultClock: () => now } : load(name),
    wx: {
      nextTick: fn => fn(),
      getWindowInfo: () => ({ pixelRatio: 3 }),
      createOffscreenCanvas: () => ({ getContext: () => context }),
    },
  });
  const data = Object.fromEntries(Object.entries(definition.properties).map(([key, value]) => [key, value.value]));
  const component = {
    ...definition.methods,
    data: { ...data, ...definition.data, checked, initialized, deferred, disabled },
    setData(patch, done) { Object.assign(this.data, patch); done?.(); },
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
    component, gpu, events, fills,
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

test('使用固定版本原版 GLSL、Canvas2D 轨道和真实 WebGL2 drawArrays', () => {
  const sha = text => createHash('sha256').update(text).digest('hex');
  assert.equal(sha(VERTEX), '691a301dc7f0e7ce66f933e144fadaa37d39b97a610721644f0a18da6e6dda37');
  assert.equal(sha(FRAGMENT), '39c65a27e6ed8e91921f5d511448d195812ea46f5bb4c144036df428d893349a');
  const f = mount({ checked: true });
  assert.equal(f.component.data.webglActive, true);
  const [u] = f.gpu.draws;
  assert.equal(u.uFrost[0], 1);
  assert.deepEqual(u.uCenter.slice(0, 2), [152, 80]);
  assert.equal(u.uUnit[0], Math.fround(UNIT * 3));
  assert.deepEqual(f.fills.map(fill => fill[0]), [TOKENS.track, TOKENS.accent]);
  assert.equal(f.gpu.uploads.at(-1).length, 6);
  f.detach();
});

test('宿主拒绝跨画布纹理时，像素上传保留预乘透明度和 Y 方向', () => {
  const f = mount({ typedUpload: true });
  assert.equal(f.component.data.webglActive, true);
  const source = f.gpu.uploads.at(-1);
  assert.equal(source.length, 9);
  const [, , , width, height, , , , pixels] = source;
  assert.deepEqual(Array.from(pixels.slice((height - 1) * width * 4, (height - 1) * width * 4 + 4)), [60, 40, 20, 128]);
  f.detach();
});

test('网站弹簧按压抬起透镜，翻转掠过终点后收回白色滑块', () => {
  const f = mount();
  assert.equal(f.component.data.motionVisible, false);
  f.touch('Start', 20);
  f.step(8);
  assert.equal(f.component.data.motionVisible, true);
  assert.ok(f.gpu.draws.at(-1).uFrost[0] < 0.5);
  assert.ok(f.gpu.draws.at(-1).uLight[3] > 0);
  f.touch('End', 20);
  f.component.onSwitchTap();
  assert.deepEqual(f.events, [['change', { value: true, source: 'tap' }]]);
  assert.equal(f.component.data.visualChecked, true);

  f.setProp('checked', true);
  f.step(100);
  assert.ok(f.gpu.draws.some(u => u.uCenter[0] > 152));
  assert.deepEqual(f.gpu.draws.at(-1).uCenter.slice(0, 2), [152, 80]);
  assert.equal(f.gpu.draws.at(-1).uFrost[0], 1);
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

test('原版快速甩动可在半程之前切换，第二指及取消不会重复提交', () => {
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
  f.step(100);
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
  assert.ok(f.gpu.draws.at(-1).uCenter[0] > 105);
  assert.ok(f.gpu.draws.at(-1).uFrost[0] < 1);
  f.step(100);
  assert.equal(f.component.data.restingChecked, true);
  f.setProps({ checked: false, blocked: false });
  f.step(12);
  assert.ok(f.gpu.draws.at(-1).uCenter[0] < 152);
  assert.equal(f.component.data.motionVisible, true);
  f.step(100);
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

test('原版开关连续运行的透镜位置、尺寸和折射可确定复现', () => {
  const session = createSwitchSession(false);
  const frames = Array.from({ length: 12 }, () => {
    session.step(true, 1 / 60);
    const { x, hx, refract } = session.frame().lens;
    return [x, hx, refract].map(n => Number(n.toFixed(6)));
  });
  assert.deepEqual([frames[0], frames[5], frames[11]], [[106.304745,41.20974,0.41872],[129.969835,54.201479,11.177451],[150.369146,63.448507,26]]);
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
  assert.doesNotMatch(fs.readFileSync(path.join(base, 'index.wxss'), 'utf8'), /@keyframes|\b(?:animation|transition):/);
});
