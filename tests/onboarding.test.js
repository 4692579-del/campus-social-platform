const { runSource } = require('./helpers/vm-source');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { INTEREST_GROUPS, ALL_INTERESTS, normalizeInterestIds } = require('../miniprogram/utils/interests');
const { validateNickname, normalizeGender } = require('../miniprogram/pages/onboarding/onboarding-profile');

function createRuntime({ envVersion = 'develop', cachedUser = null, storageInit = {}, previousPage } = {}) {
  const storage = new Map(Object.entries(storageInit));
  const calls = [];
  const timers = [];

  const wxMock = {
    getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
    getWindowInfo: () => ({ statusBarHeight: 44, windowHeight: 844, windowWidth: 390 }),
    getMenuButtonBoundingClientRect: () => ({ top: 48, height: 32, left: 296, right: 383, width: 87 }),
    getStorageSync: key => (storage.has(key) ? structuredClone(storage.get(key)) : ''),
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    removeStorageSync: key => storage.delete(key),
    hideKeyboard: () => calls.push(['hideKeyboard']),
    showToast: opts => calls.push(['toast', opts.title]),
    navigateTo: opts => calls.push(['navigateTo', opts.url]),
    navigateBack: () => calls.push(['navigateBack']),
    redirectTo: opts => calls.push(['redirectTo', opts.url]),
    chooseMedia: opts => opts.success({ tempFiles: [{ tempFilePath: '/tmp/picked-avatar.png' }] }),
    getImageInfo: opts => opts.success({ width: 512, height: 512 }),
  };

  const realUserRef = cachedUser ? structuredClone(cachedUser) : null;
  let provisional, signedInUser;
  const userServiceMock = {
    getSessionVersion: () => 1,
    getCachedUser: () => signedInUser || (realUserRef ? structuredClone(realUserRef) : null),
    cloudSession: () => ({}),
    restore: async () => (realUserRef ? structuredClone(realUserRef) : null),
    updateProfile() { throw new Error('测试模式禁止修改真实用户资料'); },
    stageLogin: user => (provisional = { user, version: userServiceMock.getSessionVersion() }),
    getOnboardingLogin: () => provisional,
    isOnboardingLogin: attempt => Boolean(attempt && attempt === provisional && attempt.version === userServiceMock.getSessionVersion()),
    cancelOnboardingLogin: attempt => { if (attempt === provisional) provisional = null; },
    prepareOnboardingSession: async () => null,
    confirmOnboardingSession: async () => {},
    commitOnboardingLogin: (attempt, user) => {
      assert.equal(userServiceMock.isOnboardingLogin(attempt), true);
      provisional = null;
      signedInUser = user;
      return user;
    },
  };

  const publishQueue = { enqueueProfileSave: () => '' };
  const moduleCache = new Map();
  function loadModule(absPath) {
    const resolved = absPath.endsWith('.js') ? absPath : absPath + '.js';
    if (moduleCache.has(resolved)) return moduleCache.get(resolved).exports;
    const mod = { exports: {} };
    moduleCache.set(resolved, mod);
    const dir = path.dirname(resolved);
    runSource(resolved, {
      module: mod,
      exports: mod.exports,
      wx: wxMock,
      console,
      setTimeout: (fn, ms) => {
        const entry = { fn, ms, cleared: false };
        timers.push(entry);
        return entry;
      },
      clearTimeout: entry => { if (entry) entry.cleared = true; },
      require(spec) {
        const target = path.resolve(dir, spec);
        if (target.endsWith(path.join('services', 'user'))) return userServiceMock;
        if (target.endsWith(path.join('services', 'publish-queue'))) return publishQueue;
        if (target.endsWith(path.join('shell', 'navigation'))) return { openTab: opts => calls.push(['openTab', opts.url]) };
        if (target.endsWith(path.join('utils', 'glass-dialog'))) {
          return { showGlassModal: async opts => { calls.push(['modal', opts.title]); return { confirm: true }; } };
        }
        return loadModule(target);
      },
    });
    return mod.exports;
  }

  function loadPage(relPath) {
    const absPath = path.resolve(__dirname, '..', relPath);
    const dir = path.dirname(absPath);
    let definition;
    runSource(absPath, {
      Page(def) { definition = def; },
      wx: wxMock,
      console,
      getApp: () => ({ showGlassToast: opts => calls.push(['toast', opts.title]) }),
      getCurrentPages: () => previousPage ? [previousPage, {}] : [{}],
      setTimeout: (fn, ms) => {
        const entry = { fn, ms, cleared: false };
        timers.push(entry);
        return entry;
      },
      clearTimeout: entry => { if (entry) entry.cleared = true; },
      require(spec) {
        const target = path.resolve(dir, spec);
        if (target.endsWith(path.join('services', 'user'))) return userServiceMock;
        if (target.endsWith(path.join('services', 'publish-queue'))) return publishQueue;
        if (target.endsWith(path.join('shell', 'navigation'))) return { openTab: opts => calls.push(['openTab', opts.url]) };
        if (target.endsWith(path.join('utils', 'glass-dialog'))) {
          return { showGlassModal: async opts => { calls.push(['modal', opts.title]); return { confirm: true }; } };
        }
        return loadModule(target);
      },
    });
    const page = {
      ...definition,
      data: structuredClone(definition.data),
      setData(patch, cb) {
        for (const [k, v] of Object.entries(patch)) {
          if (k.includes('.') || k.includes('[')) {
            const parts = k.replace(/\[(\d+)\]/g, '.$1').split('.');
            let cur = this.data;
            for (let i = 0; i < parts.length - 1; i++) cur = cur[parts[i]];
            cur[parts[parts.length - 1]] = v;
          } else {
            this.data[k] = v;
          }
        }
        if (typeof cb === 'function') cb();
      },
    };
    return page;
  }

  function flushTimers() {
    while (timers.length) {
      const next = timers.shift();
      if (!next.cleared) next.fn();
    }
  }

  return { wxMock, storage, calls, loadModule, loadPage, flushTimers, realUserRef, userServiceMock, publishQueue };
}

test('兴趣标签体系覆盖五个分类 42 项，昵称校验复用服务端 1-20 码点规则', () => {
  assert.deepEqual(INTEREST_GROUPS.map(g => g.title), ['校园生活', '兴趣爱好', '社交与生活', '自我成长', '热点与资讯']);
  assert.deepEqual(INTEREST_GROUPS.map(g => g.items.length), [6, 12, 6, 9, 9]);
  assert.equal(ALL_INTERESTS.length, 42);
  assert.deepEqual(
    normalizeInterestIds(['gaming', 'invalid', 'self_discipline', 'campus_news', 'gaming']),
    ['gaming', 'self_discipline', 'campus_news'],
  );

  assert.equal(validateNickname('').ok, false);
  assert.equal(validateNickname('   ').ok, false);
  assert.equal(validateNickname('林清晏').ok, true);
  assert.equal(validateNickname('😀'.repeat(20)).ok, true);
  assert.equal(validateNickname('😀'.repeat(21)).ok, false);
  assert.equal(validateNickname('非法\n昵称').ok, false);
  assert.equal(normalizeGender('male'), 'male');
  assert.equal(normalizeGender('unknown'), '');
});

test('开发版和体验版显示引导实验室，正式版和未知环境拒绝列表、搜索和直接预览', async () => {
  const appConfig = JSON.parse(fs.readFileSync('miniprogram/app.json', 'utf8'));
  assert.ok(appConfig.subpackages.some(pkg => pkg.root === 'pages/onboarding' && pkg.pages.includes('index') && pkg.pages.includes('lab')));
  for (const envVersion of ['develop', 'trial', 'release', 'unknown']) {
    const enabled = ['develop', 'trial'].includes(envVersion);
    const env = createRuntime({ envVersion, previousPage: { route: 'pages/onboarding/lab' } });
    const settings = env.loadPage('miniprogram/pages/settings/index.js');
    settings.applySearch('实验室');
    assert.equal(settings.data.searchResults.length, enabled ? 1 : 0);
    assert.equal(settings.data.groups.some(group => group.entries.some(item => item.url === '/pages/onboarding/lab')), enabled);
    const lab = env.loadPage('miniprogram/pages/onboarding/lab.js');
    lab.onShow();
    assert.equal(lab.data.enabled, enabled);
    const pending = env.userServiceMock.stageLogin({ _id: 'pending' });
    for (const step of ['-1', '0', '1', '2', '3', '99']) {
      const page = env.loadPage('miniprogram/pages/onboarding/index.js');
      await page.onLoad({ mode: 'test', step });
      assert.equal(page.data.ready, enabled && step !== '99');
      if (page.data.ready) {
        assert.equal(page.data.step, Number(step));
        page.onReady();
        env.flushTimers();
        if (step === '2') assert.equal(page.data.selectedInterestCount, 3);
        if (step === '3') assert.equal(page.data.completeSwipeReady, true);
      }
      page.onUnload();
      assert.equal(env.userServiceMock.getOnboardingLogin(), pending);
    }
  }
});

test('完整预览只使用会话内模拟资料和关注，上滑回到工具页，支持重置和切账号隔离', async () => {
  const cachedUser = { _id: 'real', nickname: '真实账号' };
  const env = createRuntime({ cachedUser, previousPage: { route: 'pages/onboarding/lab' } });
  const lab = env.loadPage('miniprogram/pages/onboarding/lab.js');
  lab.onShow();
  lab.preview({ currentTarget: { dataset: { step: 'full' } } });
  assert.deepEqual(env.calls.at(-1), ['navigateTo', '/pages/onboarding/index?mode=test&step=full']);
  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  page.getOpenerEventChannel = () => ({ emit: () => assert.fail('预览不能发送登录事件') });
  await page.onLoad({ mode: 'test', step: 'full' });
  page.onReady();
  env.flushTimers();
  assert.equal(page.data.nickname, '');
  page.onPrimaryAction();
  env.flushTimers();
  page.onNicknameInput({ detail: { value: '预览同学' } });
  page.selectGender({ detail: { value: 'secret' } });
  page.onPrimaryAction();
  env.flushTimers();
  for (const id of ['music', 'photography', 'gaming']) page.toggleInterest({ detail: { id } });
  await page.onPrimaryAction();
  env.flushTimers();
  for (const item of page.data.recommendations.slice(0, 2)) {
    page.toggleFollow({ currentTarget: { dataset: { id: item.accountId } } });
  }
  await page.onPrimaryAction();
  env.flushTimers();
  assert.equal(page.data.step, 3);
  await page.finishOnboarding();
  env.flushTimers();
  assert.equal(env.calls.at(-1)[0], 'navigateBack');
  page.onUnload();
  lab.onShow();
  assert.match(lab.data.summary, /完成入驻.*关注 2 人/);
  await lab.reset();
  lab.onShow();
  assert.equal(lab.data.summary, '暂无测试记录');
  const later = env.loadPage('miniprogram/pages/onboarding/index.js');
  await later.onLoad({ mode: 'test', step: '0' });
  assert.equal(later.data.nickname, '');
  later.onUnload();
  env.userServiceMock.getSessionVersion = () => 2;
  lab.onShow();
  assert.equal(lab.data.summary, '暂无测试记录');
  assert.deepEqual(env.userServiceMock.getCachedUser(), cachedUser);
  assert.equal(env.storage.size, 0);
  assert.ok(!env.calls.some(([name]) => name === 'openTab'));
});

