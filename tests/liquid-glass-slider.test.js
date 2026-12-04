const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const tabPageLayout = require('../miniprogram/utils/tab-page-layout');
const tabsSettings = require('../miniprogram/components/home-glass-tabs/tabs-settings');
const sliderSettings = require('../miniprogram/packages/liquid-glass-lab/components/liquid-glass-slider/slider-settings');
const sliderMotion = require('../miniprogram/packages/liquid-glass-lab/components/liquid-glass-slider/slider-motion');
const sliderRenderer = require('../miniprogram/packages/liquid-glass-lab/components/liquid-glass-slider/slider-renderer');
const miniprogram = path.resolve(__dirname, '../miniprogram');
const settingsPage = path.join(miniprogram, 'packages/liquid-glass-lab/pages/settings/index');

function createMockWebgl2Canvas(options = {}) {
  let lost = false;
  let rafSeq = 0;
  const rafQueue = new Map();
  const listeners = new Map();
  const shaders = [];
  const uniformValues = {};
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
    loseContext() {
      lost = true;
      listeners.get('webglcontextlost')?.({ preventDefault() {} });
    },
    restoreContext() {
      lost = false;
      listeners.get('webglcontextrestored')?.();
    },
  };
}

function createSliderComponentFixture(options = {}) {
  let definition;
  let now = options.startTime ?? 1000;
  const timers = new Map();
  let timerSeq = 0;
  const events = [];
  let mockCanvas = createMockWebgl2Canvas(options);

  const customMotion = {
    ...sliderMotion,
    createSliderSession: () => sliderMotion.createSliderSession(() => now),
  };

  vm.runInNewContext(
    fs.readFileSync(path.join(miniprogram, 'packages/liquid-glass-lab/components/liquid-glass-slider/index.js'), 'utf8'),
    {
      Component: value => { definition = value; },
      require: name => {
        if (name === '../../../../utils/tab-page-layout') return tabPageLayout;
        if (name === './slider-settings') return sliderSettings;
        if (name === './slider-renderer') return sliderRenderer;
        if (name === './slider-motion') return customMotion;
        throw new Error('Unexpected require: ' + name);
      },
      wx: {
        getWindowInfo: () => ({ pixelRatio: 3, windowWidth: 390, screenWidth: 390 }),
        nextTick: cb => cb(),
      },
      setTimeout(cb, delay) {
        const id = ++timerSeq;
        timers.set(id, { cb, due: now + delay });
        return id;
      },
      clearTimeout(id) {
        timers.delete(id);
      },
    }
  );

  const comp = {
    ...definition.methods,
    data: {
      position: options.position ?? 50,
      snapped: options.snapped ?? false,
      ...structuredClone(definition.data),
    },
    setData(values, callback) {
      const before = { ...this.data };
      Object.assign(this.data, values);
      if ('position' in values && before.position !== this.data.position) {
        definition.observers.position.call(this, this.data.position);
      }
      if ('snapped' in values && before.snapped !== this.data.snapped) {
        definition.observers.snapped.call(this, this.data.snapped);
      }
      if (callback) callback();
    },
    triggerEvent(name, detail) {
      events.push({ name, detail });
    },
    createSelectorQuery() {
      const selects = [];
      return {
        select(selector) {
          selects.push(selector);
          return {
            fields() {},
            boundingClientRect() {},
          };
        },
        exec(cb) {
          const rows = selects.map(sel => {
            if (sel === '#dock-slider-webgl') {
              return { node: mockCanvas.node, left: 42, top: 480, width: 308, height: 79 };
            }
            return { left: 71, top: 497, width: 250, height: 46 };
          });
          cb(rows);
        },
      };
    },
  };

  return {
    comp,
    events,
    get canvas() { return mockCanvas; },
    swapCanvas(next) { mockCanvas = next; },
    get now() { return now; },
    advance(ms) {
      const end = now + ms;
      while (timers.size) {
        let earliestId = null;
        let earliest = null;
        for (const [id, item] of timers.entries()) {
          if (item.due <= end && (!earliest || item.due < earliest.due)) {
            earliestId = id;
            earliest = item;
          }
        }
        if (!earliest) break;
        timers.delete(earliestId);
        now = earliest.due;
        earliest.cb();
      }
      now = end;
    },
    attach: () => definition.lifetimes.attached.call(comp),
    ready: () => definition.lifetimes.ready.call(comp),
    detach: () => definition.lifetimes.detached.call(comp),
    show: () => definition.pageLifetimes.show.call(comp),
    hide: () => definition.pageLifetimes.hide.call(comp),
    resize: () => definition.pageLifetimes.resize.call(comp),
  };
}

