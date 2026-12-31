const { runSource } = require('./helpers/vm-source');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const tabPageLayout = require('../miniprogram/utils/tab-page-layout');
const tabsSettings = require('../miniprogram/components/home-glass-tabs/tabs-settings');
const tabsMotion = require('../miniprogram/components/home-glass-tabs/tabs-motion');
const tabsRenderer = require('../miniprogram/components/home-glass-tabs/tabs-renderer');

const HOME_TABS = [
  { key: 'square', label: '动态广场' },
  { key: 'campus', label: '校园圈' },
  { key: 'following', label: '关注' },
];

function createMockWebgl2Canvas(options = {}) {
  let lost = false;
  let rafSeq = 0;
  const rafQueue = new Map();
  const listeners = new Map();
  const shaders = [];
  const uniformValues = {};
  let texUploadCount = 0;
  let drawCount = 0;
  let readbackAlpha = 255;
  let pixelReads = 0;
  let loseContextCount = 0;

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ACTIVE_UNIFORMS: 0x8b86,
    VERSION: 0x1f02,
    ALPHA_BITS: 0x0d55,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    RGBA8: 0x8058,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    COLOR_BUFFER_BIT: 0x4000,
    BLEND: 0x0be2,
    DITHER: 0x0bd0,
    TRIANGLES: 0x0004,
    NO_ERROR: 0,
    get drawingBufferWidth() { return node.width; },
    get drawingBufferHeight() { return node.height; },
    isContextLost: () => lost,
    getParameter(param) {
      if (param === gl.VERSION) return 'WebGL 2.0 (OpenGL ES 3.0)';
      if (param === gl.ALPHA_BITS) return 8;
      return 0;
    },
    getContextAttributes: () => ({
      alpha: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      antialias: false,
    }),
    texStorage2D() {},
    createVertexArray: () => ({}),
    bindVertexArray() {},
    deleteVertexArray() {},
    createTexture: () => ({}),
    activeTexture() {},
    bindTexture() {},
    texParameteri() {},
    texImage2D() { texUploadCount++; },
    deleteTexture() {},
    createShader: type => ({ type, source: '' }),
    shaderSource(shader, source) { shader.source = source; shaders.push(source); },
    compileShader() {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader() {},
    createProgram: () => ({ uniforms: [] }),
    attachShader(program, shader) {
      if (shader.type === gl.FRAGMENT_SHADER) {
        const matches = [...shader.source.matchAll(/uniform\s+\w+\s+(\w+);/g)];
        program.uniforms = matches.map(m => m[1]);
      }
    },
    linkProgram() {},
    getProgramParameter(program, pname) {
      if (pname === gl.LINK_STATUS) return true;
      if (pname === gl.ACTIVE_UNIFORMS) return program.uniforms.length;
      return 0;
    },
    getProgramInfoLog: () => '',
    getActiveUniform: (program, i) => ({ name: program.uniforms[i] }),
    getUniformLocation: (_, name) => name,
    useProgram() {},
    deleteProgram() {},
    uniform1i(loc, v) { if (loc) uniformValues[loc] = v; },
    uniform1f(loc, v) { if (loc) uniformValues[loc] = v; },
    uniform2f(loc, a, b) { if (loc) uniformValues[loc] = [a, b]; },
    uniform3f(loc, a, b, c) { if (loc) uniformValues[loc] = [a, b, c]; },
    uniform4f(loc, a, b, c, d) { if (loc) uniformValues[loc] = [a, b, c, d]; },
    viewport() {},
    disable() {},
    clearColor() {},
    clear() {},
    drawArrays() {
      drawCount++;
      options.onDraw?.({ drawCount, uniformValues: { ...uniformValues } });
    },
    readPixels(_x, _y, _w, _h, _format, _type, data) { pixelReads++; data[3] = readbackAlpha; },
    getError: () => 0,
    getExtension(name) {
      if (name === 'WEBGL_lose_context') {
        return { loseContext() { loseContextCount++; lost = true; } };
      }
      return null;
    },
  };

  const node = {
    width: 0,
    height: 0,
    getContext(type) {
      if (options.disableWebgl2 || type !== 'webgl2') return null;
      return gl;
    },
    requestAnimationFrame(cb) {
      const id = ++rafSeq;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      rafQueue.delete(id);
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
  };

  return {
    node,
    gl,
    shaders,
    uniformValues,
    rafQueue,
    get texUploadCount() { return texUploadCount; },
    get drawCount() { return drawCount; },
    get pixelReads() { return pixelReads; },
    setReadbackAlpha(alpha) { readbackAlpha = alpha; },
    get loseContextCount() { return loseContextCount; },
    flushFrame() {
      const next = rafQueue.entries().next();
      if (next.done) return false;
      const [id, cb] = next.value;
      rafQueue.delete(id);
      cb();
      return true;
    },
    triggerContextLost() {
      lost = true;
      listeners.get('webglcontextlost')?.({ preventDefault() {} });
    },
    triggerContextRestored() {
      lost = false;
      listeners.get('webglcontextrestored')?.();
    },
  };
}

function createTabsHarness(options = {}) {
  let now = options.initialNow ?? 1000;
  const clock = () => now;
  const events = [];
  const timers = new Map();
  let timerSeq = 0;

  const wxApi = {
    createOffscreenCanvas: ({ width, height }) => ({ getContext: () => ({
      clearRect() {}, scale() {}, fillText() {}, measureText: () => ({}),
      getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }),
    }) }),
    getWindowInfo: () => ({ pixelRatio: options.dpr ?? 2, windowWidth: options.windowWidth ?? 375, windowHeight: 812 }),
    nextTick: cb => cb(),
  };

  let definition;
  runSource(path.join(__dirname, '../miniprogram/components/home-glass-tabs/index.js'), {
    Component: value => { definition = value; },
    require: name => {
      if (name === '../../utils/tab-page-layout') return tabPageLayout;
      if (name === './tabs-settings') return tabsSettings;
      if (name === './tabs-renderer') return tabsRenderer;
      if (name === './tabs-motion') return { ...tabsMotion, createTabsSession: () => tabsMotion.createTabsSession(clock) };
      throw new Error('Unexpected require: ' + name);
    },
    setTimeout: (cb, delay) => {
      const id = ++timerSeq;
      timers.set(id, { delay, run: () => { timers.delete(id); cb(); } });
      return id;
    },
    clearTimeout: id => timers.delete(id),
    wx: wxApi,
  });

  let glMock = createMockWebgl2Canvas({
    disableWebgl2: options.disableWebgl2,
    onDraw: info => options.onDraw?.(comp, info),
  });

  const comp = {
    ...definition.methods,
    data: {
      ...structuredClone(definition.data),
      glassTrack: options.glassTrack ?? true,
      tabs: HOME_TABS,
      activeKey: 'square',
      activeIndex: 0,
      active: true,
      blocked: false,
    },
    triggerEvent(name, detail) {
      events.push({ name, detail });
      if (name === 'change') {
        this.setProps({ activeKey: detail.key, activeIndex: detail.index });
      }
    },
    setProps(patch) {
      const prev = { ...this.data };
      Object.assign(this.data, patch);
      if ('tabs' in patch) definition.observers.tabs.call(this);
      if ('activeIndex' in patch && patch.activeIndex !== prev.activeIndex) {
        definition.observers.activeIndex.call(this, patch.activeIndex);
      }
      if ('active' in patch && patch.active !== prev.active) {
        definition.observers.active.call(this, patch.active);
      }
      if ('blocked' in patch && patch.blocked !== prev.blocked) {
        definition.observers.blocked.call(this, patch.blocked);
      }
    },
    setData(values, cb) {
      Object.assign(this.data, values);
      cb?.();
    },
    createSelectorQuery() {
      const ops = [];
      const q = {
        select(selector) {
          return {
            fields() { ops.push({ type: 'fields', selector }); return q; },
            boundingClientRect(cb) { ops.push({ type: 'rect', selector, cb }); return q; },
          };
        },
        exec(cb) {
          const results = ops.map(op => {
            if (op.selector === '#home-tabs-webgl') {
              return comp.data.canvasMounted ? {
                node: glMock.node, width: '383px', height: '73px', left: -4, top: 82,
              } : null;
            }
            if (op.selector === '.hgt-root') {
              const rect = { width: 347, height: 37, left: 14, top: 100, ...options.rect };
              op.cb?.(rect);
              return rect;
            }
            return null;
          });
          cb?.(results);
        },
      };
      return q;
    },
  };

  return {
    comp,
    events,
    timers,
    get glMock() { return glMock; },
    replaceCanvasMock() {
      glMock = createMockWebgl2Canvas({ onDraw: info => options.onDraw?.(comp, info) });
      return glMock;
    },
    get now() { return now; },
    advance(ms) { now += ms; },
    mount() {
      definition.lifetimes.attached.call(comp);
      definition.lifetimes.ready.call(comp);
    },
    show: () => definition.pageLifetimes.show.call(comp),
    hide: () => definition.pageLifetimes.hide.call(comp),
    resize: () => definition.pageLifetimes.resize.call(comp),
    detach: () => definition.lifetimes.detached.call(comp),
  };
}

