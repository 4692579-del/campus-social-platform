const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tabPageLayout = require('../miniprogram/utils/tab-page-layout');
const tabsSettings = require('../miniprogram/components/home-glass-tabs/tabs-settings');
const tabsTexture = require('../miniprogram/components/home-glass-tabs/tabs-texture');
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

function createMockOffscreenEnv() {
  let offscreen2dCount = 0;
  const fillTextCalls = [];
  return {
    get offscreen2dCount() { return offscreen2dCount; },
    fillTextCalls,
    createOffscreenCanvas({ width, height }) {
      return {
        getContext(type) {
          if (type !== '2d') return null;
          offscreen2dCount++;
          const data = new Uint8ClampedArray(width * height * 4);
          let fillStyle = '#000000';
          let sx = 1, sy = 1, tx = 0, ty = 0;
          return {
            get fillStyle() { return fillStyle; },
            set fillStyle(v) { fillStyle = v; },
            clearRect() { data.fill(0); },
            scale(x, y) { sx = x; sy = y; },
            translate(x, y) { tx = x; ty = y; },
            measureText(text) {
              return { width: text.length * 14, actualBoundingBoxAscent: 11, actualBoundingBoxDescent: 3 };
            },
            fillText(text, x, y) {
              fillTextCalls.push({ text, x, y, fillStyle });
              const cx = Math.round((x + tx) * sx);
              const cy = Math.round((y + ty) * sy);
              const r = fillStyle === '#15191d' ? 21 : 91;
              const g = fillStyle === '#15191d' ? 25 : 99;
              const b = fillStyle === '#15191d' ? 29 : 110;
              for (let dy = -3; dy <= 3; dy++) {
                for (let dx = -6; dx <= 6; dx++) {
                  const px = cx + dx, py = cy + dy;
                  if (px >= 0 && px < width && py >= 0 && py < height) {
                    const i = (py * width + px) * 4;
                    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
                  }
                }
              }
            },
            getImageData: () => ({ data }),
          };
        },
      };
    },
  };
}

