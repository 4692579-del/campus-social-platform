const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { menuMotion, menuMaterial, prepareMenuEdges, OPEN_MS, RETURN_MS } = require('../miniprogram/utils/post-menu-motion');
const { popoverLayout, SOURCE_RETURN_MS } = require('../miniprogram/utils/post-popover');
const { applyPageData, loadPostActions, postMenuAnchor } = require('./helpers/post-actions-fixture');

const read = file => fs.readFileSync(path.resolve(__dirname, '../miniprogram', file), 'utf8');
const css = read('styles/post-popover.wxss');
const api = { getWindowInfo: () => ({ windowWidth: 375, windowHeight: 812 }) };

test('UiUi AlertTransitionAnimator uses its 404 ms critical spring for scale and both alphas', () => {
  const { Spring } = require('../miniprogram/utils/motion/spring');
  const spring = Spring.fromSettlingDuration(.404, 1);
  const motion = read('styles/glass-dialog-motion.wxss');
  const alpha = read('styles/alert-opacity.wxss');
  const dialog = read('styles/glass-dialog.wxss');
  assert.match(motion, /alert-scale 404ms linear backwards/);
  assert.match(motion, /alert-disappear 404ms linear both/);
  assert.match(motion, /is-closing \.glass-dialog-card \{ animation: none/);
  assert.doesNotMatch(motion, /translateY|menu-eject|menu-absorb/);
  assert.match(motion, /prefers-reduced-motion: reduce/);
  assert.match(dialog, /width: 320px;[\s\S]*border-radius: 34px/);
  assert.match(dialog, /height: 48px;/);
  assert.match(dialog, /is-row \.is-cancel \{ order: -1/);
  assert.match(dialog, /rgba\(118,118,128,\.12\)/);
  const keys = (css, name) => css.split('@keyframes ' + name + ' {')[1].split('\n}')[0];
  for (const [css, name, target] of [[alpha, 'alert-appear', p => p], [alpha, 'alert-disappear', p => 1 - p],
    [motion, 'alert-scale', p => 1.2 - .2 * p]]) {
    const frames = Array.from(keys(css, name).matchAll(/([\d.]+)% .*?(?:scale\(|\* )([\d.]+)\)/g));
    assert.equal(frames.length, 41);
    for (const [, percent, value] of frames) {
      const p = +percent === 100 ? 1 : spring.value(1, 0, .404 * +percent / 100);
      assert.ok(Math.abs(target(p) - value) < 1e-6);
    }
  }
});

test('menu transforms start at the trigger, follow both placement directions and never animate a filter', () => {
  assert.ok(css.includes('var(--menu-entry, menu-eject) ' + OPEN_MS + 'ms linear'));
  assert.ok(css.includes('menu-absorb ' + RETURN_MS + 'ms linear'));
  assert.match(css, /menu-eject\) 500ms linear backwards paused, menu-round-out/);
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*was-interrupted \.post-popover-content \{ animation: none/);
  for (const name of ['menu-eject', 'menu-unfold', 'menu-absorb']) {
    const frames = css.split('@keyframes ' + name + ' {')[1].split('\n}')[0];
    assert.equal(frames.match(/transform:/g).length, 21);
    assert.doesNotMatch(frames, /opacity|blur|filter|clip|shadow/);
  }
  for (const rows of [2, 3, 4, 5]) {
    for (const above of [true, false]) {
      const a = { ...postMenuAnchor, top: above ? 760 : 160, bottom: above ? 784 : 184 };
      const layout = popoverLayout(api, a, rows);
      const { originX, originY, width, height } = layout;
      const style = menuMotion(layout, a);
      const frames = [...style.matchAll(/--(in|out)(\d+):translate3d\(([-.\d]+)px,([-.\d]+)px,0\) scale\(([.\d]+),([.\d]+)\);/g)];
      assert.equal(frames.length, 40);
      const values = Object.fromEntries(frames.map(([, dir, n, ...numbers]) => [dir + n, numbers.map(Number)]));
      const [x, y, sx, sy] = values.in0;
      assert.ok(Math.abs(x + (width / 2 - originX) * sx) < .01);
      assert.ok(Math.abs(y + (height / 2 - originY) * sy) < .01);
      assert.ok(Math.abs(width * sx - height * sy) < .02);
      const radii = [...style.matchAll(/--(in|out)(\d+)r:([.\d]+)px \/ ([.\d]+)px;/g)];
      assert.equal(radii.length, 40);
      for (const [, direction, i, rx, ry] of radii) {
        const [, , scaleX, scaleY] = values[direction + i];
        if (direction === 'in' || i <= 5) assert.ok(Math.abs(rx * scaleX - ry * scaleY) < .02);
        else assert.ok(rx * scaleX >= ry * scaleY - .02);
        assert.ok(rx <= width / 2 + .001 && ry <= height / 2 + .001);
        if (direction === 'in' && i === '0') {
          assert.equal(Number(rx), width / 2);
          assert.equal(Number(ry), height / 2);
        }
        if (direction === 'in' && i === '4') assert.ok(Math.max(rx / width, ry / height) > .499);
        if (direction === 'out' && i === '0') assert.equal(Number(rx), 32);
        if (direction === 'out' && i === '19') assert.ok(Math.min(rx / width, ry / height) > .48);
      }
      assert.deepEqual(values.out0, [0, 0, 1, 1]);
      assert.equal(values.out3[1] < 0, above);
      assert.ok(values.in15[2] > 1.02 && values.in15[2] < 1.03);
      assert.ok(values.out19[2] < sx && values.out19[3] < sy);
      for (let i = 6; i < 20; i++) {
        const [x, y, w, h] = values['out' + i];
        const prev = values['out' + (i - 1)];
        assert.ok(w < prev[2] && h < prev[3]);
        if (i === 13) assert.ok(height * h < width * w * .55);
        if (i >= 11) assert.ok(Math.hypot(x + (width / 2 - originX) * w, y + (height / 2 - originY) * h) < .1);
      }
    }
  }
});

test('展开时玻璃先下探再回稳，文字接近原尺寸从弧边内显现', () => {
  const times = name => [...css.split('@keyframes ' + name + ' {')[1].split('\n}')[0]
    .matchAll(/([\d.]+)% \{ transform: var\(--in(\d+)/g)].map(([, pct, i], index) => {
      assert.equal(Number(i), index);
      return Math.round(pct * OPEN_MS / 100);
    });
  const clock = times('menu-unfold');
  assert.deepEqual(clock, times('menu-ink'));
  assert.equal(clock.length, 20);
  assert.ok(clock.slice(1, 13).every((ms, i) => ms - clock[i] <= 17));
  for (const direction of [1, -1]) {
    const width = 143, height = 117, originY = direction > 0 ? 13 : height - 13;
    const style = menuMotion({ width, height, originX: width / 2, originY }, { height: 17 });
    assert.match(style, /--menu-entry:menu-unfold;--menu-text:menu-ink/);
    const poses = [...style.matchAll(/--in(\d+):translate3d\(0px,([-.\d]+)px,0\) scale\(([.\d]+),([.\d]+)\)/g)];
    const ink = [...style.matchAll(/--in\d+ink:scale\(([.\d]+),([.\d]+)\)/g)];
    assert.equal(poses.length, clock.length);
    assert.equal(ink.length, clock.length);
    // Observed width and centre displacement normalized to the settled panel.
    for (const [ms, scale, travel] of [[100,.504,.94], [133,.713,1.22], [167,.86,1.32],
      [200,.958,1.267], [267,1.023,1.087], [300,1.025,1.04], [400,1.007,.989]]) {
      const i = clock.indexOf(ms);
      const [, , y, sx, sy] = poses[i];
      assert.ok(Math.abs(sx - scale) < .015);
      assert.ok(Math.abs(Number(y) / (height / 2 - originY) + Number(sy) - travel) < .001);
      assert.ok(Math.abs(sx * ink[i][1] - sy * ink[i][2]) < .001);
      assert.ok(sx * ink[i][1] > .9 && sx * ink[i][1] <= 1.101);
    }
  }
});

test('文字与两条杠菜单沿入口中线起落，靠边时玻璃只向屏内铺开', () => {
  for (const left of [17, 179, 341]) {
    for (const top of [180, 760]) {
      const anchor = { left, width: 17, top, bottom: top + 17 };
      const menu = popoverLayout(api, anchor, 3, { placement: { labelTop: top + 5 } });
      const { width, height, originX, originY } = menu;
      assert.equal(menu.left + originX, left + 8.5);
      const frames = [...menu.motion.matchAll(/--(in|out)(\d+):translate3d\(([-.\d]+)px,([-.\d]+)px,0\) scale\(([.\d]+),([.\d]+)\)/g)];
      assert.equal(frames.length, 40);
      for (const [, direction, index, x, y, sx, sy] of frames) {
        const dx = Number(x) + (width / 2 - originX) * sx;
        const dy = Number(y) + (height / 2 - originY) * sy;
        const center = left + 8.5 + dx;
        assert.ok(center - width * sx / 2 >= 0 && center + width * sx / 2 <= 375);
        if (left === 179 || (direction === 'in' ? index <= 4 : index >= 7)) {
          assert.ok(Math.abs(dx) < .01, direction + index);
        }
        if (direction === 'in' && index === '4' || direction === 'out' && index === '7') {
          assert.ok(top === 180 ? dy > 10 : dy < -10);
        }
      }
    }
  }
});

test('first patch includes the entire glass surface and no timer changes it after opening', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const writes = [];
  const page = {
    ...loadPostActions({}, {}, api), data: {},
    setData(patch, done) { writes.push(patch); applyPageData(this.data, patch); done?.(); },
  };
  const open = () => page.openPostPopover(postMenuAnchor, [{ key: 'x' }, { key: 'y' }], 'Actions', { kind: 'post-actions', sourceId: 'row-a' });
  const a = open();
  const menu = page.data.postPopover;
  assert.equal(menu.sourceId, 'row-a');
  assert.equal(menu.material, menuMaterial(api, menu));
  assert.match(menu.material, /--transfer:blur\(.*--rim:/);
  t.mock.timers.tick(100);
  page.closePostPopover(false, 'x');
  t.mock.timers.tick(SOURCE_RETURN_MS - 1);
  assert.equal(page.data.postPopover.closing, true);
  assert.equal(page.data.postPopover.sourceId, 'row-a');
  assert.equal(page.data.postPopover.interrupted, true);
  assert.equal(page.data.postPopover.opened, undefined);
  t.mock.timers.tick(1);
  assert.equal(await a, 'x');
  const b = open();
  const before = writes.length;
  t.mock.timers.tick(OPEN_MS + 2000);
  assert.equal(writes.length, before);
  assert.equal(page.data.postPopover.material, menu.material);
  page._postPopover.startedAt = Date.now() - OPEN_MS;
  page.closePostPopover(false, 'y');
  assert.equal(page.data.postPopover.interrupted, undefined);
  page.closePostPopover(true);
  assert.equal(await b, '');
  assert.equal(page.data.postPopover, null);
  const other = page.openPostPopover(postMenuAnchor, [], 'Other');
  t.mock.timers.tick(1000);
  assert.match(page.data.postPopover.motion, /--in0:.*--out19:/);
  assert.match(page.data.postPopover.material, /--contour:polygon/);
  assert.equal(page.data.postPopover.opened, undefined);
  page.closePostPopover(true);
  assert.equal(await other, '');
});

test('menu edge preparation stops on hide, explicit cancellation or a menu already in flight', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let reads = 0;
  const wx = {
    getWindowInfo() { reads++; return api.getWindowInfo(); },
    createOffscreenCanvas() { throw Error('no graphics context'); },
  };
  const page = {};
  prepareMenuEdges(wx, page)();
  t.mock.timers.tick(2000);
  assert.equal(reads, 0);
  prepareMenuEdges(wx, page);
  page._postPopover = {};
  t.mock.timers.tick(2000);
  assert.equal(reads, 0);
  page._postPopover = null;
  prepareMenuEdges(wx, page);
  t.mock.timers.tick(900);
  const beforeHide = reads;
  assert.ok(beforeHide > 0);
  page._visible = false;
  t.mock.timers.tick(2000);
  assert.equal(reads, beforeHide);
});

test('all menu hosts inherit animated curvature, wide message bars stay within their row height', () => {
  for (const name of ['templates/post-popover', 'pages/chat/index', 'components/square-composer/index']) {
    const markup = read(name + '.wxml');
    const surfaces = markup.match(/<regular-glass [^>]*closing=[^>]*>/g) || [];
    assert.equal(surfaces.length, name.includes('composer') ? 2 : 1);
    for (const tag of surfaces) assert.match(tag, /class="post-regular-glass"/, name);
  }
  for (const width of [160, 210, 260]) {
    const height = 45;
    const style = menuMotion({ width, height, originX: width - 18, originY: -8, vertical: false }, { height: 32 });
    const frames = [...style.matchAll(/scale\(([.\d]+),([.\d]+)\)/g)];
    assert.equal(frames.length, 40);
    assert.ok(Math.abs(width * frames[0][1] - height * frames[0][2]) < .02);
    for (const [, , sy] of frames) assert.ok(sy <= 1.03);
  }
  const glass = read('components/regular-glass/index.js');
  assert.match(glass, /computedStyle: \['width', 'height'\]/);
  assert.doesNotMatch(glass, /fields\(\{ size: true/);
});

test('菜单入口恢复清晰后减速归位，动态设置复用同一动画并反向下沉', () => {
  const composer = read('components/square-composer/index.wxss');
  assert.match(composer, /\.post-options\.menu-source-back \{ --menu-return-unit: -1px; \}/);
  const source = read('styles/menu-source.wxss');
  assert.match(source, /menu-source-out 100ms linear both/);
  assert.equal(SOURCE_RETURN_MS, Math.round(16000 / 29.97));
  assert.ok(source.includes('menu-source-in ' + SOURCE_RETURN_MS + 'ms linear both'));
  const glass = read('components/regular-glass/index.wxss');
  assert.match(css, /--menu-fade: menu-dissolve 320ms linear both/);
  assert.match(css, /--menu-rim-fade: menu-rim-dissolve 148ms .* 60ms forwards/);
  assert.match(glass, /65%, 100% \{ opacity: 0/);
  assert.match(glass, /\.interrupted \.face \{[^}]*animation-play-state: paused, running/);
  assert.match(glass, /\.interrupted \.edge \{[^}]*paused, var\(--menu-cut, var\(--menu-rim-fade, none\)\)/);
  assert.match(source, /0%, 18.75% \{ opacity: 0/);
  assert.match(source, /62.5% \{ opacity: 1; filter: blur\(0\)/);
  const frames = [...source.matchAll(/([.\d]+)% \{ .*?translateY\(calc\(([-.\d]+) \* var\(--menu-return-unit, 1px\)\)\) scale\(([.\d]+),/g)];
  assert.deepEqual(frames.map(f => Number(f[1])), Array.from({ length: 13 }, (_, i) => (i + 3) * 6.25));
  const offsets = frames.slice(4).map(f => Number(f[2])).concat(0);
  assert.equal(offsets[0], -9);
  assert.ok(Math.abs(offsets.at(-2)) < .2);
  assert.ok(frames.every(f => Number(f[3]) <= 1));
  for (let i = 1; i < offsets.length; i++) {
    assert.ok(offsets[i] > offsets[i - 1]);
    if (i > 3) assert.ok(offsets[i] - offsets[i - 1] < offsets[i - 1] - offsets[i - 2]);
  }
  assert.match(source, /100% \{ opacity: 1; filter: none; transform: none/);
  assert.match(source, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(source, /display:|position:|width:|height:|pointer-events:|clip-path:/);
  for (const [file, classes] of [
    ['components/comments-sheet/index', ['reply-sort-trigger']],
    ['components/square-composer/index', ['compose-scope', 'post-options']],
    ['components/square-post/index', ['post-more']],
    ['pages/profile/index', ['content-tab']],
    ['pages/history/index', ['icon-tab-label', 'bookmark-folder-more']],
    ['pages/search/panel', ['board-tab-label']],
  ]) {
    const tags = read(file + '.wxml').match(/class="[^"]+"/g);
    for (const cls of classes) {
      assert.ok(tags.some(tag => tag.startsWith('class="' + cls + ' ') &&
        tag.includes('menu-source-away') && tag.includes('menu-source-back')), cls);
    }
  }
  for (const file of ['home/panel', 'profile/index', 'history/index', 'bookmark-folder/index',
    'global-news/index', 'search-results/index', 'square-detail/index']) {
    const markup = read('pages/' + file + '.wxml');
    assert.equal(markup.match(/menu-source="/g).length, markup.match(/bind:more="managePost"/g).length, file);
  }
});

test('作者头像菜单保留原有头像和关注标记，不参加文字入口退场', () => {
  const card = read('components/square-post/index.wxml');
  assert.match(card, /class="post-avatar-anchor" catchtap="avatarMenu"/);
  assert.match(card, /avatarPulsing/);
  assert.doesNotMatch(read('pages/home/panel.wxml'), /menuAuthorId|authorReturning|avatar-back/);
});