test('创作指标数值更新时保留拖动，仅在内容变化时更新折射图集', () => {
  const h = createTabsHarness({ glassTrack: false });
  const { comp } = h;
  const tabs = n => ['发布', '互动', '获赞'].map((key, i) => ({
    key, label: key + ' ' + (n + i), dynamic: true,
  }));
  Object.assign(comp.data, { tabs: tabs(30), activeKey: '发布', leftRpx: 34 });
  h.mount();
  comp.onTabTouchStart({ currentTarget: { dataset: { index: 0 } },
    touches: [{ clientX: 65, clientY: 110, identifier: 1 }] });
  const held = comp._glassTouch;
  assert.ok(held);
  comp.setProps({ tabs: tabs(32) });
  assert.equal(comp._glassTouch, held);
  assert.equal(h.glMock.texUploadCount, 4);
  comp.setProps({ tabs: tabs(32) });
  assert.equal(h.glMock.texUploadCount, 4);
  h.detach();
});

test('个人主页两段滑块按左距定位，吸顶后仍能点按和拖动，离场释放画布', () => {
  const h = createTabsHarness({ glassTrack: false, rect: { left: 391, top: 520, width: 172, height: 30 } });
  const { comp } = h;
  Object.assign(comp.data, { compact: true, leftRpx: 32, tabs: HOME_TABS.slice(0, 2) });
  h.mount();
  assert.equal(comp.data.trackLeft, 16);
  assert.equal(comp.data.webglActive, true);
  const point = clientX => ({ identifier: 1, clientX, clientY: 110 });
  const gesture = (index, start, end) => {
    comp.onTabTouchStart({ currentTarget: { dataset: { index } }, touches: [point(start)] });
    comp.onTabTouchEnd({ touches: [], changedTouches: [point(end)] });
  };
  gesture(0, 55, 130);
  assert.equal(comp.data.activeKey, 'campus');
  comp.setProps({ active: false });
  assert.equal(comp._glCanvas, null);
  assert.equal(comp.data.webglActive, false);
  h.replaceCanvasMock();
  comp.setProps({ active: true });
  assert.equal(comp.data.webglActive, true);
  gesture(0, 55, 55);
  assert.equal(comp.data.activeKey, 'square');
  h.detach();
});

