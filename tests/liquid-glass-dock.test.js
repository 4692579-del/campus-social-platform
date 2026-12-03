const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { createTabSelection, DOCK_SLOT_COUNT, PUBLISH_SLOT } = require('../miniprogram/utils/tab-selection');
const dockTransparency = require('../miniprogram/utils/dock-transparency');
const dockBlur = require('../miniprogram/utils/dock-blur');
const tabPageLayout = require('../miniprogram/utils/tab-page-layout');
const glassSettings = require('../miniprogram/custom-tab-bar/glass-settings');
const dockTexture = require('../miniprogram/custom-tab-bar/dock-texture');
const dockClip = require('../miniprogram/custom-tab-bar/dock-clip');
const dockOptics = require('../miniprogram/custom-tab-bar/dock-optics');
const dockMotion = require('../miniprogram/custom-tab-bar/dock-motion');
const dockDrag = require('../miniprogram/custom-tab-bar/dock-drag');
const dockTapFlight = require('../miniprogram/custom-tab-bar/dock-tap-flight');
const { createDockSession } = require('../miniprogram/custom-tab-bar/dock-session');
const renderer = require('../miniprogram/custom-tab-bar/liquid-glass-renderer');
const labControls = require('../miniprogram/packages/liquid-glass-lab/pages/index/glass-controls');

