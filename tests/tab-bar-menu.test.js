const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createTabSelection, DOCK_SLOT_COUNT, PUBLISH_SLOT } = require('../miniprogram/utils/tab-selection');
const dockTransparency = require('../miniprogram/utils/dock-transparency');
const dockBlur = require('../miniprogram/utils/dock-blur');
const { createDockSession } = require('../miniprogram/custom-tab-bar/dock-session');
const tabPosition = index => [0, 100, 300, 400][index];

function fixture(options = {}) {
  let definition;
  const routes = [];
  const navigation = [], toasts = [];
  const pages = [];
  const selection = options.selection || createTabSelection(options.now);
  const timers = new Map(); let timerSequence = 0;
  const session = createDockSession(options.now);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/custom-tab-bar/index.js'), 'utf8'), {
    Component: value => { definition = value; },
    require: name => {
      if (name === '../utils/dock-transparency') return dockTransparency;
      if (name === '../utils/dock-blur') return dockBlur;
      if (name === '../utils/tab-page-layout') return require('../miniprogram/utils/tab-page-layout');
      if (name === '../utils/tab-selection') return { ...selection, createTabSelection: () => selection, DOCK_SLOT_COUNT, PUBLISH_SLOT };
      if (name === './dock-session') return { createDockSession, sharedDockSession: session };
      if (name.startsWith('./')) return require(path.join(__dirname, '../miniprogram/custom-tab-bar', name));
      throw new Error('Unexpected require: ' + name);
    },
    setTimeout: (callback, delay) => { const id = ++timerSequence; timers.set(id, { callback: () => { timers.delete(id); callback(); }, delay }); return id; },
    clearTimeout: id => timers.delete(id),
    getCurrentPages: () => pages,
    wx: { getStorageSync: options.getStorageSync, switchTab: value => { routes.push(value.url); navigation.push(value); if (options.switchTab) options.switchTab(value); else value.complete(); },
      showToast: value => toasts.push(value.title), ...(options.nextTick ? { nextTick: options.nextTick } : {}) },
  });
  const bar = { ...definition.methods, triggerEvent(name, detail) {
    if (name === 'closemenu') pages.at(-1)?.closeMenu?.();
    if (name === 'tabselect') routes.push(this.data.items[detail.index].path);
  }, data: { ...structuredClone(definition.data), previewBlur: options.previewBlur ?? -1 }, setData(values, callback) {
    const before = { ...this.data }; Object.assign(this.data, values);
    if (['authBlocked', 'commentsOpen', 'composerOpen', 'menuOpen'].some(key => before[key] !== this.data[key]))
      definition.observers['authBlocked, commentsOpen, composerOpen, menuOpen'].call(this);
    if (callback) (options.paint ? options.paint(callback) : callback());
  } };
  return { bar, routes, pages, navigation, toasts, selection, timers,
    attach: () => definition.lifetimes.attached.call(bar), ready: () => definition.lifetimes.ready.call(bar),
    show: () => definition.pageLifetimes.show.call(bar), hide: () => definition.pageLifetimes.hide.call(bar),
    detach: () => definition.lifetimes.detached.call(bar) };
}

test('玻璃设置同时同步两项材质到缓存底栏，预览保持独立', () => {
  const storage = new Map([['dockTransparency', 22], ['dockBlur', 0]]);
  const getStorageSync = key => storage.get(key);
  const api = { setStorageSync: (key, value) => storage.set(key, value) };
  const source = fixture({ getStorageSync });
  const cached = fixture({ getStorageSync, selection: source.selection });
  const preview = fixture({ getStorageSync, previewBlur: 4, selection: source.selection });
  source.attach();
  cached.attach();
  cached.hide();
  preview.attach();
  assert.equal(source.bar.data.dockGlassStyle, dockTransparency.glassStyle(70) + ' --dock-material-blur:3px;');
  assert.equal(preview.bar.data.dockGlassStyle, dockTransparency.glassStyle(66) + ' --dock-material-blur:4px;');
  preview.bar.updatePreviewBlur(7.125);
  assert.equal(preview.bar.data.dockGlassStyle, dockTransparency.glassStyle(53.5) + ' --dock-material-blur:7.125px;');
  const previewState = { ...preview.bar.data };
  preview.bar.switchTab({ currentTarget: { dataset: { index: 3 } } });
  preview.bar.openComposer();
  assert.deepEqual(preview.routes, []);
  dockBlur.saveBlur(api, 20);
  assert.equal(storage.get('dockBlur'), 13);
  assert.equal(storage.get('dockTransparency'), 22);
  assert.equal(source.bar.data.dockGlassStyle, dockTransparency.glassStyle(30) + ' --dock-material-blur:13px;');
  assert.equal(cached.bar.data.dockGlassStyle, source.bar.data.dockGlassStyle);
  assert.deepEqual(preview.bar.data, previewState);
  const fresh = fixture({ getStorageSync });
  fresh.attach();
  assert.equal(fresh.bar.data.dockGlassStyle, source.bar.data.dockGlassStyle);
  source.detach();
  cached.detach();
  fresh.detach();
  preview.detach();
});