test('顶部轨道填满原有 74rpx，WebGL 和回退胶囊四周各留 6rpx', () => {
  const css = fs.readFileSync(path.join(__dirname, '../miniprogram/components/home-glass-tabs/index.wxss'), 'utf8');
  assert.match(css, /\.hgt-root\s*\{[^}]*height: 74rpx;/);
  assert.match(css, /\.hgt-root:not\(\.has-glass-track\):not\(\.is-webgl-active\)::before\s*\{[^}]*inset: 0;/);
  assert.match(css, /\.hgt-pill-fallback\s*\{[^}]*top: 6rpx;\s*bottom: 6rpx;/);
  assert.match(css, /\.hgt-pill-fallback::before\s*\{[^}]*inset: 0 6rpx;/);
  assert.match(tabsRenderer.TABS_FRAG, /capsule\(p - uLayout\.xy \* \.5, uLayout\.xy\)/);
  for (const windowWidth of [360, 375, 430]) {
    const height = Math.round(windowWidth * 74 / 750);
    const width = windowWidth * 694 / 750;
    const h = createTabsHarness({ windowWidth, rect: { width, height } });
    h.mount();
    const { uLayout, uLens } = h.glMock.uniformValues;
    assert.equal(uLayout[1], height);
    assert.equal(uLens[1], height / 2);
    const gap = (height - uLens[3]) / 2;
    assert.ok(Math.abs(gap - windowWidth * 6 / 750) < .001);
    assert.ok(Math.abs(uLens[0] - uLens[2] / 2 - gap) < .001);
    h.comp.onTabTap({ currentTarget: { dataset: { key: 'following', index: 2 } } });
    drain(h);
    const [x, , w] = h.glMock.uniformValues.uLens;
    assert.ok(Math.abs(width - x - w / 2 - gap) < .001);
    h.detach();
  }
});