const EXPECTED_USER_PARAMS = {
  iconZoom: 1,
  iconBevel: 29,
  iconThickness: 21,
  iconDomeHeight: 30,
  iconIor: 1.55,
  iconCurve: 3,
  iconDispersion: 0.2,
  iconRimBlur: 1.8,
  liftedBevel: 43,
  edgeRefraction: 8.2,
  edgeRise: 0.92,
  edgeCurve: 2,
  sideEdgeRatio: 0.65,
  edgeDispersion: 1.2,
  edgeFeather: 3.6,
  edgeOutlineKeep: 58,
  reflection: 100,
  bevelGlow: 100,
  domeClarity: 80,
  reflectionBlur: 1.4,
  topHighlight: 94,
  bottomHighlight: 88,
  topHighlightOffset: 1.4,
  bottomHighlightOffset: 1.4,
  straightHighlight: 42,
  dropShadow: 100,
  edgeWidth: 0.65,
  edgeStrength: 100,
  sideEdgeStrength: 100,
  shadowStrength: 65,
  shadowBlur: 1,
  shadowOffset: 1,
  shadowSpread: 1,
  idleOpacity: 16,
  transitionOpacity: 7.5,
  glassOpacity: 0,
  tintRed: 104,
  tintGreen: 112,
  tintBlue: 126,
  backdropBlur: 8,
  backdropOpacity: 60,
  backdropSaturation: 100,
};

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
  let imageLoadCount = 0;
  return {
    get offscreen2dCount() { return offscreen2dCount; },
    get imageLoadCount() { return imageLoadCount; },
    createOffscreenCanvas({ width, height }) {
      return {
        createImage() {
          const img = { width: 192 * 9, height: 192 };
          Object.defineProperty(img, 'src', {
            set(value) {
              img._src = value;
              imageLoadCount++;
              Promise.resolve().then(() => img.onload?.());
            },
            get() { return img._src; },
          });
          return img;
        },
        getContext(type) {
          if (type !== '2d') return null;
          offscreen2dCount++;
          const data = new Uint8ClampedArray(width * height * 4);
          return {
            scale() {},
            translate() {},
            drawImage(_atlas, _sx, _sy, _sw, _sh, dx, dy, dw, dh) {
              const x0 = Math.max(0, Math.floor(dx)), x1 = Math.min(width, Math.ceil(dx + dw));
              const y0 = Math.max(0, Math.floor(dy)), y1 = Math.min(height, Math.ceil(dy + dh));
              for (let y = y0; y < y1; y++) {
                for (let x = x0; x < x1; x++) {
                  const idx = (y * width + x) * 4;
                  data[idx] = 71;
                  data[idx + 1] = 117;
                  data[idx + 2] = 250;
                  data[idx + 3] = 255;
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

function createDockHarness(options = {}) {
  let now = options.initialNow ?? 1000;
  const clock = () => now;
  const selection = options.selection || createTabSelection(clock);
  const session = options.session || createDockSession(clock);
  const offscreen = options.offscreen || createMockOffscreenEnv();
  const routes = [], navigation = [], toasts = [], pages = options.pages || [];
  const timers = new Map();
  let timerSeq = 0;

  const wxApi = {
    getStorageSync: options.getStorageSync || (() => ''),
    getWindowInfo: () => ({ pixelRatio: options.dpr ?? 2, windowWidth: 375, windowHeight: 812 }),
    createOffscreenCanvas: opts => offscreen.createOffscreenCanvas(opts),
    nextTick: cb => (options.nextTick ? options.nextTick(cb) : cb()),
    switchTab: value => {
      routes.push(value.url);
      navigation.push(value);
      if (options.switchTab) options.switchTab(value);
      else {
        value.success?.();
        value.complete?.();
      }
    },
    showToast: value => toasts.push(value.title),
  };

  let definition;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/custom-tab-bar/index.js'), 'utf8'), {
    Component: value => { definition = value; },
    require: name => {
      if (name === '../utils/dock-transparency') return dockTransparency;
      if (name === '../utils/dock-blur') return dockBlur;
      if (name === '../utils/tab-page-layout') return tabPageLayout;
      if (name === '../utils/tab-selection') return { ...selection, DOCK_SLOT_COUNT, PUBLISH_SLOT };
      if (name === './glass-settings') return glassSettings;
      if (name === './dock-texture') return dockTexture;
      if (name === './liquid-glass-renderer') return renderer;
      if (name === './dock-clip') return dockClip;
      if (name === './dock-motion') return dockMotion;
      if (name === './dock-drag') return dockDrag;
      if (name === './dock-session') return { createDockSession: () => createDockSession(clock), sharedDockSession: session };
      throw new Error('Unexpected require: ' + name);
    },
    setTimeout: (cb, delay) => {
      const id = ++timerSeq;
      timers.set(id, { delay, run: () => { timers.delete(id); cb(); } });
      return id;
    },
    clearTimeout: id => timers.delete(id),
    getCurrentPages: () => pages,
    wx: wxApi,
  });

  function mountBar(barOptions = {}) {
    let glMock = createMockWebgl2Canvas({
      disableWebgl2: barOptions.disableWebgl2,
      onDraw: info => barOptions.onDraw?.(bar, info),
    });
    const pendingCommits = [];
    const bar = {
      ...definition.methods,
      data: { ...structuredClone(definition.data), previewBlur: barOptions.previewBlur ?? -1 },
      createSelectorQuery() {
        const ops = [];
        const q = {
          select(selector) {
            return {
              fields(_spec) {
                ops.push({ type: 'fields', selector });
                return q;
              },
              boundingClientRect(cb) {
                ops.push({ type: 'rect', selector, cb });
                return q;
              },
            };
          },
          exec(cb) {
            const scale = bar.data.compact ? 0.8 : 1;
            const barWidth = 335 * scale, barHeight = 52 * scale;
            const results = ops.map(op => {
              if (op.selector === '#dock-webgl') {
                return bar.data.canvasMounted ? {
                  node: glMock.node,
                  width: '367px',
                  height: '84px',
                  left: 4, top: 700, right: 371, bottom: 784,
                } : null;
              }
              if (op.selector === '.tab-bar') {
                const rect = {
                  width: op.type === 'fields' ? '335px' : barWidth,
                  height: op.type === 'fields' ? '52px' : barHeight,
                  left: 20,
                  top: 716,
                  right: 20 + barWidth,
                  bottom: 716 + barHeight,
                };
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
      setData(values, callback) {
        const before = { ...this.data };
        Object.assign(this.data, values);
        if (['authBlocked', 'commentsOpen', 'composerOpen', 'menuOpen'].some(k => before[k] !== this.data[k])) {
          definition.observers['authBlocked, commentsOpen, composerOpen, menuOpen'].call(this);
        }
        if (callback) {
          if (barOptions.deferSetDataCallback) pendingCommits.push(callback);
          else callback();
        }
      },
    };
    return {
      bar,
      get glMock() { return glMock; },
      replaceCanvasMock() {
        glMock = createMockWebgl2Canvas({ onDraw: info => barOptions.onDraw?.(bar, info) });
        return glMock;
      },
      pendingCommits,
      attach: () => definition.lifetimes.attached.call(bar),
      ready: () => definition.lifetimes.ready.call(bar),
      show: () => definition.pageLifetimes.show.call(bar),
      hide: () => definition.pageLifetimes.hide.call(bar),
      resize: () => definition.pageLifetimes.resize.call(bar),
      detach: () => definition.lifetimes.detached.call(bar),
    };
  }

  return {
    get now() { return now; },
    advance(ms) { now += ms; },
    selection,
    session,
    offscreen,
    routes,
    navigation,
    toasts,
    pages,
    timers,
    mountBar,
  };
}

test('正式底栏与实验页共用完全一致的 41 项验收光学与材质参数', () => {
  assert.deepEqual({ ...glassSettings.GLASS_DEFAULTS }, EXPECTED_USER_PARAMS);
  assert.deepEqual({ ...labControls.defaults }, EXPECTED_USER_PARAMS);
  assert.equal(glassSettings.GLASS_DEFAULTS.iconZoom, 1);
  assert.equal(glassSettings.GLASS_DEFAULTS.iconDomeHeight, 30);
  assert.equal(glassSettings.GLASS_DEFAULTS.iconCurve, 3);
});

test('主包正式图标纹理图集存在且尺寸精确匹配 9×192 格', () => {
  const atlasPath = path.join(__dirname, '../miniprogram', dockTexture.ATLAS);
  assert.ok(fs.existsSync(atlasPath), '主包必须包含 /images/tab-bar/tab-icons.png');
  const header = fs.readFileSync(atlasPath);
  assert.equal(header.toString('ascii', 1, 4), 'PNG');
  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  assert.equal(width, 192 * 9);
  assert.equal(height, 192);
});

test('四个底部标签实例共享同一份图标图集与像素纹理缓存，切页不重复做 CPU 高斯模糊和 2D 光栅化', async () => {
  dockTexture.clearDockTextureCache();
  const h = createDockHarness();
  const routes = ['pages/home/index', 'pages/inbox/index', 'pages/messages/index', 'pages/search/index'];
  const instances = [];

  for (const route of routes) {
    const inst = h.mountBar();
    const page = { route, data: {}, getTabBar: () => inst.bar };
    h.pages[0] = page;
    inst.attach();
    inst.ready();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(inst.bar.data.webglActive, true, `${route} 应激活 WebGL2 渲染`);
    assert.equal(inst.glMock.texUploadCount, 3, `${route} 应上传 idle/active/outline 三层纹理`);
    instances.push(inst);
  }

  // 1 offscreen canvas for createImage() + 2 offscreen 2D canvases (idle + active) shared across ALL 4 bars!
  assert.equal(h.offscreen.offscreen2dCount, 2);
  assert.equal(h.offscreen.imageLoadCount, 1);
  for (const inst of instances) inst.detach();
  dockTexture.clearDockTextureCache();
});

test('首帧未完成 WebGL2 绘制前保持 CSS 底栏，绘制完成后原子切换且裁剪路径与 Shader 同步提交', async () => {
  dockTexture.clearDockTextureCache();
  const events = [];
  const h = createDockHarness();
  const inst = h.mountBar({
    deferSetDataCallback: true,
    onDraw: (bar, { drawCount }) => events.push({ type: 'glDraw', drawCount, clip: bar.data.backdropClipStyle }),
  });
  h.pages.push({ route: 'pages/home/index', data: {}, getTabBar: () => inst.bar });
  inst.attach();
  assert.equal(inst.bar.data.webglActive, false, '纹理未就绪时不提前隐藏原图标');
  inst.ready();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(inst.bar.data.webglActive, true);
  assert.equal(inst.bar.data.backdropClipStyle, '');
  assert.deepEqual(inst.glMock.uniformValues.uIconDome[3], 1, 'iconZoom=1 保持中心 1:1');
  assert.equal(inst.glMock.uniformValues.uIconPrism[1], 3, 'iconCurve=3 精确生效');

  // 按住当前选中胶囊抬起：裁剪路径 setData 回调触发后才执行对应帧的 GL 绘制，避免白边残影。
  events.length = 0;
  const capsuleCenterX = 20 + 10 * 0.5 + ((335 - 10) / 5) * 0.5;
  inst.bar.pressGlass({
    currentTarget: { dataset: { glass: 'tabs', index: 0 } },
    touches: [{ identifier: 1, clientX: capsuleCenterX, clientY: 742 }],
  });
  h.advance(150);
  assert.equal(inst.glMock.flushFrame(), true);
  assert.match(inst.bar.data.backdropClipStyle, /^--lab-glass-clip:path\(evenodd,/);
  assert.equal(events.length, 0, '裁剪样式尚未落地到视图前不得提前绘制下一姿态');
  while (inst.pendingCommits.length) inst.pendingCommits.shift()();
  assert.equal(events.length, 1);
  assert.equal(events[0].clip, inst.bar.data.backdropClipStyle);

  inst.detach();
  dockTexture.clearDockTextureCache();
});

test('按压选中胶囊连续跟手拖拽：回落原位与停在加号中点均不误跳页、不误触发发布', async () => {
  dockTexture.clearDockTextureCache();
  let composerOpened = 0;
  const h = createDockHarness();
  const inst = h.mountBar();
  h.pages.push({
    route: 'pages/home/index',
    data: {},
    getTabBar: () => inst.bar,
    openComposer() { composerOpened++; },
  });
  inst.attach();
  inst.ready();
  await Promise.resolve();
  await Promise.resolve();

  // Tab 1 (消息, slot=100%): 先切到 Tab 1 测试加号边界 (slot=200%)
  inst.bar.setData({ selected: 1, indicatorPosition: 100 });
  const slotWidth = (335 - 10) / 5; // 65 CSS px
  const tab1CenterX = 20 + 5 + slotWidth * 1.5; // 122.5

  inst.bar.pressGlass({
    currentTarget: { dataset: { glass: 'tabs', index: 1 } },
    touches: [{ identifier: 7, clientX: tab1CenterX, clientY: 742 }],
  });
  assert.equal(inst.bar._glassTouch.lifted, true);

  // 拖到中央加号正中心 (position = 200%) 松手：距离 slot 100 与 slot 300 相等，保持原标签且绝不触发发布！
  const plusCenterX = tab1CenterX + slotWidth;
  h.advance(40);
  inst.bar.moveGlassPress({ touches: [{ identifier: 7, clientX: plusCenterX, clientY: 742 }] });
  inst.glMock.flushFrame();
  h.advance(20);
  inst.bar.releaseGlass({ touches: [], changedTouches: [{ identifier: 7, clientX: plusCenterX, clientY: 742 }] });
  // 模拟松手后浏览器合成的底层按钮 tap（包含加号与标签按钮）
  inst.bar.openComposer();
  inst.bar.switchTab({ currentTarget: { dataset: { index: 2 } } });

  assert.equal(composerOpened, 0, '拖拽松手绝不能误触发发布入口');
  assert.deepEqual(h.routes, [], '停在原位或加号中点不发起 switchTab');
  assert.equal(inst.bar.data.selected, 1);

  inst.detach();
  dockTexture.clearDockTextureCache();
});

test('拖拽胶囊跨标签松手触发真实 switchTab，已缓存目标页预绘抬起姿态并连续完成吸附回弹', async () => {
  dockTexture.clearDockTextureCache();
  const h = createDockHarness({ switchTab() {} });
  const home = h.mountBar();
  const search = h.mountBar();
  const homePage = { route: 'pages/home/index', data: {}, getTabBar: () => home.bar };
  const searchPage = { route: 'pages/search/index', data: {}, getTabBar: () => search.bar };

  // 先初始化并缓存 search 底栏，再回到 home
  h.pages[0] = searchPage;
  search.attach();
  search.ready();
  await Promise.resolve();
  await Promise.resolve();
  search.hide();

  h.pages[0] = homePage;
  home.attach();
  home.ready();
  await Promise.resolve();
  await Promise.resolve();
  home.bar.setData({ selected: 0, indicatorPosition: 0 });

  const slotWidth = (335 - 10) / 5;
  const startX = 20 + 5 + slotWidth * 0.5;
  const nearSearchX = startX + slotWidth * 3.8; // position ≈ 380%，靠近搜索格 (400%)

  home.bar.pressGlass({
    currentTarget: { dataset: { glass: 'tabs', index: 0 } },
    touches: [{ identifier: 1, clientX: startX, clientY: 742 }],
  });
  h.advance(260);
  home.glMock.flushFrame();
  home.bar.moveGlassPress({ touches: [{ identifier: 1, clientX: nearSearchX, clientY: 742 }] });
  h.advance(16);
  home.glMock.flushFrame();

  const drawsBeforeRelease = search.glMock.drawCount;
  home.bar.releaseGlass({ touches: [], changedTouches: [{ identifier: 1, clientX: nearSearchX, clientY: 742 }] });

  assert.deepEqual(h.routes, ['/pages/search/index']);
  assert.equal(search.bar.data.selected, 3);
  assert.ok(search.glMock.drawCount > drawsBeforeRelease, '切页前已向目标缓存画布预绘拖拽松手瞬间姿态');
  assert.match(search.bar.data.backdropClipStyle, /^--lab-glass-clip:path\(evenodd,/);

  // 原生切页完成并进入 search
  home.hide();
  h.navigation[0].success();
  h.navigation[0].complete();
  h.pages[0] = searchPage;
  search.show();

  assert.ok(search.glMock.rafQueue.size > 0, '目标页接管剩余弹性吸附与反光释放帧循环');
  h.advance(500);
  while (search.glMock.flushFrame()) h.advance(16);
  assert.equal(search.bar.data.backdropClipStyle, '', '完全回落后恢复普通静止胶囊并清空底板挖孔');

  home.detach();
  search.detach();
  dockTexture.clearDockTextureCache();
});

test('拖拽切页若原生 switchTab 失败则平滑回退到原页面，不残留错误选中态', async () => {
  dockTexture.clearDockTextureCache();
  const h = createDockHarness({ switchTab() {} });
  const home = h.mountBar();
  h.pages[0] = { route: 'pages/home/index', data: {}, getTabBar: () => home.bar };
  home.attach();
  home.ready();
  await Promise.resolve();
  await Promise.resolve();

  const slotWidth = (335 - 10) / 5;
  const startX = 20 + 5 + slotWidth * 0.5;
  const targetX = startX + slotWidth * 3.9;

  home.bar.pressGlass({
    currentTarget: { dataset: { glass: 'tabs', index: 0 } },
    touches: [{ identifier: 3, clientX: startX, clientY: 742 }],
  });
  h.advance(120);
  home.bar.moveGlassPress({ touches: [{ identifier: 3, clientX: targetX, clientY: 742 }] });
  h.advance(20);
  home.bar.releaseGlass({ touches: [], changedTouches: [{ identifier: 3, clientX: targetX, clientY: 742 }] });

  assert.equal(home.bar.data.selected, 3);
  h.navigation[0].fail();
  h.navigation[0].complete();

  assert.equal(home.bar.data.selected, 0);
  assert.equal(home.bar._switching, false);
  assert.deepEqual(h.toasts, ['页面打开失败，请重试']);

  home.detach();
  dockTexture.clearDockTextureCache();
});

test('页面滚动 80% 缩放与底栏拖拽共存：缓冲不重传纹理、拖拽阻断惯性缩小、松手同步恢复 100%', async () => {
  dockTexture.clearDockTextureCache();
  let homeRevealed = 0;
  const h = createDockHarness();
  const home = h.mountBar();
  const homePage = {
    route: 'pages/home/index',
    data: { chromeCompact: false },
    getTabBar: () => home.bar,
    revealHomeChrome() {
      homeRevealed++;
      this.data.chromeCompact = false;
      home.bar.setDockScrollCompact(false);
    },
  };
  h.pages[0] = homePage;
  home.attach();
  home.ready();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(home.glMock.texUploadCount, 3);

  // 滚动缩小至 80%：不重建 WebGL 纹理
  homePage.data.chromeCompact = true;
  home.bar.setDockScrollCompact(true);
  assert.equal(home.bar.data.compact, true);
  assert.equal(home.glMock.texUploadCount, 3);

  // 在 80% 紧凑态按住选中胶囊：视觉宽度为 335*0.8 = 268px
  const compactSlotWidth = ((335 - 10) / 5) * 0.8;
  const compactTab0X = 20 + 5 * 0.8 + compactSlotWidth * 0.5;
  home.bar.pressGlass({
    currentTarget: { dataset: { glass: 'tabs', index: 0 } },
    touches: [{ identifier: 9, clientX: compactTab0X, clientY: 736 }],
  });
  assert.equal(home.bar._glassTouch.lifted, true);
  assert.ok(Math.abs(home.bar._glassTouch.layoutPixelsPerScreenPixel - 1.25) < 1e-6, '80% 紧凑态触控位移自动按 1.25 倍还原');

  // 松手后恢复 100% 并同步页面头部状态；按压期间忽略背景惯性缩小请求
  home.bar.releaseGlass({ touches: [], changedTouches: [{ identifier: 9, clientX: compactTab0X, clientY: 736 }] });
  assert.equal(homeRevealed, 1);
  assert.equal(home.bar.data.compact, false);

  home.detach();
  dockTexture.clearDockTextureCache();
});

test('评论、发布与登录遮挡仅隐藏视口而不销毁 WebGL 画布；侧栏展开时遮罩层高于按钮层；上下文丢失可无闪白恢复', async () => {
  dockTexture.clearDockTextureCache();
  const wxml = fs.readFileSync(path.join(__dirname, '../miniprogram/custom-tab-bar/index.wxml'), 'utf8');
  const wxss = fs.readFileSync(path.join(__dirname, '../miniprogram/custom-tab-bar/index.wxss'), 'utf8');
  assert.doesNotMatch(wxml, /<view\s+wx:if="\{\{!authBlocked/, '视口根节点不能用 wx:if 反复卸载 WebGL 画布');
  assert.match(wxss, /\.tab-bar-viewport\.is-dock-hidden\s*\{\s*visibility:\s*hidden;\s*opacity:\s*0;/);
  assert.match(wxss, /\.tab-menu-shade\s*\{[^}]*z-index:\s*4;/, '侧栏遮罩层级必须高于 WebGL 画布(2)与按钮(3)');

  const h = createDockHarness();
  const home = h.mountBar();
  h.pages[0] = { route: 'pages/home/index', data: {}, getTabBar: () => home.bar };
  home.attach();
  home.ready();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(home.glMock.texUploadCount, 3);

  // 打开再关闭评论、发布面板：不重新上传纹理、不丢失 webglActive
  home.bar.setData({ commentsOpen: true });
  home.bar.setData({ commentsOpen: false });
  home.bar.setData({ composerOpen: true });
  home.bar.setData({ composerOpen: false });
  assert.equal(home.bar.data.webglActive, true);
  assert.equal(home.glMock.texUploadCount, 3);

  // 模拟后台 WebGL 上下文丢失与前台恢复：期间无缝回退 CSS，恢复后重新激活 WebGL2
  const lostMock = home.glMock;
  lostMock.triggerContextLost();
  assert.equal(home.bar.data.webglActive, false);
  assert.equal(home.bar.data.backdropClipStyle, '');
  home.replaceCanvasMock();
  lostMock.triggerContextRestored();
  assert.equal(home.bar.data.webglActive, true);
  assert.equal(home.glMock.texUploadCount, 3, '新上下文直接复用内存像素缓存上传纹理');

  home.detach();
  assert.equal(home.glMock.loseContextCount, 1, '组件销毁时主动释放 WebGL 上下文槽位');
  dockTexture.clearDockTextureCache();
});

test('点击切换标签跨页面接续 740ms 液态飞行曲线，且实验页复用共享模块保持完整功能', async () => {
  dockTexture.clearDockTextureCache();
  const h = createDockHarness({ switchTab() {} });
  const home = h.mountBar();
  h.pages[0] = { route: 'pages/home/index', data: {}, getTabBar: () => home.bar };
  home.attach();
  home.ready();
  await Promise.resolve();
  await Promise.resolve();

  // 未缓存目标首次切页：源页立即启动飞行，目标页 80ms 后挂载并在当前时刻无缝接续
  home.bar.switchTab({ currentTarget: { dataset: { index: 3 } } });
  assert.deepEqual(h.routes, ['/pages/search/index']);
  h.advance(80);
  home.glMock.flushFrame();
  const midPose = h.session.tap.read(3, PUBLISH_SLOT, h.now);
  assert.ok(midPose.active && midPose.position > 0 && midPose.position < 400);
  assert.ok(midPose.scaleX > 1.1 && midPose.glassMix > 0.4);

  home.hide();
  h.navigation[0].success();
  h.navigation[0].complete();

  const search = h.mountBar();
  h.pages[0] = { route: 'pages/search/index', data: {}, getTabBar: () => search.bar };
  search.attach();
  search.ready();
  search.show();
  await Promise.resolve();
  assert.equal(search.bar.data.webglActive, true);
  assert.ok(search.glMock.rafQueue.size > 0, '新挂载的目标页继续执行剩余的 740ms 液态飞行');

  // 飞行途中快速反向点击消息页 (index = 1)，携带当前形变平滑折返
  h.advance(70);
  search.glMock.flushFrame();
  const turnPose = h.session.tap.read(3, PUBLISH_SLOT, h.now);
  search.bar.switchTab({ currentTarget: { dataset: { index: 1 } } });
  const reversedStart = h.session.tap.read(1, PUBLISH_SLOT, h.now);
  assert.ok(Math.abs(reversedStart.position - turnPose.position) < 1e-6, '快速反向从当前真实坐标接续');
  assert.ok(reversedStart.scaleX > 1.1, '快速反向保留飞行中的液态拉伸形变');

  // 验证实验页脚本在共享模块架构下依然正常加载并读取最新默认参数
  let labPageDef;
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, '../miniprogram/packages/liquid-glass-lab/pages/index/index.js'), 'utf8'),
    {
      Page: def => { labPageDef = def; },
      require: rel => require(path.join(__dirname, '../miniprogram/packages/liquid-glass-lab/pages/index', rel)),
      wx: { getStorageSync: () => 8, getWindowInfo: () => ({ windowHeight: 812, windowWidth: 375, pixelRatio: 2 }) },
      setTimeout,
      clearTimeout,
    }
  );
  assert.deepEqual({ ...labPageDef.data.glassSettings }, EXPECTED_USER_PARAMS);

  home.detach();
  search.detach();
  dockTexture.clearDockTextureCache();
});