test('滑块与选中胶囊继续使用原有透明度计算', () => {
  const initial = dockTransparency.glassStyle(dockTransparency.DEFAULT_TRANSPARENCY);
  assert.equal(dockBlur.readBlur({ getStorageSync: () => '' }), 8);
  assert.match(initial, /--dock-glass-fill:0\.500/);
  assert.match(initial, /--dock-material-opacity:0\.600; --dock-material-fallback-opacity:0\.950;/);
  assert.match(initial, /--dock-surface-filter:blur\(1\.596px\) saturate\(140\.00%\) contrast\(1\.0200\)/);
  assert.match(initial, /--dock-lens-filter:blur\(1\.596px\) saturate\(145\.00%\)/);
  const clearer = dockTransparency.glassStyle(80);
  assert.match(clearer, /--dock-material-opacity:0\.300; --dock-material-fallback-opacity:0\.650;/);
  assert.match(clearer, /--dock-surface-filter:blur\(0\.638px\)/);
  assert.match(clearer, /--dock-lens-filter:blur\(0\.638px\)/);
  assert.match(clearer, /--dock-optics-display:block/);
  const clear = dockTransparency.glassStyle(100);
  assert.match(clear, /--dock-glass-fill:0\.000/);
  assert.match(clear, /--dock-glass-strength:0\.000/);
  assert.match(clear, /--dock-optics-display:none/);
  const styles = fs.readFileSync(path.join(__dirname, '../miniprogram/custom-tab-bar/nav-glass.wxss'), 'utf8');
  assert.match(styles, /\.nav-glass-effect,\s*\.tab-indicator-refraction\s*\{ display: var\(--dock-optics-display, block\)/);
});

test('设置页连续联动玻璃效果，每次滑入中心只轻震一次且只保存已确认的值', () => {
  let definition;
  const storage = new Map([['dockBlur', 12], ['dockTransparency', 32]]);
  const vibrations = [];
  const wx = {
    getStorageSync: key => storage.get(key), setStorageSync: (key, value) => storage.set(key, value),
    vibrateShort: options => vibrations.push(options.type),
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/liquid-glass/index.js'), 'utf8'), {
    Page: value => { definition = value; }, wx, getCurrentPages: () => [],
    require: name => require(name.replace('../../', '../miniprogram/')),
  });
  const settings = { ...definition, data: structuredClone(definition.data), setData(values) { Object.assign(this.data, values); } };
  settings.onLoad();
  settings._track = { left: 0, width: 200 };
  const touch = clientX => ({ identifier: 1, clientX });
  const move = clientX => settings.moveSliderDrag({ touches: [touch(clientX)] });
  assert.equal(settings.data.blur, 12);
  for (const [index, percentage] of [70, 66, 62, 58, 54, 50, 46, 42, 38, 34, 30].entries()) {
    assert.equal(dockBlur.transparencyForBlur(3 + index), percentage);
  }
  settings.startSliderDrag({ touches: [touch(12)] });
  assert.equal(settings.data.blur, 3);
  move(188);
  assert.equal(settings.data.blur, 13);
  assert.deepEqual(vibrations, []);
  move(103);
  assert.equal(settings.data.blur, 8);
  assert.equal(settings.data.snapped, true);
  assert.deepEqual(vibrations, ['light']);
  move(105);
  assert.ok(settings.data.blur > 8 && settings.data.blur < 8.03);
  move(107);
  assert.equal(settings.data.snapped, false);
  assert.ok(settings.data.blur > 8.03);
  move(104);
  assert.deepEqual(vibrations, ['light']);
  move(124);
  move(97);
  assert.equal(settings.data.blur, 8);
  assert.deepEqual(vibrations, ['light', 'light']);
  move(124);
  const before = settings.data.blur;
  move(125);
  assert.ok(settings.data.blur > before && settings.data.blur - before < 0.1);
  assert.equal(storage.get('dockBlur'), 12);
  settings.onHide();
  assert.equal(settings.data.blur, 12);
  settings.startSliderDrag({ touches: [touch(125)] });
  settings.endSliderDrag({ changedTouches: [touch(125)] });
  assert.equal(storage.get('dockBlur'), settings.data.blur);
  assert.ok(settings.data.blur > 9 && settings.data.blur < 10);
  assert.equal(storage.get('dockTransparency'), 32);
});