test('首页和消息页共用默认浅灰轨道，保留拖动折射和文字图集', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '../miniprogram', file), 'utf8');
  for (const page of ['home', 'inbox']) {
    const tabs = read('pages/' + page + '/panel.wxml').match(/<home-glass-tabs[^>]*>/);
    assert.ok(tabs, page);
    assert.doesNotMatch(tabs[0], /glass-track/);
  }
  assert.match(read('components/home-glass-tabs/index.js'), /glassTrack: \{ type: Boolean, value: false \}/);
  assert.match(read('components/home-glass-tabs/index.wxml'), /<regular-glass wx:if="{{glassTrack}}"[^>]*fixed pill/);
  const homeCss = read('pages/home/panel.wxss');
  assert.match(homeCss, /\.home-header\s*\{[^}]*background: #fff;/);
  assert.doesNotMatch(homeCss, /\.home-header\s*\{[^}]*border-bottom:/);
  assert.doesNotMatch(homeCss, /home-haze/);
  assert.match(read('pages/home/panel.wxml'), /compact: chromeCompact[^>]*headerMotion\.sync/);
  assert.match(tabsRenderer.TABS_FRAG, /glassLight\(d, shifted, glassNormal\(q\), 1\.\)/);
  assert.match(tabsRenderer.TABS_FRAG, /mix\(track\(glass\), track\(glass \+ warp\), lift\)/);
  assert.match(tabsRenderer.TABS_FRAG, /sampleRefractedText\(samplePoint, offset\)/);
  const inbox = createTabsHarness({ glassTrack: false });
  inbox.mount();
  assert.equal(inbox.glMock.uniformValues.uGlassTrack, 0);
  inbox.detach();
});