test('滑杆液态玻璃 Shader 复用同源核心光学参数，无残留占位符且零纹理依赖', () => {
  const { SLIDER_FRAG } = sliderRenderer;
  const { SLIDER_GLASS_DEFAULTS } = sliderSettings;
  const { TABS_GLASS_DEFAULTS } = tabsSettings;

  for (const legacyToken of ['uBg', 'uSoft', 'uSoftRect', 'uPremult', 'uEnvProj']) {
    assert.equal(SLIDER_FRAG.includes(legacyToken), false, `不应残留 ${legacyToken}`);
  }
  assert.match(SLIDER_FRAG, /^#version 300 es/);
  assert.match(SLIDER_FRAG, /float domeSnellShift\(/);
  assert.match(SLIDER_FRAG, /vec3 sampleRefractedTrack\(/);
  assert.match(SLIDER_FRAG, /vec4 sampleTrackForeground\(/);
  assert.match(SLIDER_FRAG, /vec3 samplePillOptical\(/);
  assert.match(SLIDER_FRAG, /vec4 composeOutsideWithShadow\(/);

  // 核心光学参数与首页顶部标签栏严格同源（抬起中心 1×、折射率 1.56、0.85px 上下高光）
  assert.equal(SLIDER_GLASS_DEFAULTS.domeZoom, TABS_GLASS_DEFAULTS.textZoom);
  assert.equal(SLIDER_GLASS_DEFAULTS.domeIor, TABS_GLASS_DEFAULTS.textIor);
  assert.equal(SLIDER_GLASS_DEFAULTS.domeCurve, TABS_GLASS_DEFAULTS.textCurve);
  assert.equal(SLIDER_GLASS_DEFAULTS.domeDispersion, TABS_GLASS_DEFAULTS.textDispersion);
  assert.equal(SLIDER_GLASS_DEFAULTS.edgeRefraction, TABS_GLASS_DEFAULTS.edgeRefraction);
  assert.equal(SLIDER_GLASS_DEFAULTS.reflectionBlur, TABS_GLASS_DEFAULTS.reflectionBlur);
  assert.equal(SLIDER_GLASS_DEFAULTS.topHighlightOffset, TABS_GLASS_DEFAULTS.topHighlightOffset);
  assert.equal(SLIDER_GLASS_DEFAULTS.bottomHighlightOffset, TABS_GLASS_DEFAULTS.bottomHighlightOffset);
});

test('静止态为无折射纯白滑块，按压与拖拽实时激活斯涅尔凸面折射、色散与蓝条联动', () => {
  const f = createSliderComponentFixture({ position: 50 });
  f.attach();
  f.ready();

  assert.equal(f.comp.data.webglActive, true);
  assert.equal(f.canvas.drawCount, 1);
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].name, 'webglchange');
  assert.equal(f.events[0].detail.active, true);

  // 静止首帧：零折射厚度、中心 1×、零玻璃混合与零反光
  const restU = { ...f.canvas.uniformValues };
  assert.equal(restU.uGlassMix, 0);
  assert.equal(restU.uRim, 0);
  assert.equal(restU.uLensPower, 0);
  assert.equal(restU.uDomeGeo[1], 0);
  assert.equal(restU.uDomeGeo[2], 0);
  assert.equal(restU.uDomeGeo[3], 1);
  assert.equal(restU.uPillMetrics[3], 0);

  // 按住滑块后推进 180ms：平滑进入清透液态玻璃态并启用双折射与色散
  f.comp.onPressStart({ position: 50, targetPosition: 50, grabbedThumb: true });
  f.advance(180);
  assert.equal(f.canvas.flushFrame(), true);
  const liftedU = { ...f.canvas.uniformValues };
  assert.ok(liftedU.uGlassMix > 0.9, '按压后应充分进入清透玻璃态');
  assert.ok(liftedU.uRim > 0.9, '按压后应启用 360° 与上下高光');
  assert.ok(liftedU.uLensPower > 0.5, '抬起后应激活边缘 S-曲线折射');
  assert.ok(liftedU.uDomeGeo[1] > 10, '抬起后应激活轨道凸面斯涅尔折射厚度');
  assert.ok(liftedU.uDomeGeo[2] > 15, '抬起后应激活轨道凸面高度');
  assert.equal(liftedU.uDomeGeo[3], 1, '抬起中心放大倍率保持 1×');
  assert.ok(liftedU.uDomePrism[2] > 0.15, '抬起后应启用 RGB 光谱色散');
  assert.ok(liftedU.uShapeScale[0] > 1.25 && liftedU.uShapeScale[1] > 1.25);

  // 触发吸附圆点高亮同步
  f.comp.setData({ snapped: true });
  f.advance(16);
  f.canvas.flushFrame();
  assert.equal(f.canvas.uniformValues.uPillMetrics[3], 1);
  f.detach();
});

test('拖拽具备速度弹性拉伸、两端橡皮筋过冲挤压，释放后阻尼回弹归位', () => {
  let now = 1000;
  const session = sliderMotion.createSliderSession(() => now);
  const layout = {
    buffer: [924, 237],
    layoutWidth: 250,
    layoutHeight: 46,
    rpx: 390 / 750,
    canvasWidth: 308,
    canvasHeight: 79,
    padX: 29,
    padY: 16.5,
  };

  session.engageDrag({ position: 50, layout });
  now += 240;
  assert.equal(session.lift.read(now).value, 1);

  // 快速向右拖拽：水平拉伸、垂直微压扁
  now += 16;
  session.drag.move({ position: 62, rawPosition: 62 }, now);
  now += 16;
  session.drag.move({ position: 76, rawPosition: 76 }, now);
  now += 16;
  const fastFrame = session.readFrame(76, layout, session.lift.read(now), now);
  assert.ok(fastFrame.scaleX > 1.08, `快速滑动应出现水平拉伸，实际 ${fastFrame.scaleX}`);
  assert.ok(fastFrame.scaleY < 0.96, `快速滑动应伴随面积守恒纵向微压扁，实际 ${fastFrame.scaleY}`);

  // 拖过右端上限（94%）：出现柔和橡皮筋过冲且水平挤压、纵向拱起
  now += 20;
  session.drag.move({ position: 94, rawPosition: 120 }, now);
  now += 120;
  const edgeFrame = session.readFrame(94, layout, session.lift.read(now), now);
  assert.ok(edgeFrame.position > 94.5 && edgeFrame.position <= 94 + sliderMotion.MAX_OVERTRAVEL);
  assert.ok(edgeFrame.scaleX < 0.98, `触边挤压时 scaleX 应小于 1，实际 ${edgeFrame.scaleX}`);
  assert.ok(edgeFrame.scaleY > 1.01, `触边挤压时 scaleY 应大于 1，实际 ${edgeFrame.scaleY}`);

  // 松手后回弹至精确提交位置 94% 并回归静止白滑块
  session.settleDrag({ target: 94, restPosition: 94, layout, releaseLens: true });
  now += 120;
  const settling = session.readFrame(94, layout, session.lift.read(now), now);
  assert.equal(settling.gesture, 'snap');
  assert.ok(settling.position > 94 && settling.position < edgeFrame.position);

  now += 400;
  const settled = session.readFrame(94, layout, session.lift.read(now), now);
  assert.equal(settled.position, 94);
  assert.equal(settled.scaleX, 1);
  assert.equal(settled.scaleY, 1);
  assert.equal(session.lift.read(now).value, 0);
  assert.equal(session.reflection.read(now).value, 0);
});

test('端点点击与远端点击轨道触发三次 Hermite 飞行、过冲回弹及中途打断承接', () => {
  let now = 2000;
  const session = sliderMotion.createSliderSession(() => now);
  const layout = {
    buffer: [924, 237],
    layoutWidth: 250,
    layoutHeight: 46,
    rpx: 390 / 750,
    canvasWidth: 308,
    canvasHeight: 79,
    padX: 29,
    padY: 16.5,
  };

  session.beginTapFlight({ from: 6, to: 94, layout });
  now += 120;
  const mid = session.readFrame(94, layout, session.lift.read(now), now);
  assert.equal(mid.gesture, 'tap');
  assert.ok(mid.position > 40 && mid.position < 85);
  assert.ok(mid.scaleX > 1.4, '起飞加速段应明显拉长');
  assert.ok(mid.glassMix > 0.9, '飞行中应处于清透玻璃折射态');

  now += 200; // elapsed = 320ms 过冲挤压回弹段
  const rebound = session.readFrame(94, layout, session.lift.read(now), now);
  assert.ok(rebound.position > 94.5, '到达终点应有轻微液态过冲');
  assert.ok(rebound.scaleX < 0.98 && rebound.scaleY > 1.2, '过冲制动应出现水平挤压与纵向拱起');

  // 中途反向点击回到 6%：无缝承接当前位置与玻璃态，不瞬移
  const interruptedAt = rebound.position;
  session.beginTapFlight({ from: 94, to: 6, layout, displayed: rebound });
  now += 16;
  const reversed = session.readFrame(6, layout, session.lift.read(now), now);
  assert.ok(Math.abs(reversed.position - interruptedAt) < 8, '反向打断应从当前可见位置平滑折返');
  assert.ok(reversed.glassMix > 0.5, '反向打断应承接当前玻璃清透度');

  now += sliderMotion.TAP_DURATION;
  const landed = session.readFrame(6, layout, session.lift.read(now), now);
  assert.equal(landed.position, 6);
  assert.equal(landed.scaleX, 1);
  assert.equal(landed.scaleY, 1);
  assert.equal(landed.glassMix, 0);
});

test('轻按滑块自动补全抬起后柔顺落回；按住远端轨道不放自动承接为抬起玻璃态', () => {
  const f = createSliderComponentFixture({ position: 50 });
  f.attach();
  f.ready();

  // 1) 轻按滑块 60ms 立刻松手：按 PRESS_RISE_MS 补全抬起后再释放
  f.comp.onPressStart({ position: 50, targetPosition: 50, grabbedThumb: true });
  f.advance(60);
  f.comp.onPressEnd({ position: 50, dragged: false, grabbedThumb: true });
  f.advance(100);
  f.canvas.flushFrame();
  assert.ok(f.canvas.uniformValues.uGlassMix > 0.8, '轻按未满抬起时长时应继续展开玻璃态');
  f.advance(120); // 到达 holdRise 结束点，开始释放
  f.advance(450);
  for (let i = 0; i < 60 && f.canvas.flushFrame(); i++) f.advance(16);
  assert.equal(f.canvas.uniformValues.uGlassMix, 0, '抬起补全后应平滑回落至纯白静止态');

  // 2) 点击远端轨道并持续按住超过 210ms：飞行到位后无缝转为按住抬起态而非提前变白
  f.comp.setData({ position: 88 });
  f.comp.onPressStart({ position: 50, targetPosition: 88, grabbedThumb: false });
  f.advance(230);
  f.canvas.flushFrame();
  assert.equal(f.comp.session().drag.isDragging(), true, '远端按住不动到位后应承接为按住态');
  assert.ok(f.canvas.uniformValues.uGlassMix > 0.9, '持续按住期间应保持清透液态玻璃态');
  f.comp.onPressEnd({ position: 88, dragged: false, grabbedThumb: false });
  f.advance(500);
  for (let i = 0; i < 60 && f.canvas.flushFrame(); i++) f.advance(16);
  assert.equal(f.canvas.uniformValues.uGlassMix, 0);
  f.detach();
});

test('不支持 WebGL2 时安全退回原 DOM 滑块；上下文丢失可自动重建且卸载释放上下文', () => {
  const fallback = createSliderComponentFixture({ disableWebgl2: true });
  fallback.attach();
  fallback.ready();
  assert.equal(fallback.comp.data.webglActive, false);
  assert.deepEqual(fallback.events, []);
  fallback.detach();

  const f = createSliderComponentFixture({ position: 50 });
  f.attach();
  f.ready();
  assert.equal(f.comp.data.webglActive, true);

  // 页面隐藏停止动画，返回页面重新生效
  f.comp.onTapJump({ from: 50, to: 94 });
  assert.ok(f.canvas.rafQueue.size > 0);
  f.hide();
  assert.equal(f.canvas.rafQueue.size, 0);
  f.show();
  assert.equal(f.comp.data.webglActive, true);

  // 上下文丢失降级 → 恢复后重建 Canvas 并重新激活
  const lostCanvas = f.canvas;
  lostCanvas.loseContext();
  assert.equal(f.comp.data.webglActive, false);
  const freshCanvas = createMockWebgl2Canvas();
  f.swapCanvas(freshCanvas);
  lostCanvas.restoreContext();
  assert.equal(f.comp.data.webglActive, true);
  assert.ok(freshCanvas.drawCount >= 1);

  // 组件卸载释放 WebGL2 上下文
  f.detach();
  assert.equal(freshCanvas.loseContextCount, 1);
});

test('玻璃预览及帮助中心按需分包，城市图片只在预览分包保留一份', () => {
  const app = require('../miniprogram/app.json');
  const { sections } = require('../miniprogram/pages/settings/content');
  const glass = app.subpackages.find(entry => entry.name === 'liquidGlassLab');
  const help = app.subpackages.find(entry => entry.name === 'helpCenter');
  const glassPages = glass.pages.map(page => `/${glass.root}/${page}`);
  const helpPages = help.pages.map(page => `/${help.root}/${page}`);
  assert.ok(glassPages.includes(sections.appearance.groups[0].items[0].url));
  assert.ok(helpPages.includes('/pages/help-center/index'));
  assert.ok(!app.pages.includes('pages/liquid-glass/index') && !app.pages.includes('pages/help-center/index'));
  for (const page of glassPages) {
    const markup = fs.readFileSync(path.join(miniprogram, page + '.wxml'), 'utf8');
    assert.ok(markup.includes(`/${glass.root}/images/dock-preview/`));
  }
  for (const id of ['tokyo', 'sydney', 'hong-kong', 'new-york']) {
    assert.ok(fs.existsSync(path.join(miniprogram, glass.root, 'images/dock-preview', `${id}.jpg`)));
    assert.ok(!fs.existsSync(path.join(miniprogram, 'images/dock-preview', `${id}.jpg`)));
  }
  assert.ok(!fs.existsSync(path.join(miniprogram, 'components/liquid-glass-slider/index.js')));
});

test('液态玻璃设置页集成滑块组件：端点点击飞行、拖拽传未截断坐标、失败不假飞行', () => {
  const pageJson = JSON.parse(fs.readFileSync(settingsPage + '.json', 'utf8'));
  const pageWxml = fs.readFileSync(settingsPage + '.wxml', 'utf8');
  const pageWxss = fs.readFileSync(settingsPage + '.wxss', 'utf8');
  assert.equal(pageJson.usingComponents['liquid-glass-slider'], '../../components/liquid-glass-slider/index');
  assert.match(pageWxml, /<liquid-glass-slider\s+id="dock-slider-glass"/);
  assert.match(pageWxml, /bind:webglchange="onSliderWebglChange"/);
  assert.match(pageWxss, /\.dock-slider-control\.is-webgl-active\s+\.dock-slider-thumb\s*\{\s*opacity:\s*0;\s*\}/);

  let definition;
  let shouldFailSave = false;
  const storage = new Map([['dockBlur', 8]]);
  const calls = [];
  const sliderStub = {
    onPressStart: arg => calls.push(['start', arg]),
    onDragMove: arg => calls.push(['move', arg]),
    onPressEnd: arg => calls.push(['end', arg]),
    onPressCancel: arg => calls.push(['cancel', arg]),
    onTapJump: arg => calls.push(['jump', arg]),
  };

  vm.runInNewContext(fs.readFileSync(settingsPage + '.js', 'utf8'), {
    Page: value => { definition = value; },
    wx: {
      getStorageSync: key => storage.get(key),
      setStorageSync: (key, value) => {
        if (shouldFailSave) throw new Error('disk full');
        storage.set(key, value);
      },
      showToast() {},
      vibrateShort() {},
    },
    getCurrentPages: () => [],
    require: createRequire(settingsPage + '.js'),
  });

  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(values) { Object.assign(this.data, values); },
    selectComponent: id => (id === '#dock-slider-glass' ? sliderStub : null),
  };

  page.onLoad();
  page._track = { left: 0, width: 200 };
  page.onSliderWebglChange({ detail: { active: true } });
  assert.equal(page.data.sliderWebglActive, true);

  // 点击右端点按钮触发平滑飞行
  page.selectSlider({ currentTarget: { dataset: { value: 13 } } });
  const jumpCall = calls.pop();
  assert.equal(jumpCall[0], 'jump');
  assert.equal(jumpCall[1].from, 50);
  assert.equal(jumpCall[1].to, 94);

  // 保存失败时不触发虚假飞行动画
  shouldFailSave = true;
  page.selectSlider({ currentTarget: { dataset: { value: 3 } } });
  assert.equal(calls.length, 0);
  shouldFailSave = false;

  // 拖出右边界时透传未截断 rawPosition 供橡皮筋挤压计算
  page.startSliderDrag({ touches: [{ identifier: 1, clientX: 188 }], target: { dataset: { thumb: true } } });
  assert.equal(calls[0][0], 'start');
  assert.equal(calls[0][1].grabbedThumb, true);
  page.moveSliderDrag({ touches: [{ identifier: 1, clientX: 220 }] });
  const moveCall = calls.find(c => c[0] === 'move');
  assert.ok(moveCall, '拖拽应转发 onDragMove');
  assert.equal(moveCall[1].position, 94);
  assert.ok(moveCall[1].rawPosition > 100, '应透传越界 rawPosition 驱动橡皮筋动画');
  page.endSliderDrag({ changedTouches: [{ identifier: 1, clientX: 220 }] });
  assert.equal(calls.at(-1)[0], 'end');
  assert.equal(calls.at(-1)[1].dragged, true);
});