test('设置页预览滑到目标后回到顶部，触碰可以取消回位', () => {
  let definition, now = 0;
  const timers = new Map();
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/pages/liquid-glass/index.js'), 'utf8'), {
    Page: value => { definition = value; },
    require: name => require(name.replace('../../', '../miniprogram/')),
    Date: { now: () => now },
    setTimeout(callback, delay) { timers.set(callback, now + delay); return callback; },
    clearTimeout(callback) { timers.delete(callback); },
  });
  const advance = milliseconds => {
    const end = now + milliseconds;
    while (timers.size) {
      const [callback, due] = timers.entries().next().value;
      if (due > end) break;
      timers.delete(callback);
      now = due;
      callback();
    }
    now = end;
  };
  const open = () => {
    const page = { ...definition, data: { ...definition.data }, setData(values) { Object.assign(this.data, values); } };
    page.onReady();
    advance(400);
    return page;
  };

  const page = open();
  advance(480);
  assert.equal(page.data.previewScrollTop, 75);
  advance(480);
  assert.equal(page.data.previewScrollTop, 150);
  advance(140);
  assert.equal(page.data.previewScrollTop, 150);
  advance(480);
  assert.equal(page.data.previewScrollTop, 75);
  advance(480);
  assert.equal(page.data.previewScrollTop, 0);
  assert.equal(page.data.previewScrollTarget, 'dock-preview-start');

  const interrupted = open();
  advance(480);
  interrupted.cancelPreviewHint();
  advance(2060);
  assert.equal(timers.size, 0);
  assert.equal(interrupted.data.previewScrollTop, 75);
  assert.equal(interrupted.data.previewScrollTarget, '');
});

test('玻璃按压只改变材质，移出、取消、遮挡和切页隐藏都清除按压', () => {
  const { bar, routes, attach, hide, show } = fixture();
  const touch = { identifier: 1, clientX: 20, clientY: 60 };
  const press = (glass, index) => bar.pressGlass({ currentTarget: { dataset: { glass, index } }, touches: [touch] });
  attach();
  bar.setData({ selected: 0 });
  press('tabs', 0);
  assert.equal(bar.data.glassPressedIndex, 0);
  bar.moveGlassPress({ touches: [{ ...touch, clientX: 34 }] });
  assert.equal(bar.data.glassPress, '');

  press('compose');
  assert.equal(bar.data.glassPress, 'compose');
  assert.equal(bar.data.glassPressedIndex, -1);
  bar.releaseGlass({ touches: [] });
  assert.equal(bar.data.glassPress, '');

  press('tabs', 1);
  assert.equal(bar.data.selected, 0);
  bar.setData({ menuOpen: true });
  assert.equal(bar.data.glassPress, '');
  press('tabs', 1);
  assert.equal(bar.data.glassPress, '');
  bar.setData({ menuOpen: false });
  press('tabs', 0);
  hide();
  show();
  assert.equal(bar.data.glassPress, '');
  assert.deepEqual(routes, []);
});