test('顶部标签复用静态与选中文字纹理，滑动保留轨道和边缘折射', () => {
  assert.doesNotMatch(tabsRenderer.TABS_FRAG, /uPremult|uOutline/);
  assert.match(tabsRenderer.TABS_FRAG, /sampleRefractedText/);
  assert.match(tabsRenderer.TABS_FRAG, /depth \/ \(14\.\*lift\)/);
  // 常驻壳面板不使用 display:none 隐藏以保护 WebGL2 画布，搜索页视频由 cuiPromoMounted 在隐藏后卸载防止穿透与黑闪
  const shellWxml = fs.readFileSync(path.join(__dirname, '../miniprogram/shell/main.wxml'), 'utf8');
  assert.doesNotMatch(shellWxml, /\shidden="/);
  const searchWxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/search/panel.wxml'), 'utf8');
  assert.match(searchWxml, /<video\s+wx:if="\{\{cuiPromoMounted\}\}"\s+id="cui-promo"/);

  const draws = [];
  const h = createTabsHarness({ onDraw: (_, info) => draws.push(info.uniformValues) });
  h.mount();

  assert.equal(h.comp.data.webglActive, true);
  assert.equal(h.glMock.texUploadCount, 2);
  const restUniforms = draws.at(-1);
  assert.equal(restUniforms.uGlassTrack, 1);
  assert.deepEqual(restUniforms.uBox.slice(0, 2), [173.5, 18.5]);
  assert.deepEqual(restUniforms.uLens, [57.5,18.5,109,31]);
  assert.equal(restUniforms.uFlex[3], 0);
  h.comp.onTabTap({ currentTarget: { dataset: { key: 'following', index: 2 } } });
  h.advance(160);
  assert.equal(h.glMock.flushFrame(), true);
  const midUniforms = draws.at(-1);
  assert.ok(midUniforms.uFlex[3] > .90);
  assert.ok(midUniforms.uLens[3] > 45);
  drain(h);
  assert.equal(draws.at(-1).uFlex[3], 0);
  assert.equal(h.glMock.texUploadCount, 2);
  assert.equal(h.glMock.pixelReads, 0);
  h.detach();
  assert.equal(h.glMock.loseContextCount, 1);
});

function drain(h) {
  for (let i = 0; i < 260 && h.glMock.rafQueue.size; i++) {
    h.advance(16);
    h.glMock.flushFrame();
  }
  assert.equal(h.glMock.rafQueue.size, 0);
}

test('连续跨栏切换保留已绘制中心和速度，外部切换不触发额外点击或抬起', () => {
  const h = createTabsHarness();
  h.mount();
  const tap = index => h.comp.onTabTap({ currentTarget: { dataset: { index } } });
  tap(2);
  h.advance(90);
  h.glMock.flushFrame();
  const from = h.glMock.uniformValues.uLens[0];
  assert.ok(from > 60 && from < 289);
  tap(0);
  assert.equal(h.glMock.uniformValues.uLens[0], from);
  h.advance(2);
  h.glMock.flushFrame();
  assert.ok(h.glMock.uniformValues.uLens[0] > from);
  drain(h);
  assert.equal(h.glMock.uniformValues.uLens[0], 57.5);
  h.comp.setProps({ activeIndex: 1 });
  h.advance(100);
  h.glMock.flushFrame();
  assert.ok(h.glMock.uniformValues.uLens[0] > 100);
  assert.equal(h.glMock.uniformValues.uFlex[3], 0);
  drain(h);
  assert.equal(h.glMock.uniformValues.uLens[0], 173);
  assert.equal(h.events.length, 2);
  h.detach();
});

test('已选标签同步抬起、越界阻尼、松手按手指所在分段切换，拦截合成 tap', () => {
  const h = createTabsHarness();
  h.mount();
  const point = clientX => ({ identifier: 1, clientX, clientY: 118 });
  const start = index => h.comp.onTabTouchStart({
    currentTarget: { dataset: { index } }, touches: [point(71 + 116*index)],
  });
  start(0);
  assert.ok(h.comp._glassTouch.lifted);
  drain(h);
  assert.deepEqual(h.glMock.uniformValues.uLens, [57.5,18.5,135,47]);
  h.comp.onTabTouchMove({ touches: [point(-120)] });
  drain(h);
  const x = h.glMock.uniformValues.uLens[0];
  assert.ok(x > 45.5 && x < 50);
  h.comp.onTabTouchMove({ touches: [point(183)] });
  h.comp.onTabTouchEnd({ touches: [], changedTouches: [point(183)] });
  h.comp.onTabTap({ currentTarget: { dataset: { index: 2 } } });
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].detail.key, 'campus');
  assert.equal(h.events[0].detail.source, 'drag');
  drain(h);
  assert.equal(h.glMock.uniformValues.uFlex[3], 0);
  start(1);
  h.comp.setProps({ blocked: true });
  h.comp.onTabTouchEnd({ touches: [], changedTouches: [point(301)] });
  drain(h);
  assert.equal(h.events.length, 1);
  h.comp.setProps({ blocked: false });
  start(2);
  assert.equal(h.comp._glassTouch.lifted, false);
  h.comp.onTabTouchEnd({ touches: [], changedTouches: [point(303)] });
  assert.equal(h.events.at(-1).detail.key, 'following');
  h.hide();
  assert.equal(h.glMock.rafQueue.size, 0);
  h.show();
  assert.equal(h.glMock.uniformValues.uFlex[3], 0);
  h.detach();
});

