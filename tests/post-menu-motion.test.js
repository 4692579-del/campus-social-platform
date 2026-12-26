const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { menuMotion, menuMaterial, prepareMenuEdges, OPEN_MS, RETURN_MS } = require('../miniprogram/utils/post-menu-motion');
const { popoverLayout } = require('../miniprogram/utils/post-popover');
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
  assert.ok(css.includes('menu-eject ' + OPEN_MS + 'ms linear'));
  assert.ok(css.includes('menu-absorb ' + RETURN_MS + 'ms linear'));
  assert.match(css, /menu-eject 500ms linear backwards paused, menu-round-out/);
  assert.match(css, /prefers-reduced-motion: reduce[\s\S]*was-interrupted \.post-popover-content \{ animation: none/);
  for (const name of ['menu-eject', 'menu-absorb']) {
    const frames = css.split('@keyframes ' + name + ' {')[1].split('\n}')[0];
    assert.equal(frames.match(/transform:/g).length, 21);
    assert.doesNotMatch(frames, /opacity|blur|filter|clip|shadow/);
  }
  for (const rows of [2, 3, 4, 5]) {
    for (const above of [true, false]) {
      const a = { ...postMenuAnchor, top: above ? 760 : 160, bottom: above ? 784 : 184 };
      const layout = popoverLayout(api, a, rows, { alignRight: true });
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
        assert.ok(Math.abs(rx * scaleX - ry * scaleY) < .02);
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
      assert.ok(values.in11[2] > 1.02 && values.in11[2] < 1.03);
      assert.ok(values.out19[2] < sx && values.out19[3] < sy);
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
  t.mock.timers.tick(RETURN_MS - 1);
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
    assert.equal(surfaces.length, name.includes('templates/') ? 1 : 2);
    for (const tag of surfaces) assert.match(tag, /class="post-regular-glass"/, name);
  }
  for (const width of [160, 210, 260]) {
    const height = 45;
    const style = menuMotion({ width, height, originX: width - 18, originY: -8 }, { height: 32 });
    const frames = [...style.matchAll(/scale\(([.\d]+),([.\d]+)\)/g)];
    assert.equal(frames.length, 40);
    assert.ok(Math.abs(width * frames[0][1] - height * frames[0][2]) < .02);
    for (const [, , sy] of frames) assert.ok(sy <= 1.03);
  }
  const glass = read('components/regular-glass/index.js');
  assert.match(glass, /computedStyle: \['width', 'height'\]/);
  assert.doesNotMatch(glass, /fields\(\{ size: true/);
});

test('菜单入口与原位置同寿命，文字箭头一起退场，收起后半段才恢复', () => {
  const source = read('styles/menu-source.wxss');
  assert.match(source, /menu-source-out 64ms linear both/);
  assert.ok(source.includes('menu-source-in ' + RETURN_MS + 'ms linear both'));
  assert.match(source, /0%, 55% \{ opacity: 0/);
  assert.match(source, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(source, /display:|position:|width:|height:|pointer-events:|transform:/);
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