function createTabsHarness(options = {}) {
  let now = options.initialNow ?? 1000;
  const clock = () => now;
  const offscreen = createMockOffscreenEnv();
  const events = [];
  const timers = new Map();
  let timerSeq = 0;

  const wxApi = {
    getWindowInfo: () => ({ pixelRatio: options.dpr ?? 2, windowWidth: 375, windowHeight: 812 }),
    createOffscreenCanvas: opts => offscreen.createOffscreenCanvas(opts),
    nextTick: cb => cb(),
  };

  let definition;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/components/home-glass-tabs/index.js'), 'utf8'), {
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
              const rect = { width: op.type === 'fields' ? '347px' : 347, height: op.type === 'fields' ? '37px' : 37, left: 14, top: 100 };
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
    offscreen,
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

test('紧致文字纹理生成严格满足预乘 Alpha、只覆盖轨道区域并支持像素缓存复用', () => {
  tabsTexture.clearTabsTextureCache();
  const offscreen = createMockOffscreenEnv();
  const scene = {
    layoutWidth: 347,
    layoutHeight: 37,
    canvasWidth: 383,
    canvasHeight: 73,
    padX: 18,
    padY: 18,
    rpx: 0.5,
    tabs: HOME_TABS,
  };
  const width = 383, height = 73;
  const [texW, texH] = tabsTexture.textTextureSize(width, height, scene);
  assert.equal(texW, 347);
  assert.equal(texH, 37);

  const idle = tabsTexture.buildTabsTexture(width, height, scene, 'idle', offscreen);
  const active = tabsTexture.buildTabsTexture(width, height, scene, 'active', offscreen);
  assert.equal(idle.length, texW * texH * 4);
  assert.equal(active.length, texW * texH * 4);

  // 严格检查 Premultiplied Alpha 合法性（rgb <= a）
  for (const buf of [idle, active]) {
    for (let i = 0; i < buf.length; i += 4) {
      assert.ok(buf[i] <= buf[i + 3] && buf[i + 1] <= buf[i + 3] && buf[i + 2] <= buf[i + 3]);
    }
  }

  // 检查文字纹理确实绘制了全部 3 个标签且缓存复用不重复建画布
  assert.equal(offscreen.fillTextCalls.length, 6);
  assert.equal(offscreen.offscreen2dCount, 2);
  const cachedIdle = tabsTexture.buildTabsTexture(width, height, scene, 'idle', offscreen);
  assert.equal(cachedIdle, idle);
  assert.equal(offscreen.offscreen2dCount, 2);
  tabsTexture.clearTabsTextureCache();
});

test('顶部液态玻璃 Shader 无残留变量、轨道解析 SDF 渲染且静止零文字畸变、抬起与滑动实时激活双折射', () => {
  assert.doesNotMatch(tabsRenderer.TABS_FRAG, /uPremult|uOutline/);
  assert.match(tabsRenderer.TABS_FRAG, /uTrackRect/);
  assert.match(tabsRenderer.TABS_FRAG, /uTextRect/);
  assert.match(tabsRenderer.TABS_FRAG, /sampleRefractedText/);
  assert.match(tabsRenderer.TABS_FRAG, /sampleTrackDispersion/);

  // 常驻壳面板不使用 display:none 隐藏以保护 WebGL2 画布，搜索页视频由 cuiPromoMounted 在隐藏后卸载防止穿透与黑闪
  const shellWxml = fs.readFileSync(path.join(__dirname, '../miniprogram/shell/main.wxml'), 'utf8');
  assert.doesNotMatch(shellWxml, /\shidden="/);
  const searchWxml = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/search/panel.wxml'), 'utf8');
  assert.match(searchWxml, /<video\s+wx:if="\{\{cuiPromoMounted\}\}"\s+id="cui-promo"/);

  tabsTexture.clearTabsTextureCache();
  const draws = [];
  const h = createTabsHarness({ onDraw: (_, info) => draws.push(info.uniformValues) });
  h.mount();

  assert.equal(h.comp.data.webglActive, true);
  assert.equal(h.glMock.texUploadCount, 2, '轨道由 GPU 解析 SDF 渲染，仅需上传 idle/active 两张文字纹理');
  const restUniforms = draws.at(-1);
  // 静止态：纯白实体不透明（glassMix = 0）、文字折射厚度为 0（零畸变）、边缘折射 power = 0
  assert.equal(restUniforms.uGlassMix, 0);
  assert.equal(restUniforms.uLensPower, 0);
  assert.equal(restUniforms.uTextDome[1], 0);
  assert.equal(restUniforms.uTextDome[2], 0);
  assert.equal(restUniforms.uTextDome[3], 1);

  // 点击跨标签切换到「关注」(0 -> 2)：检查运动中点文字折射、轨道边缘折射和玻璃态全部实时生效
  h.comp.onTabTap({ currentTarget: { dataset: { key: 'following', index: 2 } } });
  h.advance(160);
  assert.equal(h.glMock.flushFrame(), true);
  const midUniforms = draws.at(-1);
  assert.ok(midUniforms.uGlassMix > 0.9, '滑行中应进入清透液态玻璃态');
  assert.ok(midUniforms.uLensPower > 0.5, '滑行中应开启轨道上下边缘与两端圆弧折射');
  assert.ok(midUniforms.uTextDome[1] > 0 && midUniforms.uTextDome[2] > 0, '滑行中应开启文字斯涅尔光学折射');
  assert.ok(midUniforms.uTextPrism[2] > 0, '滑行中应开启文字微色散');

  // 完整播完后恢复静止纯白实体胶囊，零残留折射
  while (h.glMock.flushFrame()) h.advance(16);
  const settled = draws.at(-1);
  assert.equal(settled.uGlassMix, 0);
  assert.equal(settled.uLensPower, 0);
  assert.equal(settled.uTextDome[1], 0);
  assert.equal(settled.uTextDome[3], 1);

  h.detach();
  assert.equal(h.glMock.loseContextCount, 1);
  tabsTexture.clearTabsTextureCache();
});

test('点击相邻与跨标签切换具备启动拉伸、过冲回弹与连点无缝中断衔接', () => {
  tabsTexture.clearTabsTextureCache();
  const h = createTabsHarness();
  h.mount();

  // 相邻切换：0 -> 1，先采样完整曲线验证启动拉伸、拱起、过冲与回弹
  const probeTap = tabsMotion.createTabsTapFlight(() => 0);
  probeTap.start(1, 3, { position: 0 }, 0);
  const samples = [];
  for (let t = 0; t <= 640; t += 20) {
    samples.push(probeTap.read(1, t));
  }
  const maxScaleX = Math.max(...samples.map(s => s.scaleX));
  const minScaleX = Math.min(...samples.map(s => s.scaleX));
  const maxScaleY = Math.max(...samples.map(s => s.scaleY));
  const maxPos = Math.max(...samples.map(s => s.position));
  assert.ok(maxScaleX > 1.14, '启动加速应明显横向拉伸');
  assert.ok(minScaleX < 0.97, '落位回弹阶段应出现柔和挤压收窄');
  assert.ok(maxScaleY > 1.22, '滑行阶段应纵向拱起跨越轨道边缘触发折射');
  assert.ok(maxPos > 103, '到达目标后应有柔和过冲再回弹');

  // 真实组件点击相邻切换 0 -> 1，并在飞行中途 120ms 立即连点跨标签切往「关注」(2)
  h.comp.onTabTap({ currentTarget: { dataset: { key: 'campus', index: 1 } } });
  assert.equal(h.events.at(-1).detail.key, 'campus');
  h.advance(120);
  h.glMock.flushFrame();
  const displayedBefore = h.comp._displayedTap;
  assert.ok(displayedBefore.position > 40 && displayedBefore.position < 90);
  h.comp.onTabTap({ currentTarget: { dataset: { key: 'following', index: 2 } } });
  const immediatelyAfter = h.comp.session().tap.read(2, h.now);
  assert.ok(Math.abs(immediatelyAfter.position - displayedBefore.position) < 1e-6, '中断连点必须从当前真实绘制位置出发');
  assert.ok(immediatelyAfter.glassMix > 0.8, '中断连点应保留当前玻璃态无闪烁');

  // 点击飞行途中在当前目标槽按住正在飞过的胶囊并无缝转为拖拽：不得跳回起点或终点
  h.advance(120);
  h.glMock.flushFrame();
  const midFlightPos = h.comp._displayedTap.position;
  assert.ok(midFlightPos > 140 && midFlightPos < 210);
  const slotWidth = (347 - 6) / 3;
  const hitX = 14 + 3 + slotWidth * (0.5 + midFlightPos / 100);
  h.comp.onTabTouchStart({
    currentTarget: { dataset: { index: 2 } },
    touches: [{ identifier: 3, clientX: hitX, clientY: 118 }],
  });
  assert.equal(h.comp._glassTouch.lifted, true);
  const grabbed = h.comp.readLensFrame(h.comp.session().lift.read());
  assert.ok(Math.abs(grabbed.position - midFlightPos) < 1e-3, '飞行中途按住胶囊应从当前位置无缝接管拖拽');

  h.detach();
  tabsTexture.clearTabsTextureCache();
});

test('按下瞬间同步放大、缓慢与快速拖拽形变差异、往返拖拽、边界橡皮筋挤压与松手吸附判定', () => {
  tabsTexture.clearTabsTextureCache();
  const draws = [];
  const h = createTabsHarness({ onDraw: (_, info) => draws.push(info.uniformValues) });
  h.mount();

  const slotWidth = (347 - 6) / 3; // ~113.67px
  const tab0X = 14 + 3 + slotWidth * 0.5;
  const tabY = 118;

  // 1. 按下当前胶囊瞬间 0ms 立即同步进入抬起状态
  h.comp.onTabTouchStart({
    currentTarget: { dataset: { index: 0 } },
    touches: [{ identifier: 1, clientX: tab0X, clientY: tabY }],
  });
  assert.equal(h.comp._glassTouch.lifted, true, '命中当前胶囊后应同步 0ms 触发抬起放大');
  h.advance(130);
  h.glMock.flushFrame();
  const liftedUniforms = draws.at(-1);
  assert.ok(liftedUniforms.uShapeScale[1] > 1.15, '按下后胶囊应立即放大');
  assert.ok(liftedUniforms.uGlassMix > 0.9, '按下后应快速转为液态玻璃态');

  // 2. 缓慢拖拽 vs 快速拖拽：速度越快横向拉伸越大，且极速拉伸下仍保持满强度边缘折射
  h.advance(160);
  h.glMock.flushFrame(); // lift 已达 1.0
  h.comp.onTabTouchMove({ touches: [{ identifier: 1, clientX: tab0X + 12, clientY: tabY }] });
  h.advance(60);
  h.comp.onTabTouchMove({ touches: [{ identifier: 1, clientX: tab0X + 20, clientY: tabY }] });
  const slowFrame = h.comp.readLensFrame(h.comp.session().lift.read());

  h.advance(8);
  h.comp.onTabTouchMove({ touches: [{ identifier: 1, clientX: tab0X + 140, clientY: tabY }] });
  h.advance(16);
  const fastFrame = h.comp.readLensFrame(h.comp.session().lift.read());
  assert.ok(fastFrame.scaleX > slowFrame.scaleX + 0.03, '快速拖拽拉伸幅度必须大于缓慢拖拽');

  // 验证即使在高速拉伸最扁瞬间，边缘折射依然保持满强度不断裂
  h.glMock.flushFrame();
  assert.equal(draws.at(-1).uLensPower, 1, '高速拖拽期间边缘折射不得衰减中断');

  // 3. 反复来回拖拽至右边界外（超过关注 200%）：触发橡皮筋阻力过冲与边界挤压
  h.advance(16);
  h.comp.onTabTouchMove({ touches: [{ identifier: 1, clientX: tab0X + slotWidth * 3.2, clientY: tabY }] });
  h.advance(40);
  const rightEdge = h.comp.readLensFrame(h.comp.session().lift.read());
  assert.ok(rightEdge.position > 200 && rightEdge.position <= 205.5, '右边界应有克制的橡皮筋过冲');
  assert.ok(rightEdge.scaleX < 1, '撞到右边界圆弧时胶囊应自然横向挤压变扁');

  // 再往回拖到左边界外（低于动态广场 0%）
  h.advance(16);
  h.comp.onTabTouchMove({ touches: [{ identifier: 1, clientX: tab0X - slotWidth * 1.2, clientY: tabY }] });
  h.advance(40);
  const leftEdge = h.comp.readLensFrame(h.comp.session().lift.read());
  assert.ok(leftEdge.position < 0 && leftEdge.position >= -5.5, '左边界应有对称的橡皮筋过冲');

  // 再拖到「校园圈」(100% 附近) 松手：准确判定目标并触发切换 + 动量吸附 + 抑制误触 tap
  h.advance(16);
  h.comp.onTabTouchMove({ touches: [{ identifier: 1, clientX: tab0X + slotWidth * 0.92, clientY: tabY }] });
  h.advance(16);
  const eventsBefore = h.events.length;
  h.comp.onTabTouchEnd({ touches: [], changedTouches: [{ identifier: 1, clientX: tab0X + slotWidth * 0.92, clientY: tabY }] });
  assert.equal(h.events.length, eventsBefore + 1);
  assert.equal(h.events.at(-1).detail.key, 'campus');
  assert.equal(h.events.at(-1).detail.source, 'drag');
  assert.equal(h.comp.session().drag.isSnapping(), true);

  // 松手后的合成 tap 不得二次误触切换
  h.comp.onTabTap({ currentTarget: { dataset: { key: 'following', index: 2 } } });
  assert.equal(h.comp.data.activeKey, 'campus');

  while (h.glMock.flushFrame()) h.advance(16);
  assert.equal(h.comp.session().drag.isSnapping(), false);
  assert.equal(draws.at(-1).uGlassMix, 0, '松手吸附完成后应平滑恢复纯白实体胶囊');

  h.detach();
  tabsTexture.clearTabsTextureCache();
});

test('页面隐藏、遮挡拦截与 WebGL 上下文丢失恢复均不残留卡死态', () => {
  tabsTexture.clearTabsTextureCache();
  const h = createTabsHarness();
  h.mount();
  assert.equal(h.comp.data.webglActive, true);

  // 失活（切到底部其他页面）暂停动画但不销毁上下文；恢复后重新健康绘制
  h.comp.setProps({ active: false });
  assert.equal(h.comp._lensRun, null);
  h.comp.setProps({ active: true });
  assert.equal(h.comp.data.webglActive, true);

  // 上下文丢失无缝回退 CSS，恢复后自动重挂载并复用纹理像素缓存重新激活 WebGL2
  const lost = h.glMock;
  lost.triggerContextLost();
  assert.equal(h.comp.data.webglActive, false);
  h.replaceCanvasMock();
  lost.triggerContextRestored();
  assert.equal(h.comp.data.webglActive, true);
  assert.equal(h.glMock.texUploadCount, 2);

  h.detach();
  tabsTexture.clearTabsTextureCache();
});