test('页面隐藏、遮挡拦截与 WebGL 上下文丢失恢复均不残留卡死态', () => {
  const h = createTabsHarness();
  h.mount();
  assert.equal(h.comp.data.webglActive, true);

  // 失活（切到底部其他页面）暂停动画但不销毁上下文；恢复后重新健康绘制
  h.comp.setProps({ active: false });
  assert.equal(h.comp._lensRun, null);
  h.comp.setProps({ active: true });
  assert.equal(h.comp.data.webglActive, true);

  // 上下文丢失无缝回退 CSS，恢复后自动重挂载并重新激活 WebGL2
  const lost = h.glMock;
  lost.triggerContextLost();
  assert.equal(h.comp.data.webglActive, false);
  h.replaceCanvasMock();
  lost.triggerContextRestored();
  assert.equal(h.comp.data.webglActive, true);
  assert.equal(h.glMock.texUploadCount, 2);

  h.detach();
});


test('真实尺寸带 px 时 WebGL 在松手前跟随触点移动，取消不切换', () => {
  const h = createTabsHarness({ rect: { width: '347px', height: '37px' } });
  h.mount();
  const event = clientX => ({ currentTarget: { dataset: { index: 0 } }, touches: [{ identifier: 5, clientX }] });
  h.comp.onTabTouchStart(event(71));
  h.comp.onTabTouchMove(event(185));
  h.advance(60);
  h.glMock.flushFrame();
  const center = h.glMock.uniformValues.uLens[0];
  assert.ok(center > 57.5 && center < 171.5);
  assert.equal(h.events.length, 0);
  h.comp.onTabTouchCancel();
  drain(h);
  assert.equal(h.glMock.uniformValues.uLens[0], 57.5);
  assert.equal(h.events.length, 0);
  h.detach();
});

const inboxTransition = { windowWidth: 430, rect: { left: 90.0359, width: 398, top: 108, height: 42 } };

test('消息页入场期间测到横移坐标，WebGL 快速往返点按只认命中的按钮，拖动按实际落点切换', () => {
  const h = createTabsHarness(inboxTransition);
  h.mount();
  assert.equal(h.comp.data.trackLeft, 16);
  const point = clientX => ({ clientX, clientY: 130, identifier: 2 });
  const touch = (index, start, end) => {
    const currentTarget = { dataset: { index } };
    h.comp.onTabTouchStart({ currentTarget, touches: [point(start)] });
    h.comp.onTabTouchEnd({ touches: [], changedTouches: [point(end)] });
    h.comp.onTabTap({ currentTarget });
  };
  // 转场未结束时第二格还在屏幕第三格的位置；之后在分界处轻微抖动。
  touch(1, 289, 289);
  touch(2, 282, 280);
  touch(0, 82, 82);
  touch(0, 82, 213);
  assert.deepEqual(h.events.map(e => [e.detail.index, e.detail.source]),
    [[1, 'tap'], [2, 'tap'], [0, 'tap'], [1, 'drag']]);
  drain(h);
  assert.equal(h.glMock.uniformValues.uLens[0], 198.5);
  h.detach();
});