test('菜单展开时点导航只收起当前主页菜单，收起后导航正常切换', () => {
  const { bar, routes, pages } = fixture();
  let closed = 0;
  pages.push({ closeMenu() { throw new Error('不应操作前一个页面'); } });
  pages.push({ closeMenu() { closed += 1; bar.data.menuOpen = false; } });
  bar.data.selected = 3;
  bar.data.menuOpen = true;
  bar.switchTab({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(closed, 1);
  assert.equal(routes.length, 0);
  assert.equal(bar.data.menuOpen, false);
  bar.switchTab({ currentTarget: { dataset: { index: 0 } } });
  assert.deepEqual(routes, ['/pages/home/index']);
});

test('点击导航变暗区域可收起菜单；不存在当前页面时安全返回', () => {
  const { bar, pages } = fixture();
  assert.doesNotThrow(() => bar.closeProfileMenu());
  pages.push({});
  assert.doesNotThrow(() => bar.closeProfileMenu());
  let closed = 0;
  pages.push({ closeMenu() { closed += 1; } });
  bar.closeProfileMenu();
  assert.equal(closed, 1);
});

test('最右导航显示搜索图标并打开搜索页', () => {
  const { bar, routes } = fixture();
  assert.equal(bar.data.items[3].label, '搜索');
  assert.equal(bar.data.items[3].icon, 'search');
  bar.data.selected = 0;
  bar.switchTab({ currentTarget: { dataset: { index: 3 } } });
  assert.deepEqual(routes, ['/pages/search/index']);
});

test('缩放途中快速反向，新目标从当前尺寸继续放大', () => {
  let now = 1000;
  const selection = createTabSelection(() => now);
  const id = selection.begin(0, 3, true);
  selection.start(3, id);
  now += 100;
  selection.begin(3, 0);
  const second = selection.read(0);
  assert.ok(second.scaleFrom > .8 && second.scaleFrom < 1);
  now += 150;
  assert.equal(selection.read(0).scaleFrom, second.scaleFrom);
});

test('胶囊在最外侧越过大胶囊边界，再挤压并回弹到原形', () => {
  for (const [from, to] of [[0, 3], [3, 0], [1, 0], [2, 3], [1, 2], [2, 1]]) {
    const selection = createTabSelection(() => 1000);
    selection.start(to, selection.begin(from, to));
    const { frames, duration } = selection.read(to);
    const arrival = frames[10], squeezed = frames[17], settled = frames.at(-1);
    const direction = Math.sign(to - from);
    const leadingEdge = frame => frame.position + direction * 50 * frame.scaleX;
    const outer = to === 0 || to === 3;
    const edgeReach = outer ? 16 / 130 * 100 : 0;
    const boundary = tabPosition(to) + direction * (50 + edgeReach);
    assert.ok(frames.slice(1, 11).every(frame => frame.scaleX > 1 && frame.scaleY < 1));
    assert.ok(Math.abs(leadingEdge(arrival) - boundary) < 1e-8);
    if (outer) assert.ok(Math.abs(leadingEdge(arrival) - tabPosition(to)) > 50 + 10 / 130 * 100);
    for (const frame of frames) {
      assert.ok(direction * (leadingEdge(frame) - boundary) < 1e-8);
    }
    assert.ok(squeezed.scaleX < .87 && squeezed.scaleX >= .79);
    assert.ok(squeezed.scaleY > 1.15 && squeezed.scaleY < 1.27);
    assert.ok(frames[11].scaleX < arrival.scaleX && frames[11].scaleY > arrival.scaleY);
    assert.equal(duration - 340, 320);
    assert.ok(frames[12].scaleX > squeezed.scaleX && frames[12].velocity !== 0);
    for (const frame of frames) assert.ok(Math.abs(frame.scaleX * frame.scaleY - 1) < 1e-8);
    assert.ok(direction * (squeezed.position - tabPosition(to)) <= 10.5 + edgeReach + 1e-8);
    for (const frame of frames.slice(10, 18)) {
      assert.ok(Math.abs(leadingEdge(frame) - leadingEdge(arrival)) < 1e-8);
    }
    assert.ok(direction * (frames[20].position - tabPosition(to)) > 0);
    assert.ok(direction * (frames[26].position - tabPosition(to)) > 0);
    assert.equal(frames[27].position, tabPosition(to));
    assert.ok(frames[26].scaleY > 1 && frames[27].scaleX < 1);
    for (let step = 18; step < frames.length; step++) {
      assert.ok(frames[step].scaleY < frames[step - 1].scaleY);
      assert.ok(frames[step].scaleX > frames[step - 1].scaleX);
    }
    assert.equal(settled.position, tabPosition(to));
    assert.equal(settled.scaleX, 1);
    assert.equal(settled.scaleY, 1);
  }
});

test('胶囊反向和失败回退保留惯性', () => {
  let now = 1000;
  const selection = createTabSelection(() => now);
  const id = selection.begin(0, 3);
  selection.start(3, id);
  const initial = selection.read(3);
  assert.equal(initial.velocity, 0);
  assert.equal(initial.scaleX, 1);
  assert.equal(initial.scaleY, 1);
  assert.equal(initial.frames.at(-1).position, 400);
  assert.equal(initial.frames.at(-1).scaleX, 1);

  now += 45;
  const fast = selection.read(3);
  assert.ok(fast.position > 0 && fast.position < 150);
  assert.ok(fast.scaleX > 1.22 && fast.scaleX < 1.30);
  assert.ok(fast.scaleY < .89);
  now += 115;
  const slow = selection.read(3);
  assert.ok(slow.position > fast.position && slow.position < 400);
  assert.ok(slow.scaleX > 1 && slow.scaleY < 1);
  assert.ok(slow.velocity > 0 && slow.velocity < fast.velocity);
  assert.equal(initial.frames.at(-1).scaleY, 1);

  now = 1045;
  assert.equal(selection.rollback(id, 0), true);
  const returning = selection.read(0);
  assert.equal(returning.position, fast.position);
  assert.equal(returning.velocity, fast.velocity);
  assert.equal(returning.scaleX, fast.scaleX);
  now += 20;
  assert.ok(selection.read(0).position > returning.position);
  now += 60;
  const turning = selection.read(0);
  assert.ok(turning.velocity < 0);

  const next = selection.begin(0, 3);
  now += 40;
  assert.equal(selection.read(3).position, turning.position);
  assert.equal(selection.read(3).velocity, turning.velocity);
  selection.start(3, next);
  assert.equal(selection.read(3).scaleX, turning.scaleX);
});

test('直接进入标签页不从首页虚假滑动，过期动画也只呈现正确终点', () => {
  let now = 1000;
  const selection = createTabSelection(() => now), f = fixture({ selection });
  f.pages.push({ route: 'pages/messages/index', data: {} }); f.attach(); f.bar.initializeTab(2); f.ready(); f.show();
  assert.equal(f.bar.data.selected, 2); assert.equal(f.bar.data.indicatorPosition, 300);
  assert.equal(f.bar.data.indicatorAnimating, false); assert.equal(f.timers.size, 0);
  const id = selection.begin(0, 2); selection.start(2, id); now += 700;
  const late = fixture({ selection }); late.pages.push({ route: 'pages/messages/index', data: {} }); late.attach(); late.bar.initializeTab(2);
  assert.equal(late.bar.data.indicatorPosition, 300); assert.equal(late.bar.data.indicatorAnimating, false);
});

test('登录、评论、发布遮挡期间底栏不分发切换或发布；侧栏打开时只收起菜单', () => {
  const f = fixture();
  const events = [];
  f.bar.triggerEvent = (name, detail) => events.push([name, detail?.index]);
  const click = () => f.bar.switchTab({ currentTarget: { dataset: { index: 3 } } });
  f.attach();
  f.bar.initializeTab(0);
  for (const flag of ['authBlocked', 'commentsOpen', 'composerOpen']) {
    f.bar.syncFromPage(0, { [flag]: true });
    click(); f.bar.openComposer();
    f.bar.syncFromPage(0, { [flag]: false });
  }
  assert.deepEqual(events, []);
  f.bar.syncFromPage(0, { menuOpen: true });
  click(); f.bar.openComposer();
  assert.deepEqual(events.map(([name]) => name), ['closemenu', 'closemenu']);
  f.bar.syncFromPage(0, { menuOpen: false });
  f.bar.syncFromPage(2, { authBlocked: true });
  click(); f.bar.openComposer();
  assert.deepEqual(events.slice(2), [['tabselect', 3], ['compose', undefined]]);
  f.detach();
});