test('资料框使用 Gallery 白卡，性别菜单保留液态拉伸、分离、逐行显现和反向收回', () => {
  const root = 'miniprogram/pages/onboarding/';
  const read = name => fs.readFileSync(root + name, 'utf8');
  const select = 'components/liquid-glass-select/';
  const markup = read(select + 'index.wxml');
  assert.match(read('index.wxml'), /<navigation-back disabled="\{\{finishing \|\| step === 3 \|\| avatarChoosing/);
  assert.doesNotMatch(read('components/nickname-glass/index.wxml'), /dock-glass-surface|regular-glass/);
  assert.doesNotMatch(read('components/interest-accordion/index.wxml').split('class="ob-chip-flow"')[1].split('class="interest-close')[0], /regular-glass/);
  assert.match(markup, /glass-popup-canvas/);
  const trigger = markup.split('class="glass-select-trigger"')[1].split('class="glass-select-label"')[0];
  assert.doesNotMatch(trigger, /opacity:|glassWeight/, '触发框始终保留不透明白底');
  assert.match(markup, /optionStyles\[index\]/);
  assert.doesNotMatch(markup, /regular-glass/);
  assert.equal((markup.match(/class="profile-card /g) || []).length, 2);
  for (const file of [select, 'components/nickname-glass/']) {
    const css = read(file + 'index.wxss');
    assert.match(css, /background: #fff;/);
    assert.doesNotMatch(css, /box-shadow|backdrop-filter|linear-gradient/);
  }
  assert.doesNotMatch(markup, /post-popover/);
  assert.match(read(select + 'index.js'), /new PopupMotion\(REFERENCE_OPTION_COUNT\)/);
  assert.match(read(select + 'popup-renderer.js'), /return melt\(panel,body/);
  const { PopupMotion } = require('../miniprogram/pages/onboarding/components/liquid-glass-select/popup-motion');
  const layout = { width: 330, triggerHeight: 49, triggerY: 28, panelY: 89, panelHeight: 144,
    panelRadius: 26, direction: 1, pad: 28 };
  const motion = new PopupMotion(4);
  function frame(goal) {
    motion.step(1 / 60, goal, false, 3, layout.width, true);
    return motion.shape(layout, goal || motion.open.x >= .004);
  }
  const opening = Array.from({ length: 120 }, () => {
    const shape = frame(true);
    return { shape, joined: motion.joined, first: motion.option(0, 3), last: motion.option(2, 3) };
  });
  assert.ok(opening.some(item => item.joined));
  assert.ok(opening.some(item => item.first.opacity > 0 && item.last.opacity === 0));
  assert.equal(opening.at(-1).shape.parted, true);
  assert.equal(opening.at(-1).last.opacity, 1);
  for (let i = 0; i < 7; i++) frame(false);
  const middle = motion.open.x;
  assert.ok(middle > 0 && middle < 1);
  frame(true);
  assert.ok(motion.open.x >= middle && motion.open.x < 1);
  for (let i = 0; i < 120; i++) frame(false);
  assert.equal(frame(false).blob, null);
});

test('资料白卡遵循 Gallery 的 26pt 连续圆角，短边限幅，昵称分离和合并不丢轮廓', () => {
  const { CARD_RADIUS, cardDistance, cardClip } = require('../miniprogram/pages/onboarding/components/profile-card');
  const { ActionMotion } = require('../miniprogram/pages/onboarding/components/nickname-glass/action-motion');
  const { traceContour } = require('../miniprogram/pages/onboarding/components/nickname-glass/draw-contour');
  assert.equal(CARD_RADIUS, 26);
  const field = cardDistance(160, 72);
  assert.ok(Math.abs(field(146, 69) - .0176343) < .0001);
  assert.ok(field(155, 67) > 0 && field(152, 64) < 0);
  for (const height of [42, 49, 52, 57, 144]) {
    const clip = cardClip(330, height);
    assert.doesNotMatch(clip, /NaN|Infinity/);
    assert.equal(clip.split(',').length, 132);
    const distance = cardDistance(165, height / 2);
    // At 57px the gallery blends the circular and continuous side tangents.
    assert.ok(Math.abs(distance(165, 0) - (height === 57 ? .04380071 : 0)) < 1e-6);
    assert.equal(distance(0, height / 2), 0);
  }
  const motion = new ActionMotion(false);
  for (const apart of [true, false]) {
    motion.aim(apart);
    let parts;
    for (let i = 0; i < 180; i++) {
      motion.step(1 / 60, 330, 32);
      parts = traceContour(motion.shape(330, 52, 38, 32), 406);
      assert.ok(parts.length === 1 || parts.length === 2);
      for (const top of parts) assert.ok(top.every(([x, y], j) => y >= 0 && (!j || x >= top[j - 1][0])));
    }
    assert.equal(parts.length, apart ? 2 : 1);
  }
});

function onboardingComponent(name) {
  const filename = path.resolve('miniprogram/pages/onboarding/components', name, 'index.js');
  let definition;
  runSource(filename, {
    require: require('node:module').createRequire(filename),
    Component(value) { definition = value; },
  });
  return { ...definition.methods, observers: definition.observers, data: structuredClone(definition.data),
    setData(patch) { Object.assign(this.data, patch); } };
}

test('性别菜单在液态连接分离时即使用正式白卡，回弹和逆向收回继续运行', () => {
  const { PopupMotion } = require('../miniprogram/pages/onboarding/components/liquid-glass-select/popup-motion');
  for (const hz of [30, 60, 120]) {
    const menu = onboardingComponent('liquid-glass-select');
    menu.data.options = [{}, {}, {}];
    menu._layout = { width: 390, triggerHeight: 57, triggerY: 28, panelY: 97, panelHeight: 144,
      panelRadius: 26, direction: 1, pad: 28 };
    const motion = menu._motion = new PopupMotion(4);
    let renders = 0;
    menu._renderer = { isReady: true, draw(w, h, scene) { assert.equal(scene.material.whiteCard, true); renders++; return { ok: true }; } };
    function step(goal) {
      menu._goal = goal;
      const moving = motion.step(1 / hz, goal, false, 3, 390, true);
      assert.ok(menu.draw(goal || motion.open.x >= .004, moving));
      return moving;
    }
    for (let i = 0; i < hz; i++) step(true);
    assert.ok(renders > 0);
    assert.equal(menu.data.interactive, true);
    assert.equal(menu.data.canvasVisible, false);
    assert.equal(menu.data.panelDrawn, true);
    const atOneSecond = renders;
    assert.equal(step(true), true);
    for (let i = 0; i < hz * 5; i++) step(true);
    assert.equal(renders, atOneSecond);
    assert.equal(menu.data.panelGlassStyle, '');
    assert.equal(menu.data.triggerGlassStyle, '');
    let closingBridge = false;
    for (let i = 0; i < hz; i++) {
      const visible = menu.data.canvasVisible;
      const before = renders;
      step(false);
      if (visible && !menu.data.canvasVisible) assert.equal(renders, before + 1, '隐藏前清掉最后一帧连接');
      if (menu.data.glassWeight === 0 && menu.data.triggerGlassStyle) closingBridge = true;
    }
    assert.ok(closingBridge, '融合期间白底继续跟随轮廓');
    assert.ok(renders > atOneSecond);
    assert.equal(menu.data.panelDrawn, false);
  }
});

test('昵称输入和清空后保留最后绘制的轮廓，清空按钮不另挂玻璃层', () => {
  const { ActionMotion } = require('../miniprogram/pages/onboarding/components/nickname-glass/action-motion');
  const field = onboardingComponent('nickname-glass');
  field._layout = { width: 332, height: 49, pad: 38, canvasWidth: 408, canvasHeight: 125, spacerTravel: 32, dpr: 3 };
  field._motion = new ActionMotion(false);
  for (const apart of [true, false]) {
    field._motion.aim(apart);
    let frames = 0;
    while (field._motion.step(1 / 60, 332, 32)) assert.ok(++frames < 600);
    field.draw();
    assert.doesNotMatch(field.data.tintStyle, /filter|blur/);
    assert.match(field.data.tintStyle, /clip-path:polygon/);
    assert.equal(field.data.clearVisible, apart);
    assert.equal(field.data.clearEnabled, apart);
    const state = structuredClone(field.data);
    field.draw();
    assert.deepEqual(field.data, state);
  }
  const markup = fs.readFileSync('miniprogram/pages/onboarding/components/nickname-glass/index.wxml', 'utf8');
  assert.doesNotMatch(markup.match(/<button[^]*?<\/button>/)[0], /regular-glass/);
});

test('兴趣标签收纳到右侧徽标中心，位置与滚动无关，已选数字随反选和清空同步', () => {
  const accordion = onboardingComponent('interest-accordion');
  const groups = INTEREST_GROUPS.slice(0, 2);
  const update = selected => accordion.observers['groups, selected'].call(accordion, groups, selected);
  update({ gaming: true, music: true, clubs: true });
  assert.deepEqual([...accordion.data.groupCounts], [1, 2]);
  assert.deepEqual([...accordion.data.countOwners], ['clubs', 'gaming']);
  update({ gaming: false, music: true });
  assert.deepEqual([...accordion.data.groupCounts], [0, 1]);
  update({ gaming: true });
  assert.deepEqual([...accordion.data.countOwners], ['', 'gaming']);
  update({});
  assert.deepEqual([...accordion.data.countOwners], ['', '']);
  assert.deepEqual([...accordion.data.groupCounts], [0, 0]);

  accordion._visible = true;
  Object.assign(accordion.data, { active: true, openIndex: 1, groups });
  const dataset = { id: 'music', groupIndex: 1 };
  let top = 505;
  const rect = () => ({ dataset, top: top + 80, left: 120, width: 100, height: 40 });
  const query = {
    select() { return this; }, selectAll() { return this; },
    boundingClientRect() { return this; },
    exec(cb) {
      cb?.([{ height: 420 }, groups.map(() => ({ width: 140, height: 56 })),
        groups.map(() => ({ left: 50, top, width: 300, height: 200 })), [rect()]]);
    },
  };
  accordion.createSelectorQuery = () => query;
  accordion.measure();
  assert.equal(accordion.data.routes.music, '--dx:32.00px;--dy:-96.00px;--dot:0.5000;--squeeze:0.2000;');
  top = -10;
  accordion.measure();
  assert.match(accordion.data.routes.music, /--dy:-96.00px/);

});

test('收纳数字和标签共用卡片进度，跨过右上圆角、反向和停稳时都在可见范围内', () => {
  const { createPill, aimPill, advancePill } = require('../miniprogram/pages/onboarding/components/interest-accordion/pill-motion');
  const accordion = onboardingComponent('interest-accordion');
  for (const hz of [30, 60, 120]) {
    const pill = createPill({ width: 138, height: 56 }, { width: 320, height: 340 }, true);
    const frame = () => {
      const style = accordion.pillStyle(pill);
      const value = name => Number(style.match(new RegExp('--' + name + ':([0-9.]+);'))[1]);
      const x = 254 + (150 - 254) * value('fly-x');
      const y = 300 + (4 - 300) * value('fly-y');
      const w = 100 - 80 * value('shrink');
      const h = 40 - 20 * value('shrink');
      assert.ok(x + w / 2 <= pill.width.x + 26 && y - h / 2 >= -10 && y + h / 2 <= pill.height.x);
      if (value('merge') > 0) assert.equal(w, 20);
      return [x, y, w, h, value('merge')];
    };
    for (const [open, seconds] of [[false, .25], [true, .1], [false, .6], [true, .6]]) {
      const previous = frame();
      aimPill(pill, open);
      assert.deepEqual(frame(), previous);
      for (let i = 0; i < seconds * hz; i++) {
        advancePill(pill, 1 / hz);
        frame();
      }
      if (seconds > .5) assert.deepEqual(frame(), open ? [254, 300, 100, 40, 0] : [150, 4, 20, 20, 1]);
    }
  }
});

test('兴趣卡片展开、反向收起和高光结束时保持同一尺寸来源', () => {
  const { createPill, aimPill, advancePill } = require('../miniprogram/pages/onboarding/components/interest-accordion/pill-motion');
  const accordion = onboardingComponent('interest-accordion');
  const pill = createPill({ width: 120, height: 56 }, { width: 320, height: 188 }, false);
  const closed = accordion.pillStyle(pill);
  for (const [open, count] of [[true, 12], [false, 6], [true, 35], [true, 200], [false, 35]]) {
    aimPill(pill, open);
    for (let i = 0; i < count; i++) {
      advancePill(pill, 1 / 60);
      const style = accordion.pillStyle(pill);
      assert.ok(style.startsWith('width:' + pill.width.x.toFixed(2) + 'px;height:' + pill.height.x.toFixed(2) + 'px;'));
      assert.ok(pill.height.x >= 56 && pill.height.x <= 188);
      if (!pill.moving && open) assert.match(style, /^width:320\.00px;height:188\.00px;/);
    }
  }
  assert.equal(accordion.pillStyle(pill), closed);
});

test('兴趣分类同时收放和快速反向时，每帧复用同一层白色连续圆角', () => {
  const { createPill, aimPill, advancePill } = require('../miniprogram/pages/onboarding/components/interest-accordion/pill-motion');
  const accordion = onboardingComponent('interest-accordion');
  const css = fs.readFileSync('miniprogram/pages/onboarding/components/interest-accordion/index.wxss', 'utf8');
  const { listCardClip } = require('../miniprogram/pages/onboarding/components/profile-card');
  assert.equal(accordion.data.listCardClip, listCardClip);
  assert.match(listCardClip, /^polygon\(calc\(100% - min\(50%, /);
  assert.doesNotMatch(listCardClip, /NaN|Infinity|undefined/);
  assert.match(css, /\.interest-pill\s*\{[^}]*background: #fff;/);
  assert.match(css, /\.interest-pill\s*\{[^}]*clip-path: var\(--list-card-clip\)/);
  assert.doesNotMatch(css, /is-morphing|--morph-rim|interest-surface/);
  for (const hz of [30, 60, 120]) {
    const pills = [188, 270].map(height => createPill({ width: 120, height: 56 }, { width: 320, height }, false));
    for (const [target, seconds] of [[0, .6], [1, .23], [0, .14], [1, .6], [-1, .6]]) {
      pills.forEach((pill, i) => aimPill(pill, i === target));
      for (let frame = 0; frame < hz * seconds; frame++) {
        for (const pill of pills) {
          advancePill(pill, 1 / hz);
          const style = accordion.pillStyle(pill);
          assert.doesNotMatch(style, /--rim|--morph|--edge-image|visibility|clip-path|polygon/);
          assert.ok(style.startsWith('width:' + pill.width.x.toFixed(2) + 'px;height:' + pill.height.x.toFixed(2) + 'px;'));
          assert.doesNotMatch(style, /NaN|undefined|Infinity/);
        }
      }
    }
  }
});

test('完整入驻流程支持前进、返回保留数据、防连点、完成动画重播及上滑进入首页', async () => {
  const user = { _id: 'u_real_1', accountId: '12345678', nickname: '校园新同学', avatarFileID: '' };
  const env = createRuntime();
  env.userServiceMock.stageLogin(user);
  const following = new Set();
  env.userServiceMock.requestOnboarding = async (_, action, data) => {
    if (action === 'getSquarePublicProfile') {
      return { profile: { accountId: data.accountId, nickname: '推荐账号 ' + data.accountId, officialVerified: true } };
    }
    if (action === 'getSquareFollowStates') {
      return { items: data.accountIds.map(accountId => ({ accountId, following: following.has(accountId) })) };
    }
    if (action === 'setSquareFollow') {
      if (data.following) following.add(data.accountId);
      else following.delete(data.accountId);
      return { state: { ...data } };
    }
    if (action === 'getProfile') return user;
    assert.equal(action, 'updateProfile');
    return { ...user, ...data.profile };
  };
  env.wxMock.cloud = { uploadFile: async ({ filePath }) => {
    assert.equal(filePath, '/tmp/picked-avatar.png');
    return { fileID: 'cloud://bucket/picked-avatar.png' };
  } };
  env.wxMock.canvasToTempFilePath = options => options.success({ tempFilePath: '/tmp/picked-avatar.png' });
  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  page.createSelectorQuery = () => {
    const canvas = {
      createImage: () => ({ width: 512, height: 512, set src(_) { this.onload(); } }),
      getContext: () => ({ drawImage() {} }),
    };
    const query = { select: () => query, fields: () => query, exec: done => done([{ node: canvas }]) };
    return query;
  };
  await page.onLoad();
  assert.equal(page.data.pageReady, false);
  assert.equal(page.data.step, -1);
  assert.equal(page.data.welcomeRevealActive, false, '开场引导首帧前不应立即闪现');
  page.onReady();
  assert.equal(page.data.pageReady, false, 'onReady 应通过 30ms 延迟触发 pageReady 防止丢帧');
  env.flushTimers();
  assert.equal(page.data.pageReady, true);
  assert.equal(page.data.welcomeRevealActive, true);
  assert.equal(page.data.navTop, 48);
  assert.equal(page.data.navButtonHeight, 32);
  assert.equal(page.data.navHeight, 88);
  assert.equal(page.data.navSideWidth, 123, '顶栏右侧留白应同时避让胶囊占位（94px）与右端 180° 半圆半径（23px）+ 6px 间距');
  const welcomePhase1 = page.data.welcomeRevealPhase;

  // 点击「现在开始」先播放小萃向上、文字向下的离场动画，离场完成后再进入第一步（个人资料）
  page.onPrimaryAction();
  assert.equal(page.data.step, -1, '离场动画播放期间不应立刻切页');
  assert.equal(page.data.welcomeExiting, true);
  page.onPrimaryAction(); // 离场期间重复点击不重复触发
  page.onBackTap(); // 离场期间返回键不中断离场
  assert.equal(page.data.step, -1);
  env.flushTimers();
  assert.equal(page.data.step, 0);
  assert.equal(page.data.welcomeExiting, false);

  // 返回开场引导应重播进场动效，再次点击「现在开始」同样先离场再进入第一步
  await page.onBackTap();
  assert.equal(page.data.step, -1);
  assert.equal(page.data.welcomeRevealActive, false);
  env.flushTimers();
  assert.equal(page.data.welcomeRevealActive, true);
  assert.notEqual(page.data.welcomeRevealPhase, welcomePhase1);
  page.onPrimaryAction();
  assert.equal(page.data.welcomeExiting, true);
  env.flushTimers();
  assert.equal(page.data.step, 0);
  assert.equal(page.data.welcomeExiting, false);

  assert.equal(page.data.ready, true);
  assert.equal(page.data.step, 0);
  assert.equal(page.data.selectedInterestCount, 0);
  assert.equal(page.data.followedCount, 0);

  // 两个空字段都在原地显示各自的提醒。
  page.onPrimaryAction();
  assert.equal(page.data.step, 0);
  assert.ok(page.data.nicknameError.length > 0);
  assert.equal(page.data.genderError, '请选择性别');

  // 选择头像、填写昵称与性别
  await page.chooseAvatar();
  assert.equal(page.data.avatar, '/tmp/picked-avatar.png');
  page.onNicknameInput({ detail: { value: '星河同学' } });
  page.clearNickname();
  assert.equal(page.data.nickname, '');
  assert.equal(page.data.nicknameLength, 0);
  assert.equal(page.data.nicknameError, '');
  assert.equal(env.userServiceMock.getCachedUser(), null);
  page.onNicknameInput({ detail: { value: '星河同学' } });
  page.onPrimaryAction();
  assert.equal(page.data.step, 0);
  assert.equal(page.data.nicknameError, '');
  assert.equal(page.data.genderError, '请选择性别');

  page.selectGender({ detail: { value: 'female' } });
  page.selectGender({ detail: { value: 'female' } });
  assert.equal(page.data.nickname, '星河同学');
  assert.equal(page.data.nicknameLength, 4);
  assert.equal(page.data.gender, 'female');
  assert.equal(page.data.genderError, '');

  // 前进到第二步，并验证防连点保护与入场状态延迟触发
  const profilePhase1 = page.data.profileRevealPhase;
  page.onPrimaryAction();
  assert.equal(page.data.step, 1);
  assert.equal(page.data.profileRevealActive, true, '个人资料内容随旧面板柔和退场');
  assert.equal(page.data.profileLeaving, true, '昵称液态玻璃在离场期间保持原样');
  assert.equal(page.data.interestRevealActive, false, '切到第二步首帧前不应立即闪现');
  page.onPrimaryAction(); // 过渡锁期内再次点击不应跳过第二步
  assert.equal(page.data.step, 1);
  env.flushTimers();
  assert.equal(page.data.profileLeaving, false);
  assert.equal(page.data.interestRevealActive, true);

  // 少于 3 个兴趣时点击继续应在副标题旁显示红字提醒并阻止前进，选满 3 个自动消除提醒
  page.onPrimaryAction();
  assert.equal(page.data.step, 1);
  assert.equal(page.data.interestError, '请至少选择 3 个');
  const firstPhase = page.data.interestErrorPhase;

  page.toggleInterest({ detail: { id: 'photography' } });
  page.toggleInterest({ detail: { id: 'music' } });
  assert.equal(page.data.selectedInterestCount, 2);
  page.onPrimaryAction();
  assert.equal(page.data.step, 1);
  assert.equal(page.data.interestError, '请至少选择 3 个');
  assert.notEqual(page.data.interestErrorPhase, firstPhase);

  // 连续点击多个兴趣标签（支持多选和取消），选满 3 个时自动清除红字提醒
  for (const id of ['tech_digital', 'music', 'gaming', 'artificial_intelligence']) {
    page.toggleInterest({ detail: { id } });
  }
  assert.deepEqual([...page.data.selectedInterests], ['photography', 'tech_digital', 'gaming', 'artificial_intelligence']);
  assert.equal(page.data.selectedInterestCount, 4);
  assert.equal(page.data.interestError, '');

  const extraInterests = ALL_INTERESTS.filter(item => !page.data.selectedInterests.includes(item.id)).slice(0, 5);
  for (const { id } of extraInterests) page.toggleInterest({ detail: { id } });
  assert.equal(page.data.selectedInterestCount, 8);
  assert.equal(page.data.interestError, '最多选择 8 个');
  for (const { id } of extraInterests.slice(0, 4)) page.toggleInterest({ detail: { id } });
  assert.equal(page.data.selectedInterestCount, 4);
  assert.equal(page.data.interestError, '');

  // 第三步整列从继续按钮上方滚出，位移以实际列表和按钮位置为准。
  const followRects = {
    '.ob-user-list': { top: 250, height: 425 },
    '.ob-follow-footer .ob-primary-btn': { top: 765 },
  };
  env.wxMock.createSelectorQuery = () => {
    const results = [];
    const select = selector => ({ boundingClientRect: () => results.push(followRects[selector]) });
    const query = { select, selectAll: select, in: () => query, exec: callback => callback(results) };
    return query;
  };
  await page.onPrimaryAction();
  assert.equal(page.data.step, 2);
  assert.equal(page.data.interestRevealActive, true, '兴趣卡片随旧面板退场');
  assert.equal(page.data.interestLeaving, true, '展开的兴趣卡片在滑出期间保持原样');
  assert.equal(page.data.followRevealActive, false, '切到第三步首帧前不应闪现卡片');
  env.flushTimers();
  assert.equal(page.data.interestLeaving, false);
  assert.equal(page.data.followRevealActive, true);
  assert.equal(page.data.followTrackTravel, 507);
  assert.deepEqual(
    [...page.data.recommendations.map(u => u.accountId)],
    ['10000001', '19090448', '58732480', '45214114'],
  );
  assert.ok(page.data.recommendations.every(u => u.officialVerified === true));
  assert.ok(page.data.recommendations.some(u => u.matchTag.includes('共同兴趣')));

  const firstId = page.data.recommendations[0].accountId;
  const secondId = page.data.recommendations[1].accountId;
  page.onPrimaryAction();
  assert.equal(page.data.step, 2);
  assert.equal(page.data.followError, true);
  const firstFollowErrorPhase = page.data.followErrorPhase;
  await page.toggleFollow({ currentTarget: { dataset: { id: firstId } } });
  page.onPrimaryAction();
  assert.equal(page.data.step, 2);
  assert.equal(page.data.followError, true);
  assert.notEqual(page.data.followErrorPhase, firstFollowErrorPhase);
  await page.toggleFollow({ currentTarget: { dataset: { id: secondId } } });
  assert.equal(page.data.followedCount, 2);
  assert.equal(page.data.followError, false);
  assert.equal(following.size, 0);
  const unfollowing = page.toggleFollow({ currentTarget: { dataset: { id: secondId } } });
  page.onPrimaryAction();
  assert.equal(page.data.step, 2);
  await unfollowing;
  assert.equal(page.data.followedCount, 1);
  page.onPrimaryAction();
  assert.equal(page.data.step, 2);
  assert.equal(page.data.followError, true);

  // 返回第一步，再通过各页主操作前进，验证选择保留和完成页数量。
  await page.onBackTap();
  env.flushTimers();
  assert.equal(page.data.step, 1);
  await page.onBackTap();
  assert.equal(page.data.step, 0);
  assert.equal(page.data.interestLeaving, true, '返回个人资料时兴趣卡片同样在离场期间保持原样');
  assert.equal(page.data.profileRevealActive, false, '返回个人资料首帧前不应立即闪现');
  env.flushTimers();
  assert.equal(page.data.interestLeaving, false);
  assert.equal(page.data.profileRevealActive, true);
  assert.notEqual(page.data.profileRevealPhase, profilePhase1, '再次进入个人资料时切换相序重播柔滑入场');
  assert.equal(page.data.step, 0);
  assert.equal(page.data.nickname, '星河同学');
  assert.equal(page.data.gender, 'female');
  assert.equal(page.data.avatar, '/tmp/picked-avatar.png');

  await page.onPrimaryAction();
  env.flushTimers();
  await page.onPrimaryAction();
  env.flushTimers();
  assert.equal(page.data.step, 2);
  assert.equal(page.data.followedCount, 1);
  assert.equal(page.data.followError, false);
  await page.toggleFollow({ currentTarget: { dataset: { id: secondId } } });
  let finishSweepMeasurement;
  env.wxMock.createOffscreenCanvas = () => { throw new Error('Test runtime has no canvas'); };
  page.createSelectorQuery = () => {
    const selector = { boundingClientRect() {}, fields() {} };
    let morph = false;
    return {
      select: () => selector,
      selectAll() {
        morph = true;
        return selector;
      },
      exec(callback) {
        if (morph) callback([]);
        else finishSweepMeasurement = callback;
      },
    };
  };
  await page.onPrimaryAction();
  assert.equal(page.data.step, 3);
  assert.equal(page.data.followRevealActive, true, '推荐关注卡片随旧面板退场');
  env.flushTimers();
  assert.equal(page.data.celebrationActive, true);
  assert.equal(page.data.displayNickname, '星河同学');
  assert.equal(page.data.selectedInterestCount, 4);
  assert.equal(page.data.followedCount, 2);

  // 完成页隐藏返回键，重复进入动画由页面生命周期用例覆盖。
  await page.onBackTap();
  assert.equal(page.data.step, 3, '完成页隐藏返回键后不得触发返回');

  // 波纹结束后停在完成页，直到用户有效上滑。
  const point = (clientX, clientY) => ({ identifier: 1, clientX, clientY });
  const startSwipe = () => page.onCompleteTouchStart({ touches: [point(180, 700)] });
  const endSwipe = (x, y) => page.onCompleteTouchEnd({ touches: [], changedTouches: [point(x, y)] });
  assert.equal(page.data.completeSweepMounted, true);
  assert.equal(page.data.completeSwipeReady, false);
  startSwipe();
  finishSweepMeasurement([]);
  assert.equal(page.data.completeSwipeReady, true);
  assert.equal(page.data.completeSweepMounted, false);
  endSwipe(180, 610); // 动画期间开始的手势无效。
  startSwipe();
  endSwipe(180, 675);
  startSwipe();
  endSwipe(295, 620);
  startSwipe();
  page.onCompleteTouchCancel();
  endSwipe(180, 610);
  assert.equal(page.data.submitting, false);
  assert.equal(page.data.finishing, false);
  assert.equal(env.userServiceMock.getCachedUser().nickname, '星河同学');
  assert.equal(env.calls.some(c => c[0] === 'openTab' || c[0] === 'navigateBack'), false);

  startSwipe();
  await endSwipe(180, 610);
  assert.equal(page.data.finishing, true);
  env.flushTimers();
  assert.deepEqual(env.calls.filter(c => c[0] === 'openTab'), [['openTab', '/pages/home/index']]);
  assert.deepEqual([...following], [firstId, secondId]);
  assert.ok(env.userServiceMock.getCachedUser().interests.includes('artificial_intelligence'));
});

test('首次登录引导读取真实推荐和已有关注，到达末页后确认登录', async () => {
  const user = { _id: 'u_returning', accountId: '12345678', nickname: '老同学' };
  const preferencesKey = 'cui.onboarding.preferences.v1.' + user._id;
  const interests = ['gaming', 'photography', 'music'];
  const following = new Set(['10000001']);
  const profileRequests = [], profileWrites = [], followWrites = [], avatarUploads = [];
  const env = createRuntime({ envVersion: 'release', storageInit: { [preferencesKey]: { gender: 'male', interests } } });
  env.userServiceMock.stageLogin(user);
  let confirmCalls = 0;
  env.userServiceMock.confirmOnboardingSession = async () => {
    if (++confirmCalls === 1) throw new Error('确认请求暂时失败');
  };
  let releaseRecommendations, releaseFollow;
  const recommendationsReady = new Promise(resolve => { releaseRecommendations = resolve; });
  env.userServiceMock.requestOnboarding = async (_, action, data) => {
    if (action === 'getSquarePublicProfile') {
      profileRequests.push(data.accountId);
      await recommendationsReady;
      return { profile: { accountId: data.accountId, nickname: '真实推荐 ' + data.accountId } };
    }
    if (action === 'getSquareFollowStates') return { items: data.accountIds.map(accountId => ({ accountId, following: following.has(accountId) })) };
    if (action === 'setSquareFollow') {
      followWrites.push([data.accountId, data.following]);
      await new Promise(resolve => { releaseFollow = resolve; });
      return { state: { ...data } };
    }
    if (action === 'getProfile') return user;
    assert.equal(action, 'updateProfile');
    profileWrites.push({ ...data.profile });
    return { ...user, ...data.profile };
  };

  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  const avatarCanvas = {
    createImage: () => ({ width: 1000, height: 800, set src(_) { this.onload(); } }),
    getContext: () => ({ drawImage() {} }),
  };
  page.createSelectorQuery = () => {
    const query = { select: () => query, fields: () => query, exec: done => done([{ node: avatarCanvas }]) };
    return query;
  };
  env.wxMock.canvasToTempFilePath = options => {
    assert.equal(options.fileType, 'png');
    assert.equal(options.destWidth, 768);
    options.success({ tempFilePath: '/tmp/exported-avatar.png' });
  };
  const avatarFileID = 'cloud://test.bucket/avatars/u_returning/ready.png';
  env.wxMock.cloud = { uploadFile: async options => {
    avatarUploads.push({ ...options });
    return { fileID: avatarFileID };
  } };
  await page.onLoad({ mode: 'production', step: '3' });
  page.onReady();
  env.flushTimers();
  assert.equal(page.data.step, -1);
  assert.equal(page.data.nickname, '老同学');
  assert.deepEqual([...page.data.selectedInterests], interests);
  assert.equal(profileRequests.length, 4);
  assert.equal(env.userServiceMock.getCachedUser(), null);
  page.onPrimaryAction();
  env.flushTimers();
  assert.equal(page.data.step, 0);
  await page.chooseAvatar();
  assert.equal(page.data.avatar, '/tmp/exported-avatar.png');
  assert.equal(avatarUploads.length, 0);
  delete page.createSelectorQuery;
  page.onNicknameInput({ detail: { value: '新的昵称' } });
  page.selectGender({ detail: { value: 'female' } });
  await page.onPrimaryAction();
  env.flushTimers();
  assert.equal(page.data.step, 1);
  const advance = page.onPrimaryAction();
  assert.equal(page.data.step, 1);
  releaseRecommendations();
  await advance;
  env.flushTimers();
  assert.equal(page.data.step, 2);
  assert.equal(page.data.recommendations[0].nickname, '真实推荐 10000001');
  assert.deepEqual(Array.from(page.data.recommendations, item => item.matchTag), [
    'Cui 官方账号', 'Cui 安全官方账号', 'Cui 社区官方管理员', '共同兴趣 · 摄影 · 音乐 · 游戏',
  ]);
  assert.equal(page.data.followedCount, 1);
  page.onPrimaryAction();
  assert.equal(page.data.followError, true);
  page.toggleFollow({ currentTarget: { dataset: { id: '19090448' } } });
  assert.deepEqual(followWrites, []);
  assert.equal(page.data.followedCount, 2);
  assert.equal(page.data.followError, false);

  // 返回修改兴趣时，只重新计算标签，保留已经预取的资料和当前关注状态。
  await page.onBackTap();
  env.flushTimers();
  page.toggleInterest({ detail: { id: 'music' } });
  page.toggleInterest({ detail: { id: 'campus_news' } });
  await page.onPrimaryAction();
  env.flushTimers();
  assert.equal(page.data.step, 2);
  assert.equal(page.data.recommendations[0].matchTag, '共同兴趣 · 校园资讯');
  assert.equal(page.data.recommendations[3].matchTag, '共同兴趣 · 摄影 · 游戏');
  assert.equal(page.data.followedCount, 2);
  assert.equal(profileRequests.length, 4);

  const complete = page.onPrimaryAction();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.data.step, 2);
  assert.equal(env.userServiceMock.getCachedUser(), null);
  assert.deepEqual(followWrites, [['19090448', true]]);
  releaseFollow();
  await complete;
  env.flushTimers();
  assert.equal(page.data.step, 3);
  assert.equal(await page.confirmCompletedLogin(), false);
  assert.equal(env.userServiceMock.getCachedUser(), null);
  page.setData({ completeSwipeReady: true });
  await page.finishOnboarding();
  env.flushTimers();
  assert.equal(confirmCalls, 2);
  assert.equal(env.userServiceMock.getCachedUser().nickname, '新的昵称');
  assert.equal(avatarUploads[0].filePath, '/tmp/exported-avatar.png');
  assert.match(avatarUploads[0].cloudPath, /^avatars\/u_returning\/.+\.png$/);
  assert.deepEqual(structuredClone(profileWrites), [{ nickname: '新的昵称', avatarFileID, interests: ['gaming', 'photography', 'campus_news'] }]);
  assert.deepEqual(env.storage.get(preferencesKey), { gender: 'female' });
  assert.equal(env.storage.has('cui.onboarding.test.v1'), false);
  assert.deepEqual(env.calls.at(-1), ['openTab', '/pages/home/index']);

});

test('正式引导屏蔽会话变更后返回的推荐与头像上传结果', async () => {
  const user = { _id: 'u_old', accountId: '12345678', nickname: '旧账号' };
  const env = createRuntime();
  env.userServiceMock.stageLogin(user);
  const { createOnboardingAdapter } = env.loadModule(path.resolve('miniprogram/pages/onboarding/onboarding-service.js'));
  const adapter = createOnboardingAdapter({ mode: 'production' });
  let sessionVersion = 1;
  env.userServiceMock.getSessionVersion = () => sessionVersion;
  await adapter.loadInitialState();

  let finishProfiles, finishUpload;
  const profiles = new Promise(resolve => { finishProfiles = resolve; });
  env.userServiceMock.requestOnboarding = async (attempt, action, data) => {
    if (action === 'getProfile') return user;
    await profiles;
    if (!env.userServiceMock.isOnboardingLogin(attempt)) throw Object.assign(new Error('登录状态已变更'), { code: 'SESSION_CHANGED' });
    return { profile: { accountId: data.accountId } };
  };
  env.wxMock.cloud = { uploadFile: () => new Promise(resolve => { finishUpload = resolve; }) };
  const recommendation = adapter.loadRecommendations([], []);
  const completion = adapter.completeOnboarding({
    profile: { nickname: user.nickname, gender: 'male', avatarPath: '/tmp/avatar.png' },
    interests: ['gaming', 'photography', 'music'], followedIds: ['10000001', '19090448'],
  });
  await new Promise(resolve => setImmediate(resolve));
  sessionVersion += 1;
  finishProfiles();
  finishUpload({ fileID: 'cloud://old-session-avatar.png' });
  await Promise.all([
    assert.rejects(recommendation, { code: 'SESSION_CHANGED' }),
    assert.rejects(completion, { code: 'SESSION_CHANGED' }),
  ]);
  assert.equal(env.storage.size, 0);
});

test('关注和取关先更新按钮，继续只提交最终变化，失败保留选择且重试不重复成功的写入', async () => {
  const env = createRuntime();
  const user = { _id: 'returning-user', accountId: '12345678', nickname: '同学', interests: ['gaming', 'photography', 'music'] };
  env.userServiceMock.stageLogin(user);
  const following = new Set(['10000001', '19090448']);
  const writes = [];
  let fail = true;
  env.userServiceMock.requestOnboarding = async (_, action, data) => {
    if (action === 'getSquarePublicProfile') return { profile: { accountId: data.accountId } };
    if (action === 'getSquareFollowStates') return { items: data.accountIds.map(accountId => ({ accountId, following: following.has(accountId) })) };
    if (action === 'getProfile') return user;
    assert.equal(action, 'setSquareFollow');
    writes.push([data.accountId, data.following]);
    if (data.following) following.add(data.accountId);
    else following.delete(data.accountId);
    if (data.accountId === '58732480' && fail) throw new Error('网络异常');
    return { state: data };
  };
  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  await page.onLoad({ mode: 'production' });
  await page.prefetchRecommendations();
  page.setData({ step: 2, gender: 'secret', selectedInterests: ['gaming', 'photography', 'music'] });
  const toggle = id => page.toggleFollow({ currentTarget: { dataset: { id } } });
  toggle('10000001');
  assert.equal(page.data.recommendations[0].followed, false);
  assert.ok(page.data.followMotionTokens['10000001'] < 0);
  toggle('58732480');
  assert.ok(page.data.followMotionTokens['58732480'] > 0);
  toggle('45214114');
  toggle('45214114');
  assert.deepEqual(writes, []);

  await page.onPrimaryAction();
  assert.deepEqual(writes, [['10000001', false], ['58732480', true]]);
  assert.equal(page.data.step, 2);
  assert.deepEqual([...page.data.followedIds], ['19090448', '58732480']);
  assert.deepEqual(env.calls.at(-1), ['toast', '网络异常']);
  assert.equal(env.userServiceMock.getCachedUser(), null);

  toggle('58732480');
  toggle('45214114');
  fail = false;
  await page.onPrimaryAction();
  assert.deepEqual(writes, [['10000001', false], ['58732480', true], ['58732480', false], ['45214114', true]]);
  assert.deepEqual([...following], ['19090448', '45214114']);
  assert.equal(page.data.step, 3);
});

test('引导玻璃的首尾、连接弧与中断帧连续，展开遵循连续圆角流线轮廓，窄屏避开微信胶囊', () => {
  const { layout, paint, menuPaint, build, DURATION, MENU_RADIUS } = require('../miniprogram/utils/nav-menu-motion');
  const { regularGlass } = require('../miniprogram/utils/regular-glass/material');
  const { distance } = require('../miniprogram/utils/regular-glass/field');
  const css = fs.readFileSync('miniprogram/styles/nav-menu-motion.wxss', 'utf8');
  const points = (style, index, key = 'p') => style.split('--' + key + index + ':')[1].split(';')[0].split(/[ ,]/).map(parseFloat);
  const markup = fs.readFileSync('miniprogram/pages/onboarding/index.wxml', 'utf8');
  assert.ok(markup.includes('class="ob-flow ob-face"'));
  assert.ok(markup.includes('{{settingsMenuPaint}}'));
  for (const cls of ['ob-body-face', 'ob-body-bleed', 'ob-body-edge', 'ob-body-optics']) {
    assert.ok(markup.includes('class="' + cls + '"'), cls);
  }
  assert.match(css, /backdrop-filter: var\(--transfer\)/);
  assert.match(css, /clip-path: var\(--menu-contour, none\)/);
  assert.match(css, /background-image: var\(--edge-image, none\)/);
  assert.match(css, /background-image: var\(--menu-edge-image, none\)/);
  const { menuMaterial } = require('../miniprogram/utils/post-menu-motion');
  for (const name of ['ob-unfold', 'ob-merge']) {
    const keys = css.split('@keyframes ' + name + ' {')[1].split('\n}')[0];
    assert.equal(keys.match(/clip-path:/g).length, 16);
    assert.doesNotMatch(keys, /opacity|filter|transform/);
    assert.ok(css.includes(name + ' ' + DURATION + 'ms linear both'));
  }
  for (const windowWidth of [320, 375, 390, 430]) {
    const box = layout({ getWindowInfo: () => ({ windowWidth, windowHeight: 760, statusBarHeight: 44 }),
      getMenuButtonBoundingClientRect: () => ({ left: windowWidth - 98 }) }, { navTop: 48, navButtonHeight: 32 });
    assert.ok(box.left + box.width <= windowWidth - 106);
    assert.equal(box.width, 180);
    const motion = build(box);
    const close = motion.close(DURATION);
    const api = { getWindowInfo: () => ({ pixelRatio: 3 }), arrayBufferToBase64: buf => Buffer.from(buf).toString('base64') };
    const d = 70 * windowWidth / 750;
    assert.equal(paint(api, box), menuMaterial(api, { width: d, height: d, radius: Infinity }));
    const expanded = menuPaint(api, box);
    assert.equal(expanded, menuMaterial(api, { width: box.width, height: box.height, radius: MENU_RADIUS }).replace(/(^|;)--/g, '$1--menu-'));
    assert.ok(expanded.includes('--menu-contour:polygon(') && expanded.includes('--menu-edge-ready:1;'));
    assert.doesNotMatch(expanded, /(^|;)--(?!menu-)/);
    assert.deepEqual(points(motion.idle, 0, 'b'), [0, 0, 0, 0]);
    assert.deepEqual(points(motion.idle, 0), points(motion.open, 0));
    assert.deepEqual(points(motion.open, 15), points(close, 0));
    assert.deepEqual(points(close, 15), points(motion.idle, 0));
    const [top, right, bottom, left] = points(close, 0, 'b');
    assert.ok(Math.abs(box.diameter - left - right - box.width) < .02);
    assert.ok(Math.abs(box.diameter - top - bottom - box.height) < .02);
    const gMenu = regularGlass(box.width, box.height, 3, 8, MENU_RADIUS);
    const settled = points(motion.open, 15);
    const cx = 32 + box.width / 2, cy = 32 + box.height / 2;
    let maxCircDiff = 0;
    for (let j = 0; j < settled.length; j += 2) {
      const lx = Math.abs(settled[j] - cx), ly = Math.abs(settled[j + 1] - cy);
      assert.ok(Math.abs(distance(gMenu, lx, ly)) < .02);
      const dx = lx - box.width / 2 + MENU_RADIUS, dy = ly - box.height / 2 + MENU_RADIUS;
      const dCirc = Math.abs(Math.hypot(Math.max(0, dx), Math.max(0, dy)) + Math.min(0, Math.max(dx, dy)) - MENU_RADIUS);
      maxCircDiff = Math.max(maxCircDiff, dCirc);
    }
    assert.ok(maxCircDiff > .4, '展开轮廓应与普通圆形大圆角存在连续曲率流线差异');
    assert.equal(points(motion.idle, 0, 'm')[0], 0);
    assert.equal(points(motion.open, 15, 'm')[0], 1);
    assert.equal(points(close, 0, 'm')[0], 1);
    assert.equal(points(close, 15, 'm')[0], 0);
    for (const style of [motion.open, close]) {
      for (let i = 0; i <= 15; i++) {
        const coords = points(style, i);
        assert.equal(coords.length, 144);
        assert.ok(coords.every(Number.isFinite));
        const [t, r, b, l] = points(style, i, 'b');
        assert.ok(t + b < d && l + r < d);
        assert.ok(points(style, i, 'o')[0] + points(style, i, 'm')[0] <= 1 + 1e-6);
      }
    }
    // A plain rounded rectangle is convex. Both joins must turn inward.
    for (const coords of [points(motion.open, 4), points(close, 5)]) {
      const v = coords.concat(coords.slice(0,4));
      const turns = [];
      for (let j=0; j<coords.length; j+=2) {
        turns.push((v[j+2]-v[j])*(v[j+5]-v[j+3]) - (v[j+3]-v[j+1])*(v[j+4]-v[j+2]));
      }
      assert.ok(Math.min(...turns)<-1 && Math.max(...turns)>1);
    }
    const partial = motion.close(150);
    const a = points(motion.open, 4), b = points(motion.open, 5);
    assert.ok(points(partial, 0).every((v, i) => Math.abs(v - (a[i] + b[i]) / 2) < .11));
    assert.deepEqual(points(partial, 15), points(motion.idle, 0));
    assert.equal(points(partial, 0, 'm')[0], 0);
  }
});

test('引导航钮与两项菜单共用连续玻璃，支持中途收回，清除仅影响当前步骤', async () => {
  const env = createRuntime({ previousPage: { route: 'pages/login/index' } });
  const pending = env.userServiceMock.stageLogin({ _id: 'menu', accountId: '12345678', avatarFileID: 'old-avatar' });
  env.userServiceMock.requestOnboarding = async (_, action, data) => {
    if (action === 'getSquarePublicProfile') return { profile: { accountId: data.accountId } };
    assert.equal(action, 'getSquareFollowStates');
    return { items: data.accountIds.map((accountId, i) => ({ accountId, following: i === 0 })) };
  };
  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  await page.onLoad();
  await page.prefetchRecommendations();
  page.onShow();
  const [existing, added] = page.data.recommendations;
  const toggle = id => page.toggleFollow({ currentTarget: { dataset: { id } } });
  page.setData({ step: 2, nickname: '同学', gender: 'female', avatar: 'new-avatar', nicknameLength: 2,
    selectedInterests: ['music'], selectedInterestCount: 1, selectedInterestMap: { music: true } });
  toggle(existing.accountId);
  toggle(added.accountId);
  page.openPageMenu();
  const box = page.data.settingsBox;
  assert.equal(box.width, 180);
  assert.equal(box.height, 120);
  assert.ok(Math.abs(box.left + box.originX - (139 * 390 / 750 + 16)) < .001);
  assert.equal(box.top + box.originY, 64);
  assert.ok(box.left + box.width <= 288);
  assert.doesNotMatch(box.material, /--transfer|--bleed|--edge/);
  const origin = page.data.settingsMotion.match(/--p0:([^;]+)/)[1];
  page.pageMenuAnimation({ type: 'animationstart', target: { id: 'ob-menu-motion' }, detail: { animationName: 'ob-unfold' } });
  page.clearCurrentStep();
  assert.ok(page.data.settingsClosing && page.data.settingsInterrupted);
  assert.ok(page.data.settingsMotion.includes('--p15:' + origin + ';'));
  assert.equal(page.data.settingsBox.material, box.material);
  assert.deepEqual([...page.data.followedIds], [existing.accountId]);
  assert.equal(page.data.followedCount, 1);
  assert.equal(page.data.recommendations[0].followed, true);
  assert.equal(page.data.recommendations[1].followed, false);
  page.menuReturnToLogin();
  assert.equal(env.userServiceMock.getOnboardingLogin(), pending);
  page.pageMenuAnimation({ type: 'animationend', target: { id: 'ob-menu-motion' }, detail: { animationName: 'ob-merge' } });
  assert.equal(page.data.settings, false);
  assert.ok(page.data.settingsMotion.includes('--p0:' + origin + ';'));
  page.setData({ step: 1, interestError: '错误' });
  page.openPageMenu();
  page.clearCurrentStep();
  env.flushTimers();
  assert.equal(page.data.selectedInterests.length, 0);
  assert.equal(page.data.selectedInterestCount, 0);
  assert.equal(page.data.selectedInterestMap.music, undefined);
  assert.equal(page.data.interestError, '');
  assert.equal(page.data.nickname, '同学');
  assert.equal(page.data.gender, 'female');
  page._avatarPath = 'new-avatar';
  page.setData({ step: 0, keyboardHeight: 200, nicknameFocused: true, genderError: '错误' });
  page.openPageMenu();
  page.onResize({ size: { windowWidth: 390, windowHeight: 844 } });
  page.clearCurrentStep();
  assert.equal(page.data.nickname, '');
  assert.equal(page.data.nicknameLength, 0);
  assert.equal(page.data.gender, '');
  assert.equal(page.data.genderError, '');
  assert.equal(page.data.avatar, 'old-avatar');
  assert.equal(page._avatarPath, '');
  assert.equal(page.data.followedCount, 1);
  assert.deepEqual(env.calls, [['hideKeyboard']]);
  env.flushTimers();
  page.openPageMenu();
  page.menuReturnToLogin();
  page.menuReturnToLogin();
  assert.deepEqual(env.calls, [['hideKeyboard'], ['navigateBack']]);
  assert.equal(env.userServiceMock.getOnboardingLogin(), null);
  assert.equal(env.userServiceMock.getCachedUser(), null);
});

test('准备好了吗欢迎页不提供更多操作，迟到点击也不会打开菜单', async () => {
  const env = createRuntime({ previousPage: { route: 'pages/login/index' } });
  env.userServiceMock.stageLogin({ _id: 'welcome', accountId: '12345678' });
  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  await page.onLoad({ mode: 'production' });
  assert.equal(page.data.step, -1);
  assert.equal(page.data.ready, true);
  page.openPageMenu();
  assert.equal(page.data.settings, false);
});

test('引导菜单保护固定资料、离页收回，预览也能直接跳到微信登录页', async () => {
  const env = createRuntime({ previousPage: { route: 'pages/onboarding/lab' } });
  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  await page.onLoad({ mode: 'test', step: '0' });
  page.setData({ profileFixed: true, nickname: '固定', gender: 'male' });
  page.openPageMenu();
  page.clearCurrentStep();
  page.onHide();
  env.flushTimers();
  assert.equal(page.data.settings, false);
  assert.equal(page.data.nickname, '固定');
  assert.equal(page.data.gender, '');
  page.onShow();
  page.openPageMenu();
  page.menuReturnToLogin();
  assert.deepEqual(env.calls.at(-1), ['redirectTo', '/pages/login/index']);
});

test('正式引导逐页返回并保留选择，欢迎页返回才退出登录', async () => {
  const env = createRuntime({ previousPage: { route: 'pages/login/index' } });
  const user = { _id: 'returning-user', accountId: '12345678', nickname: '原昵称' };
  const pending = env.userServiceMock.stageLogin(user);
  const followWrites = [];
  env.userServiceMock.requestOnboarding = async (_, action, data) => {
    if (action === 'getSquarePublicProfile') return { profile: { accountId: data.accountId } };
    if (action === 'getSquareFollowStates') return { items: data.accountIds.map(accountId => ({ accountId, following: accountId === '19090448' })) };
    assert.equal(action, 'setSquareFollow');
    followWrites.push(data);
    return { state: data };
  };
  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  await page.onLoad({ mode: 'production' });
  await page.prefetchRecommendations();
  const interests = ['gaming', 'photography', 'music'];
  page.setData({ step: 2, nickname: '填写的昵称', gender: 'female', selectedInterests: interests });
  page.toggleFollow({ currentTarget: { dataset: { id: '10000001' } } });

  for (const step of [1, 0, -1]) {
    await page.onBackTap();
    env.flushTimers();
    assert.equal(page.data.step, step);
    assert.equal(page.data.nickname, '填写的昵称');
    assert.equal(page.data.gender, 'female');
    assert.deepEqual([...page.data.selectedInterests], interests);
    assert.equal(page.data.followedCount, 2);
    assert.equal(env.userServiceMock.getOnboardingLogin(), pending);
    assert.equal(env.userServiceMock.getCachedUser(), null);
    assert.deepEqual(env.calls, []);
  }

  page.onBackTap();
  assert.equal(env.userServiceMock.getOnboardingLogin(), null);
  assert.equal(env.userServiceMock.getCachedUser(), null);
  assert.deepEqual(env.calls, [['navigateBack']]);
  page.onUnload();
  assert.deepEqual(followWrites, []);

  env.userServiceMock.stageLogin(user);
  const reopened = env.loadPage('miniprogram/pages/onboarding/index.js');
  await reopened.onLoad({ mode: 'production' });
  await reopened.prefetchRecommendations();
  assert.deepEqual([...reopened.data.followedIds], ['19090448']);
});

test('末页尚未显示，返回兴趣后忽略迟到的正式会话', async () => {
  const env = createRuntime({ previousPage: { route: 'pages/login/index' } });
  const user = { _id: 'returning-user', accountId: '12345678', nickname: '同学', interests: ['gaming', 'photography', 'music'] };
  const pending = env.userServiceMock.stageLogin(user);
  let resolveSession;
  env.userServiceMock.prepareOnboardingSession = () => new Promise(resolve => { resolveSession = resolve; });
  env.userServiceMock.requestOnboarding = async (_, action, data) => {
    if (action === 'getSquarePublicProfile') return { profile: { accountId: data.accountId } };
    if (action === 'getSquareFollowStates') return { items: data.accountIds.map(accountId => ({ accountId, following: true })) };
    assert.equal(action, 'getProfile');
    return user;
  };
  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  await page.onLoad({ mode: 'production' });
  await page.prefetchRecommendations();
  page.setData({ step: 2, gender: 'male', selectedInterests: ['gaming', 'photography', 'music'], selectedInterestCount: 3 });
  const complete = page.onPrimaryAction();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.data.step, 2);
  await page.onBackTap();
  env.flushTimers();
  assert.equal(page.data.step, 1);
  assert.equal(page.data.submitting, false);
  await page.onPrimaryAction();
  env.flushTimers();
  assert.equal(page.data.step, 2);
  resolveSession({ token: 'late-session' });
  await complete;
  assert.equal(page.data.step, 2);
  assert.equal(env.userServiceMock.getOnboardingLogin(), pending);
  assert.equal(env.userServiceMock.getCachedUser(), null);
  assert.deepEqual(env.calls, []);
});

test('直接打开旧测试预览路径不会建立会话或写入入驻资料', async () => {
  const env = createRuntime();
  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  await page.onLoad({ mode: 'test', step: '3' });
  assert.equal(page.data.ready, false);
  assert.equal(page.data.step, -1);
  assert.equal(env.userServiceMock.getCachedUser(), null);
  assert.equal(env.storage.size, 0);
  assert.ok(env.calls.some(call => call[0] === 'toast' && call[1].includes('登录')));
});

test('兴趣编辑预填当前账号旧标签，验证 3 到 8 项，云端保存成功后返回', async () => {
  const user = { _id: 'profile-owner', accountId: '12345678' };
  const ids = ALL_INTERESTS.slice(0, 9).map(item => item.id);
  const env = createRuntime({ cachedUser: user, storageInit: {
    ['cui.onboarding.preferences.v1.' + user._id]: { interests: ids.slice(0, 3) },
  } });
  const jobs = [];
  env.publishQueue.enqueueProfileSave = job => { jobs.push(job); return 'profile-save'; };
  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  await page.onLoad({ mode: 'profile-interests' });
  page.onReady();
  env.flushTimers();
  assert.equal(page.data.step, 1);
  assert.equal(page.data.transitionsReady, false);
  assert.equal(page.data.interestRevealActive, true);
  assert.deepEqual([...page.data.selectedInterests], ids.slice(0, 3));

  const pick = id => page.toggleInterest({ detail: { id } });
  pick(ids[0]);
  page.onPrimaryAction();
  assert.equal(page.data.interestError, '请至少选择 3 个');
  assert.equal(jobs.length, 0);
  pick(ids[0]);
  for (const id of ids.slice(3)) pick(id);
  assert.equal(page.data.selectedInterestCount, 8);
  assert.equal(page.data.interestError, '最多选择 8 个');
  page.onPrimaryAction();
  page.onPrimaryAction();
  assert.equal(jobs.length, 1);
  assert.deepEqual([...jobs[0].profile.interests], [...page.data.selectedInterests]);
  jobs[0].onSaveError(new Error('网络异常'));
  assert.equal(page.data.submitting, false);
  assert.equal(page.data.selectedInterestCount, 8);
  assert.equal(env.calls.some(call => call[0] === 'navigateBack'), false);
  page.onPrimaryAction();
  jobs[1].onSaved();
  assert.deepEqual(env.calls.at(-1), ['navigateBack']);
});

test('入驻页 UI 结构、零重排标签、浅色外观与全部图标资源完整', () => {
  const wxml = fs.readFileSync('miniprogram/pages/onboarding/index.wxml', 'utf8');
  const wxss = fs.readFileSync('miniprogram/pages/onboarding/index.wxss', 'utf8');
  const interestsWxml = fs.readFileSync('miniprogram/pages/onboarding/components/interest-accordion/index.wxml', 'utf8');
  const interestsWxss = fs.readFileSync('miniprogram/pages/onboarding/components/interest-accordion/index.wxss', 'utf8');

  for (const text of [
    '准备好了吗？',
    '我们将引导你完成基本信息的设置。',
    '现在开始',
    '让大家认识你。',
    '从一个独一无二的校园身份开始。',
    '设置个人头像',
    '你的昵称',
    '给自己取一个好听的名字',
    '你的性别',
    '你对什么感兴趣？',
    '选择你喜欢的内容，让萃更懂你。',
    '遇见有趣的人。',
    '关注一些你可能感兴趣的人，开启你的校园社交生活。',
  ]) {
    assert.ok(wxml.includes(text), `缺少文案：${text}`);
  }
  const { COPY } = require('../miniprogram/pages/onboarding/complete-sweep-scene');
  assert.deepEqual(COPY, {
    title: '一切准备就绪！',
    subtitle: '欢迎成为Cui 萃的一员 荟萃从这里开始',
  });
  assert.match(wxml, /bindanimationend="onCompleteCopyAnimationEnd"/);
  for (const key of Object.keys(COPY)) assert.ok(wxml.includes(`{{completeCopy.${key}}}`));
  assert.doesNotMatch(wxml, /跳过|ob-selection-status/);
  assert.match(wxml, /class="ob-field-error ob-subtitle-error[^"]*followError[^"]*"\s+aria-role="alert"[^>]*>\{\{followRequiredMessage\}\}/);
  assert.doesNotMatch(wxml, /为你精选/);
  assert.match(wxss, /\.ob-user-list\s*\{[^}]*visibility:\s*hidden;/);
  assert.doesNotMatch(wxml, /liquid-glass-field|ob-user-glass/);
  assert.match(wxml, /class="ob-user-track" style="--list-card-clip:\{\{listCardClip\}\};"/);
  assert.match(wxml, /<follow-surface [^>]*followed="{{item.followed}}"[^>]*motion-token="{{followMotionTokens\[item.accountId\] \|\| 0}}"/);
  assert.match(wxml, /class="ob-follow-control">\s*<follow-button size="rail"/);
  assert.match(wxss, /\.ob-follow-control\s*\{[^}]*top: 0;[^}]*bottom: 0;[^}]*width: var\(--rail-width\);/);
  assert.doesNotMatch(wxss, /\.ob-user-row::before/);
  for (const phase of ['a', 'b']) {
    const track = wxss.match(new RegExp(`@keyframes ob-follow-track-${phase}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] || '';
    const depth = wxss.match(new RegExp(`@keyframes ob-follow-depth-${phase}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] || '';
    assert.match(track, /translate3d\(0, var\(--follow-travel, 100%\), 0\)[\s\S]*transform:\s*none;/);
    assert.match(depth, /opacity:\s*0;[^}]*scale\(var\(--card-start-scale\)\)[\s\S]*opacity:\s*1;[\s\S]*scale\(1\)/);
    assert.doesNotMatch(depth, /translate/, '整列只共享一次向上位移');
  }
  assert.doesNotMatch(wxml, /…/, '不应包含静态省略号');
  assert.match(wxss, /--ob-bg:\s*#f2f2f6;/);
  assert.match(wxss, /--ob-surface:\s*#ffffff;/);
  assert.match(wxss, /--ob-chip-bg:\s*#eceef1;/);
  assert.match(wxss, /\.ob-page\.is-ready \.ob-panel\.is-active\s*\{[\s\S]*?opacity\s+\d+ms/);
  assert.doesNotMatch(wxss, /\.ob-panel-follow\.is-active\s*\{[^}]*transition-property:\s*transform;/, '推荐关注页应与其他步骤共用统一的淡入与位移动效');
  assert.doesNotMatch(wxss, /\.ob-panel:not\(\.is-active\)\s+\.ob-hero-head\s+\.ob-title[\s\S]*?visibility:\s*hidden;/, '退场标题应随面板柔和淡出，不得瞬时隐藏');
  for (const phase of ['a', 'b']) {
    const profileFloat = wxss.match(new RegExp(`@keyframes ob-profile-float-${phase}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] || '';
    assert.match(profileFloat, /opacity:\s*0;\s*transform:\s*translate3d\(0,\s*\d+rpx,\s*0\);[\s\S]*opacity:\s*1;\s*transform:\s*none;/);
  }
  assert.match(wxml, /<nickname-glass\b[^>]*leaving="\{\{profileLeaving\}\}"[^>]*bind:clear="clearNickname">\s*<input\b/);
  assert.doesNotMatch(wxml, /is-dark|is-system-theme/);
  assert.doesNotMatch(wxss, /prefers-color-scheme|\.ob-page\.is-dark/);
  assert.match(wxml, /<interest-accordion\b[\s\S]*?bind:pick="toggleInterest"/);
  assert.doesNotMatch(wxml, /建议至少选\s*3\s*个|已选择[\s\S]*?个兴趣/, '第二页底部不再显示兴趣数量提示行');
  assert.match(wxml, /class="ob-subtitle-row"[\s\S]*?class="ob-field-error ob-subtitle-error/);
  assert.match(wxml, /<import src="\.\.\/\.\.\/templates\/xiaocui-icon\.wxml" \/>/);
  assert.match(wxml, /<template is="xiaocui-icon" \/>/);
  assert.match(wxml, /class="ob-header[^"]*" style="height: \{\{navHeight\}\}px;"/);
  assert.match(wxml, /class="ob-nav-row" style="top: \{\{navTop\}\}px; height: \{\{navButtonHeight\}\}px;"/);
  assert.match(wxml, /class="ob-nav-side is-right" style="width: \{\{navSideWidth\}\}px;"/);
  assert.match(wxml, /class="ob-progress \{\{step < 0 \? 'is-hidden' : ''\}\} \{\{completeMorphActive \? 'is-morphed' : ''\}\}"/);
  assert.match(wxml, /class="ob-welcome-stage \{\{welcomeExiting \? 'is-exiting' :/);
  assert.match(wxml, /class="ob-title ob-welcome-title"[^>]*>准备好了吗？<\/text>/);
  assert.match(wxml, /wx:if="\{\{ready && step >= 0\}\}" class="ob-menu-host [^"]*"[\s\S]*?class="dots nav-glass"[^>]*catchtap="openPageMenu"/);
  assert.equal(wxml.match(/class="dot"/g).length, 1);
  assert.equal(wxml.match(/class="quote-option[ "]/g).length, 2);
  assert.doesNotMatch(wxml, /circle-dot|is-source|settingsMaterial/);
  assert.match(wxml, /class="ob-subtitle ob-welcome-subtitle">我们将引导你完成基本信息的设置。<\/text>/);
  assert.match(wxss, /@import "\.\.\/\.\.\/styles\/xiaocui-icon\.wxss";/);
  assert.match(wxss, /\.ob-progress\.is-hidden\s*\{[^}]*opacity:\s*0;[^}]*visibility:\s*hidden;/);
  for (const phase of ['a', 'b']) {
    const drop = wxss.match(new RegExp(`@keyframes ob-welcome-drop-${phase}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] || '';
    const rise = wxss.match(new RegExp(`@keyframes ob-welcome-rise-${phase}\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] || '';
    assert.match(drop, /opacity:\s*0;\s*transform:\s*translate3d\(0,\s*-\d+rpx,\s*0\);[\s\S]*opacity:\s*1;\s*transform:\s*translate3d\(0,\s*0,\s*0\);/);
    assert.match(rise, /opacity:\s*0;\s*transform:\s*translate3d\(0,\s*\d+rpx,\s*0\);[\s\S]*opacity:\s*1;\s*transform:\s*translate3d\(0,\s*0,\s*0\);/);
  }
  const exitUp = wxss.match(/@keyframes ob-welcome-exit-up\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  const exitDown = wxss.match(/@keyframes ob-welcome-exit-down\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(exitUp, /opacity:\s*1;\s*transform:\s*translate3d\(0,\s*0,\s*0\);[\s\S]*opacity:\s*0;\s*transform:\s*translate3d\(0,\s*-\d+rpx,\s*0\);/);
  assert.match(exitDown, /opacity:\s*1;\s*transform:\s*translate3d\(0,\s*0,\s*0\);[\s\S]*opacity:\s*0;\s*transform:\s*translate3d\(0,\s*\d+rpx,\s*0\);/);
  assert.match(wxml, /id="ob-complete-canvas"/);
  assert.doesNotMatch(wxml, /ob-complete-hero/, '圆圈位于顶部正中，无需中间占位空洞');
  assert.doesNotMatch(wxml, /ob-emblem|ob-halo|ob-particle|ob-summary-card|你的校园身份已准备就绪|已选兴趣|已关注用户/, '第 4 页应删除旧圆环粒子与汇总卡片');
  assert.doesNotMatch(wxss, /\.ob-emblem|\.ob-halo|\.ob-particle|\.ob-summary-card/, '旧完成页样式应同步清理');
  assert.equal((wxml.match(/\sclass="ob-primary-btn(?:"|\s)/g) || []).length, 4, '完成页通过上滑进入首页，其余页面各自保留主按钮');
  assert.doesNotMatch(wxml, /进入萃 Cui|ob-complete-submit/);
  assert.match(wxml, /class="ob-primary-btn ob-interest-primary-btn"/, '第二页主按钮应固定在第二页底部不随卡片展开下推');
  assert.doesNotMatch(wxss, /\.ob-page\s*>\s*button\.ob-primary-btn/, '主按钮不得直接挂在 .ob-stage 外部作为独立底栏');
  assert.match(wxss, /\.ob-hero-head\s*\{[\s\S]*\.ob-hero-head\.ob-interest-head\s*\{[^}]*margin-bottom:\s*0;/, '第二页副标题下方零外边距须覆盖通用 .ob-hero-head');
  assert.match(interestsWxss, /\.interest-accordion\s*\{[^}]*flex:\s*1 0 auto;[^}]*align-items:\s*center;/, '胶囊列表应占满灰字与按钮之间空间并动态居中');
  assert.match(interestsWxss, /\.interest-arrows\s*\{[^}]*position:\s*absolute;/, '侧边上下按钮绝对定位并锁定纵坐标，不随卡片展开移动');
  assert.match(interestsWxss, /\.interest-close\s*\{[^}]*top:\s*8px;/, '关闭按钮固定在胶囊区右上上方避免遮挡展开卡片');
  assert.match(interestsWxml, /class="capsule-enter-wrap[^"]*"[\s\S]*?style="--delay:\s*\{\{enterDelays\[groupIndex\]\s*\|\|\s*171\}\}ms;"/);
  assert.match(interestsWxss, /\.capsule-enter-wrap\s*\{[^}]*opacity:\s*0;[^}]*transform:\s*translate3d\(0,\s*20rpx,\s*0\);/);
  assert.match(interestsWxss, /animation:\s*capsuleSoftFloat\s+2057ms\s+cubic-bezier\(0\.22,\s*1,\s*0\.36,\s*1\)\s+var\(--delay,\s*171ms\)\s+forwards;/);
  for (const animation of interestsWxss.matchAll(/@keyframes capsuleSoftFloatB?\s*\{([\s\S]*?)\n\}/g)) {
    assert.match(animation[1], /100%\s*\{[^}]*transform:\s*translate3d\(0,\s*0,\s*0\);/);
    assert.doesNotMatch(animation[1], /scale\(|filter:/, '胶囊入场应保留稳定形态与质感');
  }
  const interestsJs = fs.readFileSync('miniprogram/pages/onboarding/components/interest-accordion/index.js', 'utf8');
  assert.match(interestsJs, /CAPSULE_ENTER_DELAYS\s*=\s*\[171,\s*343,\s*529,\s*729,\s*943\]/);
  assert.match(interestsWxml, /--list-card-clip:{{listCardClip}}/);
  assert.doesNotMatch(interestsWxml, /interrupted|is-morphing/);
  assert.doesNotMatch(interestsWxml.split('class="interest-list"')[1].split('class="interest-close')[0], /regular-glass|interest-surface/);
  assert.doesNotMatch(interestsWxml, /fixed stretch/);
  assert.doesNotMatch(interestsWxss, /--depth|--shade/);
  assert.doesNotMatch(interestsWxml, /frame-driven|livePills/);
  assert.ok(interestsWxss.includes('background-color: var(--ob-chip-bg, #eceef1)'));
  assert.match(interestsWxss, /\.ob-chip\s*\{[^}]*padding:\s*0 30rpx;/);
  assert.doesNotMatch(interestsWxss, /\.ob-chip\.is-selected\s*\{[^}]*padding:/);
  assert.match(interestsWxml, /class="ob-chip-prefix">#<\/text>/);
  assert.doesNotMatch(interestsWxml + interestsWxss + interestsJs, /chip-ink|locateInk|chip-face|stem-left/);
  assert.match(interestsWxss, /\.chip-slot\.is-selected \.ob-chip\s*\{\s*background-color: #000;\s*color: #fff;/);
  assert.match(interestsWxss, /button\.interest-trigger\[disabled\]\s*\{[^}]*gap: 12px;[^}]*padding: 0 46px 0 14px;/);
  assert.match(interestsWxss, /\.interest-count\s*\{[^}]*width: 20px;[^}]*color: #fff;[^}]*opacity: var\(--merge/);
  assert.doesNotMatch(interestsWxss, /\.interest-count\s*\{[^}]*(background|transition)|\.chip-y|\.has-count/);
  assert.match(interestsWxss, /\.flight-window\s*\{[^}]*inset: -10px -26px 0 0;/);
  assert.match(interestsWxss, /\.capsule-enter-wrap\s*\{[^}]*position: relative;[^}]*overflow: visible;/);
  const stack = [];
  let badges = 0;
  for (const [tag] of interestsWxml.matchAll(/<\/?view\b[^>]*>/g)) {
    if (tag.startsWith('</')) stack.pop();
    else {
      if (tag.includes('class="interest-count"')) {
        badges++;
        assert.match(stack.at(-1), /class="chip-x"/);
        assert.ok(stack.some(parent => parent.includes('class="flight-window"')));
        assert.ok(!stack.some(parent => /class="interest-(clip|pill)"/.test(parent)));
        assert.match(tag, /countOwners\[groupIndex\] === item.id/);
      }
      if (!tag.endsWith('/>')) stack.push(tag);
    }
  }
  assert.equal(badges, 1);
  assert.doesNotMatch(interestsWxml, /ob-chip-emoji|ob-chip-check/);

  for (const file of [
    'miniprogram/images/onboarding/camera-white.svg',
    'miniprogram/pages/onboarding/components/liquid-glass-field/pill-rim-left.png',
    'miniprogram/pages/onboarding/components/liquid-glass-field/pill-rim-center.png',
    'miniprogram/pages/onboarding/components/liquid-glass-field/pill-rim-right.png',
  ]) {
    assert.ok(fs.existsSync(file), `${file} 必须存在`);
  }
});

test('兴趣手风琴圆形控制按钮复用无屏幕画布的光影 避免未展开时原生 canvas 透出，展开左右灰边平滑减淡但不消失', () => {
  const interestsWxml = fs.readFileSync('miniprogram/pages/onboarding/components/interest-accordion/index.wxml', 'utf8');
  const popupRenderer = fs.readFileSync('miniprogram/pages/onboarding/components/liquid-glass-select/popup-renderer.js', 'utf8');
  const { createPill, aimPill, advancePill, pillSideEdgeStrength } = require('../miniprogram/pages/onboarding/components/interest-accordion/pill-motion');

  const controlButtons = interestsWxml.match(/<button class="interest-control"[\s\S]*?<\/button>/g) || [];
  assert.equal(controlButtons.length, 3);
  for (const buttonMarkup of controlButtons) {
    assert.doesNotMatch(buttonMarkup, /<liquid-glass-field\b/, '圆形控制按钮不得内嵌原生 WebGL canvas');
    assert.ok(buttonMarkup.includes('<regular-glass fixed pill diameter="{{36}}"'));
  }

  assert.match(popupRenderer, /GLASS_GLSL, bindGlass/);
  assert.match(popupRenderer, /glassLight\(d,field\(p-vec2\(0\.,8\.\)\),n,uSideEdgeStrength\)/);
  assert.match(popupRenderer, /uniforms.uSideEdgeStrength, sideEdgeStrength/);

  const pill = createPill({ width: 120, height: 56 }, { width: 292, height: 220 }, false);
  assert.equal(pillSideEdgeStrength(pill), 1);

  aimPill(pill, true);
  advancePill(pill, 0.225);
  const midStrength = pillSideEdgeStrength(pill);
  assert.ok(midStrength < 1 && midStrength > 0.35, `展开中途强度应在 (0.35, 1) 内，实际为 ${midStrength}`);

  advancePill(pill, 0.5);
  assert.equal(pillSideEdgeStrength(pill), 0.35);

  aimPill(pill, false);
  advancePill(pill, 0.5);
  assert.equal(pillSideEdgeStrength(pill), 1);
});

test('第 4 页进度条形变动效严格按顶部右端半圆折返、顶部绕圆（88rpx）、四段闭环、实心圆、白色对勾顺序绘制', async () => {
  const {
    ACCENT_COLOR,
    CHECK_COLOR,
    AVATAR_DIAMETER_RPX,
    PHASE_TIMINGS,
    getTotalDuration,
    buildMorphTrack,
    drawCompleteMorphFrame,
  } = require('../miniprogram/pages/onboarding/onboarding-complete-motion');

  assert.equal(AVATAR_DIAMETER_RPX, 88, '围成圆的直径应与推荐关注头像（88rpx）一致');
  const radius = (AVATAR_DIAMETER_RPX * 390) / 750 / 2;
  const layout = {
    segments: [
      { left: 123, right: 155, width: 32, y: 64, height: 4 },
      { left: 161, right: 193, width: 32, y: 64, height: 4 },
      { left: 199, right: 231, width: 32, y: 64, height: 4 },
      { left: 237, right: 267, width: 30, y: 64, height: 4 },
    ],
    target: { cx: 195, radius },
    viewport: { width: 390, height: 170 },
  };

  // 验证轨道：右端 180° 顺时针半圆（无折角）-> 底部水平折返 -> 顶部正中目标圆（上缘紧贴进度条）
  const ringR = 20.6;
  const track = buildMorphTrack(layout, ringR);
  const rightEnd = track.samplePoint(track.barLength);
  assert.ok(Math.abs(rightEnd.x - 267) < 0.01 && Math.abs(rightEnd.y - 64) < 0.01);
  // 半圆中点（90° 处）恰好在右端正右方一个半径处，且不越过微信胶囊（left = 296）
  const semiMid = track.samplePoint(track.barLength + track.semiLength / 2);
  assert.ok(Math.abs(semiMid.x - (267 + ringR)) < 0.05 && Math.abs(semiMid.y - (64 + ringR)) < 0.05);
  assert.ok(semiMid.x < 296, '右端半圆最外侧不应与微信胶囊按钮重叠');
  // 半圆终点恰好在右端正下方 2*ringR 处，随后沿 y = 64 + 2*ringR 水平向左折返至圆底 6 点钟
  const semiEnd = track.samplePoint(track.semiEndS);
  assert.ok(Math.abs(semiEnd.x - 267) < 0.05 && Math.abs(semiEnd.y - (64 + 2 * ringR)) < 0.05);
  const circleEntry = track.samplePoint(track.circleStartS);
  assert.ok(Math.abs(circleEntry.x - 195) < 0.05 && Math.abs(circleEntry.y - (64 + 2 * ringR)) < 0.05);
  // 入圆后继续顺时针经过 9 点钟与 12 点钟（顶部恰好回到 y = 64 进度条水平线）
  const quarterCircle = track.samplePoint(track.circleStartS + track.circumference / 4);
  assert.ok(Math.abs(quarterCircle.x - (195 - ringR)) < 0.05 && Math.abs(quarterCircle.y - (64 + ringR)) < 0.05);
  const topOfCircle = track.samplePoint(track.circleStartS + track.circumference / 2);
  assert.ok(Math.abs(topOfCircle.x - 195) < 0.05 && Math.abs(topOfCircle.y - 64) < 0.05);

  const ops = [];
  const ctx = {
    clearRect: () => ops.push(['clear']),
    save: () => {},
    restore: () => {},
    beginPath: () => ops.push(['begin']),
    moveTo: (x, y) => ops.push(['moveTo', x, y]),
    lineTo: (x, y) => ops.push(['lineTo', x, y]),
    arc: (x, y, r, a0, a1, ccw) => ops.push(['arc', x, y, r, a0, a1, Boolean(ccw)]),
    stroke() { ops.push(['stroke', this.strokeStyle, this.lineWidth, this.lineCap]); },
    fill() { ops.push(['fill', this.fillStyle]); },
  };

  // Phase 0: 补满第 4 段
  ops.length = 0;
  const f0 = drawCompleteMorphFrame(ctx, layout, 60, { fillLastSegment: true });
  assert.equal(f0.phase, 'fill');
  assert.equal(f0.copyReady, false);

  // Phase 1: 四段小蓝条从右端顺时针首尾相连绕圆
  ops.length = 0;
  const f1 = drawCompleteMorphFrame(ctx, layout, PHASE_TIMINGS.fillDuration + 500, { fillLastSegment: true });
  assert.equal(f1.phase, 'orbit');
  assert.equal(ops.filter(op => op[0] === 'stroke' && op[1] === ACCENT_COLOR).length, 4);

  // Phase 2: 四段在持续顺时针滑行中平滑延长合拢成闭环（同一轨道连续绘制，无速度归零中顿）
  ops.length = 0;
  const tBoundary = PHASE_TIMINGS.fillDuration + PHASE_TIMINGS.orbitDuration;
  const fBefore = drawCompleteMorphFrame(ctx, layout, tBoundary - 20, { fillLastSegment: true });
  const beforeMove = ops.find(op => op[0] === 'moveTo');
  ops.length = 0;
  const fAfter = drawCompleteMorphFrame(ctx, layout, tBoundary + 20, { fillLastSegment: true });
  const afterMove = ops.find(op => op[0] === 'moveTo');
  assert.equal(fBefore.phase, 'orbit');
  assert.equal(fAfter.phase, 'merge');
  assert.equal(ops.filter(op => op[0] === 'stroke' && op[1] === ACCENT_COLOR).length, 4);
  assert.ok(
    Math.hypot(afterMove[1] - beforeMove[1], afterMove[2] - beforeMove[2]) > 2,
    '绕圆到闭环交界处应保持连续滑行速度，不得停顿归零',
  );

  // Phase 3: 闭环圆圈向内填满变成实心圆
  ops.length = 0;
  const f3 = drawCompleteMorphFrame(
    ctx,
    layout,
    PHASE_TIMINGS.fillDuration + PHASE_TIMINGS.orbitDuration + PHASE_TIMINGS.mergeDuration + PHASE_TIMINGS.solidDuration * 0.5,
    { fillLastSegment: true },
  );
  assert.equal(f3.phase, 'solid');
  assert.equal(f3.copyReady, true);
  assert.ok(ops.some(op => op[0] === 'fill' && op[1] === ACCENT_COLOR));

  // Phase 4 & Done: 实心蓝圆中间绘制圆头白色对勾
  ops.length = 0;
  const f4 = drawCompleteMorphFrame(ctx, layout, getTotalDuration({ fillLastSegment: true }), { fillLastSegment: true });
  assert.equal(f4.phase, 'done');
  assert.equal(f4.copyReady, true);
  assert.ok(ops.some(op => op[0] === 'fill' && op[1] === ACCENT_COLOR));
  assert.ok(ops.some(op => op[0] === 'stroke' && op[1] === CHECK_COLOR && op[3] === 'round'));

  // 验证页面级 this.createSelectorQuery() 能成功获取 2D 画布节点并点亮动效画布
  const env = createRuntime({ cachedUser: { _id: 'u_1', nickname: '测试同学', avatarFileID: '' } });
  const obPage = env.loadPage('miniprogram/pages/onboarding/index.js');
  let rafCalled = 0;
  let canvasPainted = 0;
  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      scale: () => {},
      clearRect: () => { canvasPainted += 1; },
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      arc: () => {},
      stroke: () => {},
      fill: () => {},
    }),
    requestAnimationFrame: () => { rafCalled += 1; return rafCalled; },
    cancelAnimationFrame: () => {},
  };
  obPage.createSelectorQuery = () => {
    const out = [];
    return {
      select(sel) {
        return {
          boundingClientRect() {
            if (sel === '.ob-page') out.push({ left: 0, top: 0, width: 390, height: 844 });
          },
          fields() {
            if (sel === '#ob-complete-canvas') out.push({ node: fakeCanvas, width: 390, height: 170 });
          },
        };
      },
      selectAll(sel) {
        return {
          boundingClientRect() {
            if (sel === '.ob-progress-seg') {
              out.push(layout.segments.map(s => ({ left: s.left, right: s.right, top: s.y - 2, width: s.width, height: s.height })));
            }
          },
        };
      },
      exec(cb) { cb(out); },
    };
  };
  obPage.setData({ ready: true, step: 3 });
  obPage.onReady();
  env.flushTimers();
  assert.equal(obPage.data.completeCanvasVisible, true, '2D 画布必须成功初始化并显示');
  assert.equal(obPage.data.completeMorphActive, true);
  assert.ok(canvasPainted >= 1, '首帧应完成绘制');
  assert.ok(rafCalled >= 1, '应启动 requestAnimationFrame 循环');
});

test('完成页等标题和对勾都就绪后播放，隐藏取消测量并忽略迟到回调', async () => {
  const env = createRuntime();
  const page = env.loadPage('miniprogram/pages/onboarding/index.js');
  env.wxMock.createOffscreenCanvas = () => { throw new Error('隐藏后不应创建画布'); };
  let completeQuery;
  let queries = 0;
  const selection = { boundingClientRect() {}, fields() {} };
  page.createSelectorQuery = () => ({
    select: () => selection,
    exec(callback) {
      queries += 1;
      completeQuery = callback;
    },
  });
  page.setData({ ready: true, step: 3 });
  page.revealCompleteCopy();
  page.onCompleteCopyAnimationEnd({ detail: { animationName: 'ob-rise-in-b' } });
  assert.equal(page.data.completeSweepMounted, false);
  page.onCompleteCopyAnimationEnd({ detail: { animationName: 'ob-rise-in-a' } });
  assert.equal(page.data.completeSweepMounted, false);
  page._completeMorphFinished = true;
  page.maybePlayCompleteSweep();
  page.maybePlayCompleteSweep();
  assert.equal(page.data.completeSweepMounted, true);
  assert.equal(queries, 1);
  page.onHide();
  completeQuery([]);
  assert.equal(page.data.completeSweepMounted, false);
  assert.equal(page.data.completeSweepMode, '');
  assert.equal(page.data.completeSwipeReady, false);
  assert.equal(page.data.submitting, false);
  assert.equal(page.data.finishing, false);
});