function fallbackHarness(options = {}) {
  const h = createTabsHarness({ disableWebgl2: true, rect: { width: '360px', height: '37px' }, ...options });
  h.mount();
  const drag = require('../miniprogram/components/home-glass-tabs/drag.wxs');
  const state = {}, style = {}, calls = [];
  const owner = {
    getState: () => state,
    selectComponent(selector) {
      assert.equal(selector, '.hgt-pill-fallback');
      return {
        setStyle(values) { Object.assign(style, values); },
        addClass(name) { style[name] = true; },
        removeClass(name) { delete style[name]; },
      };
    },
    callMethod(name, args) {
      calls.push(name);
      h.comp[name](args);
    },
  };
  const sync = () => {
    const d = h.comp.data;
    drag.sync({
      enabled: !d.webglActive && d.active && !d.blocked && !d.pageHidden,
      index: d.activeIndex, count: d.tabs.length, left: d.trackLeft, width: d.trackWidth,
    }, state.track, owner);
  };
  sync();
  const send = (method, ...coords) => {
    const points = coords.map((clientX, identifier) => ({ identifier, clientX }));
    drag[method]({ touches: method === 'end' ? [] : points, changedTouches: points }, owner);
  };
  return { ...h, style, calls, sync, send };
}

test('消息页首次入场在左右两个方向测量，回退滑块均能从私信拖到集市', () => {
  for (const left of [90.0359, -76]) {
    const h = fallbackHarness({ ...inboxTransition, rect: { ...inboxTransition.rect, left } });
    h.send('start', 82);
    assert.ok(h.style['is-held']);
    h.send('move', 213);
    assert.equal(h.style.transform, 'translate3d(131px,0,0)');
    h.send('end', 213);
    assert.equal(h.comp.data.activeIndex, 1);
    h.detach();
  }
});

test('无 WebGL2 时滑块在视图层连续跟手、反向及回弹，松手才提交一次', () => {
  const h = fallbackHarness();
  assert.equal(h.comp.data.webglActive, false);
  assert.equal(h.comp.data.trackWidth, 360);
  h.send('start', 74);
  assert.ok(h.style['is-held']);
  h.send('move', 164);
  assert.equal(h.style['transition-property'], 'none');
  assert.equal(h.style.transform, 'translate3d(90px,0,0)');
  h.sync();
  h.send('move', 115);
  assert.equal(h.style.transform, 'translate3d(41px,0,0)');
  h.send('move', -120);
  const edge = parseFloat(h.style.transform.slice('translate3d('.length));
  assert.ok(edge > -12 && edge < 0);
  h.send('move', 180);
  assert.equal(h.calls.length, 0);
  assert.equal(h.events.length, 0);
  h.send('end', 180);
  assert.ok(!h.style['is-held']);
  h.comp.onTabTap({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(h.style.transform, 'translate3d(100%,0,0)');
  assert.equal(h.style['transition-property'], 'transform');
  assert.deepEqual(h.calls, ['finishFallbackDrag']);
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].detail.source, 'drag');
  assert.equal(h.comp.data.activeIndex, 1);
  h.detach();
});

test('回退滑块遇到取消、多指、遮挡或页面隐藏都归位，保留原点击入口', () => {
  const h = fallbackHarness();
  for (const interrupt of [
    () => h.send('cancel'),
    () => h.send('move', 230, 270),
    () => h.comp.setProps({ blocked: true }),
    () => h.hide(),
  ]) {
    h.send('start', 74);
    h.send('move', 200);
    assert.equal(h.style.transform, 'translate3d(126px,0,0)');
    interrupt();
    h.sync();
    h.send('end', 200);
    assert.ok(!h.style['is-held']);
    assert.equal(h.style.transform, 'translate3d(0%,0,0)');
    h.comp.setProps({ blocked: false });
    h.show();
    h.sync();
  }
  h.send('start', 190);
  h.send('end', 190);
  assert.equal(h.calls.length, 0);
  h.comp.onTabTap({ currentTarget: { dataset: { index: 1 } } });
  h.sync();
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].detail.source, 'tap');
  assert.equal(h.style.transform, 'translate3d(100%,0,0)');
  h.detach();
});
