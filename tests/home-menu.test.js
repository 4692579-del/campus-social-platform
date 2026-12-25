const { runSource } = require('./helpers/vm-source');
const { loadPostActions, applyPageData, controlRemovalCanvas } = require('./helpers/post-actions-fixture');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describeUser } = require('../miniprogram/utils/user-role');
const menu = require('../miniprogram/utils/account-menu');
const menuConfig = { ...menu, accountMenuRoutes: (api, users) => menu.accountMenuRoutes(api, users, api.showToast) };
const dockMaterial = require('../miniprogram/utils/dock-transparency');
const { createSandFrame, paintSand, SWEEP_MS, GRAIN_LIFE_MS } = require('../miniprogram/utils/post-removal-sand');

const user = { _id: 'alice', nickname: '真实昵称', avatarFileID: 'cloud://real/avatar.png', accountId: '12345678', role: 'user', certificationStatus: 'unverified', schoolId: '' };

const tapTab = (page, key) => page.selectTab({ currentTarget: { dataset: { key } } });

test('每块彩色内容在脱落时才从原位清除，飞散使用同一块源图', () => {
  const width = 96, height = 48, offset = 60;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([32, 92, 224, 255], i);
  const surface = {};
  const backing = { removed: [], drawImage() {}, clearRect(...rect) { this.removed.push(rect); } };
  const remaining = { getContext: () => backing };
  const previousWx = global.wx;
  global.wx = { createOffscreenCanvas: () => remaining };
  try {
    const ctx = { draws: [], clearRect() { this.draws = []; }, drawImage(...args) { this.draws.push(args); } };
    const frame = createSandFrame(ctx, { width, height: height + offset }, { surface, width, height, data },
      { width, height, offset }, () => .5);
    assert.equal(frame.tiles.reduce((sum, { w, h }) => sum + w * h, 0), width * height);
    paintSand(frame, 0);
    assert.deepEqual(ctx.draws, [[remaining, 0, offset, width, height]]);
    assert.deepEqual(backing.removed, []);

    const tile = frame.tiles[0];
    const bounds = [tile.x, tile.y, tile.w, tile.h];
    paintSand(frame, tile.start);
    assert.deepEqual(backing.removed[0], bounds);
    const initial = ctx.draws.find(args => args[0] === surface && bounds.every((n, i) => args[i + 1] === n));
    assert.deepEqual(initial, [surface, ...bounds, tile.x, tile.y + offset, tile.w, tile.h]);

    paintSand(frame, tile.start + tile.life / 2);
    const drifting = ctx.draws.find(args => args[0] === surface && bounds.every((n, i) => args[i + 1] === n));
    assert.ok(drifting[5] > initial[5] && drifting[6] < initial[6] && drifting[7] < initial[7]);
    assert.deepEqual(backing.removed[0], bounds);
    paintSand(frame, SWEEP_MS);
    assert.equal(frame.released, frame.tiles.length);
    assert.equal(backing.removed.length, frame.tiles.length);
    assert.equal(ctx.draws.some(args => args[0] === remaining), false);
    assert.ok(ctx.draws.length > 0, '最后一批碎片在列表补位时继续绘制');
    paintSand(frame, SWEEP_MS + GRAIN_LIFE_MS);
    assert.equal(ctx.draws.length, 0);
  } finally {
    if (previousWx === undefined) delete global.wx;
    else global.wx = previousWx;
  }
});

test('首页广场的已删除卡片先消散再收起占位，切换标签时保留到动效结束', async () => {
  const row = { _id: 'p_' + 'a'.repeat(40), content: '动态', author: { accountId: user.accountId } };
  const next = { ...row, _id: 'p_' + 'b'.repeat(40), images: ['cloud://test/photo.jpg'] };
  const f = fixture({ cachedUser: user, cachedFeed: { items: [row, next], hasMore: false, nextOffset: 2 } });
  f.page.onLoad();
  const nextNode = f.page.data.posts[1];
  const canvas = controlRemovalCanvas(f.page, { width: 375, height: 210, top: 120, bottom: 330 });
  let removals = 0;
  const remove = () => {
    removals++;
    f.page.setData({ posts: f.page.data.posts.filter(post => post._id !== row._id) });
  };
  const motion = f.page.prepareDeletedPost(row._id);
  const starting = f.page.animateDeletedPost(motion, remove);
  assert.equal(f.page.data.postRemoval.phase, 'prepare');
  await canvas.finishCapture();
  assert.equal(f.page.data.postRemoval.phase, 'scatter');
  canvas.renderFrame(30);
  assert.equal(await starting, true);
  assert.equal('particles' in f.page.data.postRemoval, false);
  assert.equal(f.page.data.posts[0]._id, row._id);
  assert.equal(removals, 0);
  canvas.renderFrame(SWEEP_MS);
  assert.equal(f.page.data.postRemoval.phase, 'reflow');
  assert.equal(f.page.data.posts[1], nextNode);
  assert.equal(f.page.confirmPostRemoval(motion), true);
  await tapTab(f.page, 'campus');
  assert.equal(removals, 0);
  canvas.renderFrame(SWEEP_MS + GRAIN_LIFE_MS);
  assert.equal(removals, 1);
  assert.equal(f.page.data.postRemoval, null);
  assert.equal(f.page.data.posts[0], nextNode);
  assert.equal(f.page.prepareDeletedPost(next._id), undefined);
});

test('首页校园圈按分类加载，公开广场与迟到的旧分类结果保持隔离', async () => {
  const student = { ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school-a' };
  const f = fixture({ cachedUser: student, restore: async () => student });
  const campus = { _id: 'p_' + 'c'.repeat(40), scope: 'campus', campusSection: 'help', content: '同校动态' };
  f.square.cachedCampus = () => null;
  let finishAll;
  f.square.listCampus = async ({ category }) => category ? { items: [campus], hasMore: false, nextCursor: '' } :
    new Promise(resolve => { finishAll = resolve; });
  await f.page.onShow();
  const all = tapTab(f.page, 'campus');
  await f.page.selectCampusCategory({ currentTarget: { dataset: { key: 'help' } } });
  finishAll({ items: [], hasMore: false, nextCursor: '' });
  await all;
  assert.equal(f.page.data.campusPosts[0].campusCategoryText, '求助问答');
  assert.equal(f.page.data.campusCategory, 'help');
  assert.equal(f.page.data.posts.length, 0);
  f.page.openComposer();
  assert.equal(f.page.data.composerCampus, true);
  assert.equal(f.page.data.composerCategory, 'help');
});

test('校园分类预量一次，选中和居中同批更新，切换新鲜缓存不清空列表或重复请求', async () => {
  const student = { ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school-a' };
  const f = fixture({ cachedUser: student, restore: async () => student });
  const { page, square } = f;
  let queries = 0, measurements = 0, reads = 0;
  const scrollLeft = 80;
  page.createSelectorQuery = () => ({
    select() { return this; }, fields() {}, boundingClientRect() {},
    selectAll() { measurements++; return this; },
    exec(done) {
      queries++;
      done([{ width: 260, scrollLeft }, { width: 800, left: -scrollLeft },
        page.data.campusCategories.map((_, i) => ({ left: i * 100 - scrollLeft, width: 100 }))]);
    },
  });
  const item = { _id: 'p_' + 'c'.repeat(40), scope: 'campus', campusSection: 'help', content: '同校动态' };
  square.cachedCampus = () => ({ items: [item], hasMore: true, nextCursor: 'next' });
  square.isCampusFresh = () => true;
  square.listCampus = async () => { reads++; return square.cachedCampus(); };
  await page.onShow();
  await tapTab(page, 'campus');
  const updates = [], setData = page.setData;
  page.setData = (patch, done) => { updates.push(patch); setData.call(page, patch, done); };
  const select = key => page.selectCampusCategory({ currentTarget: { dataset: { key } } });
  const original = page.data.campusPosts[0];
  await select('help');
  assert.ok(updates.some(p => p.campusCategory === 'help' && p.campusStrip.left === 120));
  await select('');
  assert.equal(page.data.campusStrip.left, 0);
  assert.equal(page.data.campusStrip.min, 0);
  await select('gossip');
  assert.equal(page.data.campusStrip.left, 540);
  await select('missed-connections');
  assert.equal(page.data.campusStrip.left, 540);
  assert.equal(page.data.campusStrip.max, 540);
  await select('daily');
  assert.equal(page.data.campusStrip.left, 0);
  assert.equal(queries, 1);
  assert.equal(reads, 0);
  assert.equal(page.data.campusPosts[0], original);
  assert.ok(!updates.some(p => p.campusPosts || p.campusLoading));
  const id = page.data.campusStrip.id;
  await select('daily');
  assert.equal(page.data.campusStrip.id, id + 1);
  assert.equal(queries, 1);
  assert.equal(measurements, 1);
  assert.equal(page.data.campusStrip.left, 0);
  await page.loadFeed(true);
  assert.equal(reads, 1);
});

test('校园分类在视图层缓动居中，半途横拖从当前画面接手，纵向手势留给列表', () => {
  let now = 0;
  const state = {}, styles = [];
  const ctx = { module: { exports: {} }, getDate: () => new Date(now) };
  runSource('miniprogram/utils/category-motion.wxs', ctx);
  const motion = ctx.module.exports;
  const owner = { getState: () => state, selectComponent: () => ({ setStyle: style => styles.push(style) }) };
  const touch = (clientX, clientY) => ({ touches: [{ clientX, clientY }], timeStamp: now });
  const slide = left => motion.sync({ min: -100, max: 600, left, selected: true }, null, owner);
  slide(200);
  assert.equal(styles.at(-1)['transition-property'], 'transform');
  now = 180;
  motion.start(touch(80, 0), owner);
  assert.equal(motion.move(touch(70, 0), owner), false);
  assert.equal(styles.at(-1).transform, 'translate3d(-185px,0,0)');
  motion.cancel({}, owner);
  slide(-100);
  assert.equal(styles.at(-1).transform, 'translate3d(100px,0,0)');
  motion.start(touch(80, 0), owner);
  assert.equal(motion.move(touch(79, 20), owner), undefined);
  assert.equal(styles.length, 3);
});

test('广场与关注保存各自的列表，迟到结果不覆盖当前板块，未登录不加载关注', async () => {
  const row = suffix => ({ _id:'p_'+suffix.repeat(40),content:suffix,author:{accountId:'87654321'} });
  const recommended={items:[row('a')],hasMore:false,nextOffset:1};let finish;
  const f=fixture({cachedUser:user,cachedFeed:recommended,list:async()=>recommended,following:()=>new Promise(resolve=>{finish=resolve;})});
  f.page.onLoad();
  const pending = tapTab(f.page, 'following');
  const posts = f.page.data.posts;
  assert.equal(f.page.data.followingPosts.length, 0);
  assert.equal(f.page.data.followingLoading, true);
  await tapTab(f.page, 'square');
  finish({items:[row('b')],hasMore:false,nextCursor:''});await pending;
  assert.equal(f.page.data.posts[0]._id,row('a')._id);
  assert.equal(f.page.data.posts, posts);
  assert.equal(f.page.data.followingPosts[0]._id, row('b')._id);
  assert.equal(f.page.data.activeTab, 'square');
  const guest = fixture({ following: () => assert.fail('游客不应请求关注列表') });
  guest.page.onLoad(); await tapTab(guest.page, 'following');
  assert.equal(guest.page.data.followingPosts.length, 0);
  assert.equal(guest.page.data.followingLoading, false);
});

test('关注页使用真实游标继续空页，加载完成不重设图片数据',async()=>{
  const row={_id:'p_'+'e'.repeat(40),content:'图片',images:['cloud://test/photo'],author:{accountId:'87654321'}};
  const cursors=[],f=fixture({cachedUser:user,following:args=>{cursors.push(args.cursor);return Promise.resolve(args.cursor ? {items:[row],hasMore:false,nextCursor:''}:{items:[],hasMore:true,nextCursor:'cursor-1'});}});
  f.page.onLoad(); await tapTab(f.page, 'following');
  assert.equal(f.page.data.followingHasMore, true);
  assert.equal(f.page.data.followingCursor, 'cursor-1');
  await f.page.loadMoreFeed({ currentTarget: { dataset: { feed: 'square' } } });
  await f.page.loadMoreFeed();
  assert.deepEqual(cursors, ['', 'cursor-1']);
  assert.equal(f.page.data.followingPosts[0]._id, row._id);
  const posts = f.page.data.followingPosts;
  f.page.showFeed({ items: [row], hasMore: false, nextCursor: '' }, 'following');
  assert.equal(f.page.data.followingPosts, posts);
});

test('关注列表同步预填当前会话，换账号清空旧动态并丢弃迟到结果', async () => {
  const old = { _id: 'old', content: '旧账号关注内容', author: { accountId: '87654321' } };
  const next = { _id: 'next', content: '新账号关注内容', author: { accountId: '87654320' } };
  let finish;
  const options = { cachedUser: user, cachedFollowing: { items: [old], hasMore: false, nextCursor: '' },
    following: () => new Promise(resolve => { finish = resolve; }) };
  const f = fixture(options); f.page.onLoad(); await f.page.onShow();
  const pending = tapTab(f.page, 'following');
  const finishOld = finish;
  assert.equal(f.page.data.followingPosts[0]._id, old._id);
  options.cachedUser = { ...user, _id: 'bob', accountId: '12345679' };
  options.sessionVersion = 1;
  options.cachedFollowing = null;
  f.page.applyUser(options.cachedUser);
  const refreshed = f.page.loadFeed();
  assert.equal(f.page.data.followingPosts.length, 0);
  finishOld({ items: [old], hasMore: false, nextCursor: '' }); await pending;
  assert.equal(f.page.data.followingPosts.length, 0);
  finish({ items: [next], hasMore: false, nextCursor: '' }); await refreshed;
  assert.equal(f.page.data.followingPosts[0]._id, next._id);
});

test('首页分页只发送新增卡片和旧卡片变化字段，顺序变化后重新对齐', async () => {
  const first = { _id: 'first', content: '已有动态', images: ['cloud://test/photo.jpg'], likeCount: 1 };
  const second = { _id: 'second', content: '下一页动态' };
  const cachedFeed = { items: [first], hasMore: true, nextOffset: 1 };
  const result = { items: [{ ...first, images: [...first.images], likeCount: 2 }, second], hasMore: false, nextOffset: 2 };
  const f = fixture({ cachedFeed, list: () => result });
  f.page.onLoad();
  const existing = f.page.data.posts[0], images = existing.images;
  const updates = [], setData = f.page.setData.bind(f.page);
  f.page.setData = values => { updates.push(values); setData(values); };

  await f.page.loadMoreFeed();
  assert.equal(f.feedRequests[0].offset, 1);
  const listUpdate = updates.find(value => Object.hasOwn(value, 'posts[1]'));
  assert.deepEqual(Object.keys(listUpdate).sort(), ['feedHasMore', 'feedOffset', 'posts[0].likeCount', 'posts[1]']);
  assert.equal(f.page.data.posts[0], existing);
  assert.equal(existing.images, images);
  assert.equal(existing.likeCount, 2);
  assert.equal(f.page.data.posts[1]._id, second._id);
  assert.equal(f.page.data.feedOffset, 2);

  f.page.showFeed({ ...result, items: [second, first] });
  assert.ok(Object.hasOwn(updates.at(-1), 'posts'));
  assert.equal(f.page.data.posts[0]._id, second._id);
  f.page.showFeed({ ...result, items: [second], nextOffset: 1 });
  assert.ok(Object.hasOwn(updates.at(-1), 'posts'));
  assert.equal(f.page.data.posts.length, 1);
});

test('首页头像菜单按真实头像定位，点击立即更新关注并播放动画，不改帖子图片', async () => {
  const id = 'p_' + 'a'.repeat(40), feed = { items: [{ _id: id, content: '动态', images: ['cloud://real/photo.jpg'], author: { nickname: '同学', accountId: '87654321' } }], hasMore: false, nextOffset: 1 };
  const f = fixture({ cachedUser: user, cachedFeed: feed }); f.page.onLoad();
  const posts = f.page.data.posts;
  f.page.selectComponent = selector => selector === '#home-post-' + id ? { getAvatarRect: callback => callback({ left: 8, bottom: 200 }) } : null;
  f.page.openAuthorMenu({ detail: { id } });
  assert.equal(f.page.data.authorMenu.left, 12); assert.equal(f.page.data.authorMenu.top, 206);
  assert.equal(f.page.data.authorMenu.isOwn, false);
  const saving=f.page.selectAuthorAction({ currentTarget: { dataset: { action: 'follow' } } });
  assert.equal(f.page.data.followPreviews[id].followed,true);
  assert.equal(f.page.data.followPreviews[id].phase,'following');
  await saving;
  assert.equal(f.page.data.authorMenu, null); assert.equal(f.page.data.followPreviews[id].followed, true); assert.equal(f.toasts.length, 0);
  f.page.openAuthorMenu({ detail: { id } });
  f.page.selectAuthorAction({ currentTarget: { dataset: { action: 'profile' } } });
  assert.equal(f.page.data.authorMenuExpanded, false);
  assert.ok(f.page.data.authorMenu);
  assert.equal(f.routes.length, 0);
  await Promise.resolve();
  assert.equal(f.requests.length, 0); assert.equal(f.toasts.length, 0);
  assert.equal(f.routes[0], '/pages/profile/index?accountId=87654321'); assert.equal(f.page.data.posts, posts);
});

test('不同作者、关闭或换账号后的迟到头像测量不重开旧菜单', () => {
  const first = 'p_' + 'a'.repeat(40), second = 'p_' + 'b'.repeat(40);
  const options = { cachedUser: user, cachedFeed: { items: [first, second].map(_id => ({ _id, content: '动态', author: { accountId: '87654321' }, isOwn: false })), hasMore: false, nextOffset: 2 } };
  const f = fixture(options); f.page.onLoad(); const callbacks = [];
  f.page.selectComponent = () => ({ getAvatarRect: callback => callbacks.push(callback) });
  f.page.openAuthorMenu({ detail: { id: first } }); f.page.openAuthorMenu({ detail: { id: second } });
  callbacks[1]({ left: 10, bottom: 160 }); callbacks[0]({ left: 10, bottom: 260 });
  assert.equal(f.page.data.authorMenu.id, second); assert.equal(f.page.data.authorMenu.isOwn, false);
  f.page.openAuthorMenu({ detail: { id: first } }); f.page.closeAuthorMenu(); callbacks[2]({ left: 10, bottom: 200 });
  assert.equal(f.page.data.authorMenu, null);
  f.page.openAuthorMenu({ detail: { id: first } }); options.cachedUser = { ...user, _id: 'bob' }; options.sessionVersion = 1;
  f.page.applyUser(options.cachedUser); callbacks[3]({ left: 10, bottom: 200 }); assert.equal(f.page.data.authorMenu, null);
});

test('测量到头像右下边缘后立即展开玻璃菜单，点击外部原路缩回', () => {
  const id = 'p_' + 'b'.repeat(40);
  const cachedFeed = { items: [{ _id: id, author: { accountId: '87654321' } }], hasMore: false, nextOffset: 1 };
  const options = { cachedUser: user, cachedFeed, manualRefreshTimers: true, dockTransparency: 36 };
  const f = fixture(options);
  f.page.onLoad();
  f.page.selectComponent = () => ({ getAvatarRect: callback => callback({ left: 8, top: 605, width: 36, bottom: 641 }) });
  const open = () => f.page.openAuthorMenu({ detail: { id } });
  open();
  const menu = f.page.data.authorMenu;
  const { glassStyle } = require('../miniprogram/utils/dock-transparency');
  assert.equal(menu.glassStyle, glassStyle(36) + ' --dock-material-blur:11.5px;');
  const edgeOffset = 18 * Math.SQRT1_2;
  assert.ok(Math.abs(menu.left + menu.originX - (26 + edgeOffset)) < .001);
  assert.ok(Math.abs(menu.top + menu.originY - (623 + edgeOffset)) < .001);
  assert.ok(Math.abs(menu.startScaleX * menu.width - menu.startScaleY * menu.height) < .001);
  assert.ok(Math.abs(menu.startShiftX + (menu.width / 2 - menu.originX) * menu.startScaleX) < .001);
  assert.ok(Math.abs(menu.startShiftY + (menu.height / 2 - menu.originY) * menu.startScaleY) < .001);
  assert.ok(menu.top < 605);
  assert.equal(f.page.data.authorMenuExpanded, true);
  assert.equal(f.delays.size, 0);
  f.page.dismissAuthorMenu();
  assert.equal(f.page.data.authorMenu, menu);
  assert.equal(f.page.data.authorMenuExpanded, false);
  f.page.dismissAuthorMenu();
  assert.equal(f.delays.size, 1);
  f.runTimer(320);
  assert.equal(f.page.data.authorMenu, null);

  options.dockTransparency = 72;
  options.dockBlur = 12;
  open(); assert.equal(f.page.data.authorMenu.glassStyle, glassStyle(34) + ' --dock-material-blur:12px;'); f.page.dismissAuthorMenu();
  f.runTimer(320);
  assert.equal(f.page.data.authorMenu, null);
  assert.equal(f.delays.size, 0);
  open(); f.page.dismissAuthorMenu();
  assert.equal(f.delays.size, 1);
  assert.ok([...f.delays.values()].includes(320));
  f.page.onHide();
  assert.equal(f.page.data.authorMenu, null);
  assert.equal(f.delays.size, 0);
});

test('点击本人动态头像不测量、不弹菜单、不显示未开放提示', () => {
  const id = 'p_' + 'c'.repeat(40);
  const f = fixture({ cachedUser: user, cachedFeed: { items: [{ _id: id, author: { accountId: user.accountId }, isOwn: true }], hasMore: false, nextOffset: 1 } });
  f.page.onLoad(); f.page.selectComponent = () => { throw new Error('本人头像不应测量菜单位置'); };
  f.page.openAuthorMenu({ detail: { id } });
  assert.equal(f.page.data.authorMenu, null); assert.equal(f.toasts.length, 0); assert.equal(f.routes.length, 0);
});

test('真实关注后两阶段动画；同作者同步，取关取消不写入，确认后恢复加号', async () => {
  const id = 'p_' + 'd'.repeat(40), second = 'p_' + 'e'.repeat(40);
  const feed = { items: [id, second].map(_id => ({ _id, content: '动态', images: ['cloud://real/image.jpg'], author: { accountId: '87654321', nickname: '同学', avatarFileID: 'cloud://real/avatar.jpg' } })), hasMore: false, nextOffset: 2 };
  const f = fixture({ cachedUser: user, cachedFeed: feed, manualRefreshTimers: true }); f.page.onLoad();
  const posts = f.page.data.posts;
  f.page.selectComponent = () => ({ getAvatarRect: callback => callback({ left: 8, bottom: 200 }) });
  const open = () => f.page.openAuthorMenu({ detail: { id } });
  const follow = () => f.page.selectAuthorAction({ currentTarget: { dataset: { action: 'follow' } } });
  open(); await follow();
  assert.ok(f.page.data.authorMenu);
  assert.equal(f.page.data.authorMenuExpanded, false);
  f.runTimer(320); assert.equal(f.page.data.authorMenu, null);
  assert.equal(f.page.data.followPreviews[id].phase, 'following');
  assert.equal(f.page.data.followPreviews[second].followed, true);
  f.runTimer(1250); assert.equal(f.page.data.followPreviews[id].phase, 'followed');
  open(); assert.equal(f.page.data.authorMenu.following, true); await follow();
  await follow(); assert.equal(f.page.data.unfollowTarget, null);
  f.runTimer(320);
  assert.equal(f.page.data.unfollowTarget.nickname, '同学'); assert.equal(f.bar.authBlocked, true);
  f.page.cancelUnfollow(); assert.equal(f.page.data.unfollowClosing, true); f.runTimer(404);
  assert.equal(f.page.data.followPreviews[id].followed, true); assert.equal(f.page.data.unfollowTarget, null);
  open(); await follow(); f.runTimer(320); await f.page.confirmUnfollow();
  assert.equal(f.page.data.followPreviews[id].followed, false); assert.equal(f.page.data.followPreviews[second].followed, false);
  f.runTimer(404); assert.equal(f.page.data.unfollowTarget, null); assert.equal(f.bar.authBlocked, false);
  assert.equal(f.page.data.posts, posts); assert.equal(f.requests.length, 0); assert.equal(f.feedRequests.length, 0); assert.equal(f.routes.length, 0);
});

test('隐藏时结束关注动画并关闭确认，换账号清空显示，旧计时不能串号或重开面板', async () => {
  const id = 'p_' + 'f'.repeat(40), row = { _id: id, content: '动态', author: { accountId: '87654321', nickname: '同学' } };
  const options = { cachedUser: user, cachedFeed: { items: [row], hasMore: false, nextOffset: 1 }, manualRefreshTimers: true };
  const f = fixture(options); f.page.onLoad(); await f.square.setFollow(row.author.accountId, true); f.page.playFollowAnimation(f.page.data.posts[0]);
  f.page.onHide(); assert.equal(f.page.data.followPreviews[id].phase, 'followed');
  assert.equal([...f.delays.values()].includes(1250), false);
  f.page._visible = true; f.page.selectComponent = () => ({ getAvatarRect: callback => callback({ left: 8, bottom: 200 }) });
  f.page.openAuthorMenu({ detail: { id } }); await f.page.selectAuthorAction({ currentTarget: { dataset: { action: 'follow' } } }); f.runTimer(320);
  assert.ok(f.page.data.unfollowTarget);
  options.cachedUser = { ...user, _id: 'bob' }; options.sessionVersion = 1; f.page.applyUser(options.cachedUser);
  assert.equal(f.page.data.unfollowTarget, null); assert.equal(f.page.data.followPreviews[id].followed, false);
  assert.equal(f.page._followPreviewState.size, 0); await f.page.confirmUnfollow(); assert.equal(f.toasts.length, 0);
  f.page.openAuthorMenu({ detail: { id } });
  await f.page.selectAuthorAction({ currentTarget: { dataset: { action: 'profile' } } });
  assert.ok(f.page.data.authorMenu);
  f.page.onHide();
  assert.equal(f.routes.length, 0);
  assert.equal(f.timers.size, 0);
});

test('荟萃计划使用胶囊下方的导航高度，打开时隐藏底栏并在关闭后恢复侧栏', async () => {
  const f = fixture({ cachedUser: user });
  f.page.onLoad(); await f.page.onShow(); f.page.openMenu();
  const markup = fs.readFileSync('miniprogram/pages/home/panel.wxml', 'utf8');
  assert.match(markup, /<membership-sheet[^>]*top="{{navHeight}}"/);
  assert.equal(f.page.data.navHeight, f.page.data.navTop + f.page.data.navButtonHeight + 8);
  f.page.selectMenuItem({ currentTarget: { dataset: { key: 'membership' } } });
  assert.equal(f.page.data.membershipOpen, true);
  assert.equal(f.bar.authBlocked, true);
  f.page.closeMembership();
  assert.equal(f.bar.authBlocked, false);
  assert.equal(f.page.data.menuOpen, true);
});

test('关于小萃AI排在设置前，进入额度页保留菜单直到新页面覆盖', async () => {
  const f = fixture({ cachedUser: user }); f.page.onLoad(); await f.page.onShow(); f.page.openMenu();
  const keys = menuConfig.utilityMenuItems.map(item => item.key); assert.equal(keys.indexOf('xiaocui') + 1, keys.indexOf('settings'));
  f.page.selectMenuItem({ currentTarget: { dataset: { key: 'xiaocui' } } });
  assert.equal(f.routes[0], '/pages/xiaocui-about/index'); assert.equal(f.page.data.menuOpen, true);
  f.page.onHide(); assert.equal(f.page.data.menuOpen, true);
  await f.page.onShow(); assert.equal(f.page.data.menuOpen, true);
});

function fixture(options = {}) {
  let definition;
  const timers = new Map(), delays = new Map(), brandStates = []; let timerId = 0;
  const setTimer = (fn, delay) => {
    const id = ++timerId; timers.set(id, fn); delays.set(id, delay);
    if (!options.manualRefreshTimers && delay !== 400) queueMicrotask(() => { if (timers.has(id)) { timers.delete(id); delays.delete(id); fn(); } });
    return id;
  };
  const clearTimer = id => { timers.delete(id); delays.delete(id); };
  const refreshContext = { module: { exports: {} }, require: () => require('../miniprogram/utils/cui-refresh-drawing'),
    setTimeout: setTimer, clearTimeout: clearTimer, Date: options.Date || Date, wx: {} };
  if (options.nextTick) refreshContext.wx.nextTick = options.nextTick;
  runSource(path.join(__dirname, '../miniprogram/utils/home-refresh.js'), refreshContext);
  const routes = [], navigation = [], toasts = [], modals = [], requests = [], feedRequests = [], bar = {};
  const service = {
    getCachedUser: () => options.cachedUser || null,
    getSessionVersion: () => options.sessionVersion || 0,
    restore: async () => { requests.push('restore'); return options.restore ? options.restore() : { ...user }; },
    login: async () => { requests.push('login'); return options.login ? options.login() : { ...user }; },
    logout: () => requests.push('logout'),
  };
  const relations = new Map(); let relationSession;
  const relation = id => { const key = String(options.sessionVersion || 0); if (relationSession !== key) { relations.clear(); relationSession = key; } return relations.get(id) || { accountId:id, following:false, version:0 }; };
  const square = { cachedFollowState: relation,
    getFollowStates: async ids => ids.map(relation),
    setFollow: async (id, following) => { const old=relation(id); const next={accountId:id,following,version:old.version+1}; relations.set(id,next); return next; },
    cachedFollowingFeed: () => options.cachedFollowing || null,
    listFollowing: async args => options.following ? options.following(args) : {items:[],hasMore:false,nextCursor:''},
    cachedOwnStats: () => options.cachedOwnStats || null,
    getOwnStats: () => options.getOwnStats ? options.getOwnStats() : Promise.resolve({ receivedLikes: 0 }),
    cachedPost: () => null, cachedFeed: () => options.cachedFeed || null, consumePublication: () => false, list: async args => {
    feedRequests.push(args); return options.list ? options.list(args) : { items: [], hasMore: false, nextOffset: 0 };
  } };
  runSource(path.join(__dirname, '../miniprogram/pages/home/panel.js'), {
    Page: value => { definition = value; },
    setTimeout: setTimer, clearTimeout: clearTimer,
    require: name => name.endsWith('/services/publish-queue') ? { onPublished: () => () => {}, isDraftPublishing: () => false } : name.endsWith('/services/stories') ? { cached: () => null, onChange: () => () => {}, list: async () => [] } : name.endsWith('/shell/panel') ? (_, value) => { definition = value; } : name.includes('post-removal-motion') ? require('../miniprogram/utils/post-removal-motion') : name.includes('post-popover') ? require('../miniprogram/utils/post-popover') : name.includes('home-scroll-chrome') ? require('../miniprogram/utils/home-scroll-chrome') : name.includes('tab-page-layout') ? require('../miniprogram/utils/tab-page-layout') : name.includes('home-refresh') ? refreshContext.module.exports : name.includes('post-actions') ? loadPostActions(service, square, { getStorageSync: key => options[key], showToast: args => toasts.push(args.title), navigateTo: args => routes.push(args.url) }) : name.includes('services/square') ? square : name.includes('post-view') ? require('../miniprogram/utils/post-view') : name.includes('account-menu') ? menuConfig : name.includes('user-role') ? { describeUser } : name.endsWith('/campus') ? require('../miniprogram/utils/campus') : service,
    wx: { getWindowInfo: () => ({ statusBarHeight: 44 }), getMenuButtonBoundingClientRect: () => ({ top: 52, height: 32 }), getStorageSync: key => options[key],
      ...(options.nextTick ? { nextTick: options.nextTick } : {}),
      navigateTo: value => { routes.push(value.url); navigation.push(value); }, switchTab: value => routes.push(value.url),
      showToast: value => toasts.push(value.title), showModal: value => modals.push(value) },
  });
  const page = { ...definition, data: structuredClone(definition.data),
    selectComponent: () => ({ setState: state => brandStates.push(state) }),
    setData(value, callback) { applyPageData(this.data, value); if (callback) callback(); }, getShellDock: () => ({ setData: value => Object.assign(bar, value) }) };
  return { page, square, routes, navigation, toasts, modals, requests, feedRequests, bar, timers, delays, brandStates,
    runTimer(delay) { const entry = [...delays].find(([, ms]) => ms === delay); assert.ok(entry, '缺少指定时长计时器：' + delay); const fn = timers.get(entry[0]); clearTimer(entry[0]); fn(); },
  };
}

test('首页引用按钮打开使用底栏玻璃参数的转发选项，关闭后恢复底栏并保留动态', async () => {
  const f = fixture({ cachedUser: user, dockBlur: 11, manualRefreshTimers: true });
  const post = { _id: 'p_' + 'a'.repeat(40), quoteCount: 2 };
  const posts = [post];
  const home = f.page;
  home.data.user = user;
  home.data.posts = posts;
  const target = { dataset: { feed: 'square' } };
  const scroll = scrollTop => home.onHomeFeedScroll({ currentTarget: target, detail: { scrollTop, scrollHeight: 2000 } });
  home.onHomeFeedTouchStart({ currentTarget: target });
  scroll(300);
  assert.equal(home.data.chromeCompact, true);
  assert.equal(f.bar.compact, true);
  home.quotePost({ detail: { id: 'missing' } });
  assert.equal(home.data.quoteOptions, null);

  const event = { detail: { id: post._id } };
  home.quotePost(event);
  assert.equal(home.data.quoteOptions.glassStyle, dockMaterial.glassMaterialStyle(11));
  assert.equal(f.bar.authBlocked, true);
  assert.equal(f.bar.sheetCoversDock, true);
  scroll(280);
  assert.equal(home.data.chromeCompact, true);
  assert.equal(f.bar.compact, true);
  assert.equal(home.data.composerOpen, false);
  assert.equal(post.quoteCount, 2);
  assert.equal(f.feedRequests.length, 0);

  const markup = fs.readFileSync(path.join(__dirname, '../miniprogram/templates/quote-options.wxml'), 'utf8');
  assert.match(markup, /template is="dock-glass-surface" data="{{sheet: true}}"/);
  assert.match(markup, /catchtap="selectQuoteOption"[^>]*><text>引用<\/text>/);
  assert.match(markup, /catchtap="selectRepostOption"[^>]*><text>仅转发<\/text>/);
  assert.match(markup, /disabled="{{quoteOptions.closing \|\| !quoteOptions.canUseMedia}}" catchtap="selectMediaOption"[^>]*><text>使用影音内容<\/text>/);

  home.closeQuoteOptions();
  assert.equal(home.data.quoteOptions.closing, true);
  assert.equal(f.bar.sheetCoversDock, true);
  scroll(260);
  home.quotePost(event);
  assert.equal(home.data.quoteOptions.closing, true);
  await new Promise(resolve => setTimeout(resolve, 240));
  assert.equal(home.data.quoteOptions, null);
  assert.equal(f.bar.authBlocked, false);
  assert.equal(f.bar.sheetCoversDock, false);
  assert.equal(home.data.chromeCompact, true);
  assert.equal(f.bar.compact, true);
  assert.equal(home.data.posts, posts);

  home.quotePost(event);
  const handoff = [];
  home.getShellDock = () => ({ data: f.bar, setData(values) { handoff.push(values); Object.assign(f.bar, values); } });
  home.selectQuoteOption();
  assert.equal(home.data.quoteOptions, null);
  assert.equal(home.data.composerOpen, true);
  assert.equal(home.data.composerQuote._id, post._id);
  assert.equal(f.bar.composerOpen, true);
  assert.equal(f.bar.sheetCoversDock, true);
  assert.ok(handoff.every(patch => patch.sheetCoversDock !== false));
  home.closeComposer({ detail: { published: false } });
  assert.equal(f.bar.sheetCoversDock, false);

  home.quotePost(event);
  home.closeQuoteOptions();
  home.onHide();
  assert.equal(home.data.quoteOptions, null);
  assert.equal(home._quoteOptionsTimer, null);
  assert.equal(f.bar.sheetCoversDock, false);
});

test('首页评论与发布的根层面板遮住同一个底栏，切换状态时仍阻止导航触摸', () => {
  const { page, bar } = fixture({ cachedUser: user });
  page.data.user = user;
  const dockWrites = [];
  page.getShellDock = () => ({ data: bar, setData(values) { dockWrites.push(values); Object.assign(bar, values); } });

  page.openComments({ detail: { id: 'post' } });
  assert.equal(bar.commentsOpen, true);
  assert.equal(bar.sheetCoversDock, true);
  assert.ok(dockWrites.some(patch => patch.commentsOpen && patch.sheetCoversDock));
  page.closeComments();
  assert.equal(bar.commentsOpen, false);
  assert.equal(bar.sheetCoversDock, false);

  page.openComposer();
  assert.equal(bar.composerOpen, true);
  assert.equal(bar.sheetCoversDock, true);
  page.closeComposer({ detail: { published: false } });
  assert.equal(bar.composerOpen, false);
  assert.equal(bar.sheetCoversDock, false);

  page.data.authChecking = true;
  page.syncNavigation();
  assert.equal(bar.authBlocked, true);
  assert.equal(bar.sheetCoversDock, false);

  const markup = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/home/panel.wxml'), 'utf8');
  const portal = markup.match(/<root-portal\b[\s\S]*?<\/root-portal>/)[0];
  for (const sheet of ['<comments-sheet', 'is="quote-options"', '<square-composer']) assert.ok(portal.includes(sheet));
  assert.match(portal, /hidden="{{!shellActive}}"/);
});

test('首页滚动同步收起标题栏和缩小底栏，返回及打开发布恢复，图文列表保持原节点数据', async () => {
  const result = { items: [{ _id: 'p_' + 'a'.repeat(40), content: '真实动态', images: ['cloud://real/photo.jpg'], author: { nickname: '同学' } }], hasMore: false, nextOffset: 1 };
  const f = fixture({ cachedUser: user, cachedFeed: result, list: () => result });
  f.page.onLoad(); await f.page.onShow(); const posts = f.page.data.posts;
  const touch = () => f.page.onHomeFeedTouchStart({ currentTarget: { dataset: { feed: 'square' } } });
  const scroll = top => f.page.onHomeFeedScroll({ currentTarget: { dataset: { feed: 'square' } }, detail: { scrollTop: top, scrollHeight: 2000 } });
  touch(); scroll(5); assert.equal(f.page.data.chromeCompact, true); assert.equal(f.bar.compact, true);
  scroll(40); scroll(36); assert.equal(f.page.data.chromeCompact, false); assert.equal(f.bar.compact, false);
  scroll(50); assert.equal(f.page.data.chromeCompact, true);
  f.page.openComposer(); assert.equal(f.page.data.chromeCompact, false); assert.equal(f.bar.compact, false);
  assert.equal(f.page.data.composerOpen, true);
  f.page.closeComposer({ detail: { published: false } });
  touch(); scroll(60); assert.equal(f.page.data.chromeCompact, true);
  f.page.onHide(); await f.page.onShow();
  assert.equal(f.page.data.chromeCompact, false); assert.equal(f.bar.compact, false);
  assert.equal(f.page.data.posts, posts);
});

test('原生标签切换过程中，首页迟到的导航同步不覆盖目标索引和已恢复的底栏尺寸', () => {
  const f = fixture();
  const bar = { _switching: true, data: { selected: 3, compact: false }, setData(values) { Object.assign(this.data, values); } };
  f.page.getShellDock = () => bar;
  f.page.data.chromeCompact = true; f.page.syncNavigation();
  assert.equal(bar.data.selected, 3); assert.equal(bar.data.compact, false);
});

test('顶部Cui通过原生动画回到当前列表顶部，重复使用保留动态和图片且不查询云端', () => {
  const template = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/home/panel.wxml'), 'utf8');
  assert.match(template, /scroll-into-view="{{topTargets\[tab\.key\]}}" scroll-with-animation\s*\n/);
  const post = { _id: 'normal', content: '图文动态', images: ['cloud://test/photo.jpg'], author: { nickname: '同学' } };
  const f = fixture({ cachedUser: user, cachedFeed: { items: [post], hasMore: false, nextOffset: 1 } });
  f.page.onLoad(); const posts = f.page.data.posts, writes = [], update = f.page.setData.bind(f.page);
  f.page.setData = (value, callback) => { writes.push(value); update(value, callback); };
  f.page.backToFeedTop(); assert.equal(f.page.data.topTargets.square, 'home-square-top'); assert.equal(f.page.data.brandBouncing, true);
  assert.equal(f.timers.size, 1);
  f.page.backToFeedTop(); assert.equal(f.timers.size, 1); // 连点不反复重置正在进行的弹性动画。
  assert.deepEqual(writes.filter(value => Object.hasOwn(value, 'topTargets.square')).map(value => value['topTargets.square']), ['', 'home-square-top', '', 'home-square-top']);
  f.page.finishBrandBounce(); assert.equal(f.page.data.brandBouncing, false); assert.equal(f.timers.size, 0);
  for (const key of ['campus', 'following']) {
    f.page.setData({ activeTab: key }); f.page.backToFeedTop(); assert.equal(f.page.data.topTargets[key], `home-${key}-top`);
  }
  assert.equal(f.page.data.posts, posts); assert.equal(f.page.data.posts[0].images[0], post.images[0]);
  assert.equal(f.feedRequests.length, 0); assert.equal(f.requests.length, 0); f.page.stopBrandBounce();
});

test('顶部Cui不穿透菜单/登录/评论/发布遮罩，切页后不执行迟到回顶或保留动画计时', () => {
  for (const state of [{ menuOpen: true }, { commentPostId: 'post' }, { composerOpen: true }, { authChecking: true }]) {
    const f = fixture(); Object.assign(f.page.data, state); f.page.backToFeedTop();
    assert.equal(f.page.data.brandBouncing, false); assert.equal(f.page.data.topTargets.square, ''); assert.equal(f.timers.size, 0);
  }
  const ticks = [], f = fixture({ nextTick: fn => ticks.push(fn) }); f.page.onLoad();
  f.page.backToFeedTop(); assert.equal(f.timers.size, 1); f.page.onHide();
  for (const tick of ticks) tick();
  assert.equal(f.timers.size, 0); assert.equal(f.page.data.brandBouncing, false); assert.equal(f.page.data.topTargets.square, '');
  f.page.backToFeedTop(); assert.equal(f.timers.size, 0);
});

test('图文动态从菜单进入个人主页再返回保留完整卡片，相同缓存不重复写入列表，更新仍正常同步', async () => {
  const post = { _id: 'p_' + 'a'.repeat(40), content: '图片也有正文', author: { nickname: '真实昵称', accountId: user.accountId },
    images: ['cloud://test.bucket/square-media/alice/post/photo.png'], isOwn: true, likeCount: 1, liked: true };
  const cached = { items: [post], hasMore: false, nextOffset: 1 };
  const f = fixture({ cachedUser: user, cachedFeed: cached, list: () => cached });
  const updates = [], setData = f.page.setData.bind(f.page);
  f.page.setData = values => { updates.push(values); setData(values); };
  f.page.onLoad(); await f.page.onShow();
  const posts = f.page.data.posts;
  const initialWrites = updates.filter(value => Object.hasOwn(value, 'posts')).length;
  for (let i = 0; i < 10; i++) {
    f.page.openMenu(); f.page.openProfile(); f.page.onHide(); f.page.prepareMenuReturn(); await f.page.onShow();
    assert.equal(f.page.data.menuOpen, true);
    assert.equal(f.page.data.posts, posts);
    assert.equal(f.page.data.posts[0].author.nickname, '真实昵称'); assert.equal(f.page.data.posts[0].content, '图片也有正文');
    assert.equal(f.page.data.posts[0].likeCount, 1); assert.equal(f.page.data.posts[0].images.length, 1);
  }
  assert.equal(updates.filter(value => Object.hasOwn(value, 'posts')).length, initialWrites);
  f.page.showFeed({ ...cached, items: [{ ...post, likeCount: 2 }] });
  assert.equal(f.page.data.posts[0].likeCount, 2); assert.equal(f.page.data.posts[0].content, '图片也有正文');
  assert.equal(f.page.data.posts[0].images[0], post.images[0]);
});

test('首页使用已有账号立即开放菜单，后台校验期间不显示等待登录遮罩', async () => {
  let resolve;
  const f = fixture({ cachedUser: user, restore: () => new Promise(done => { resolve = done; }) });
  f.page.onLoad();
  const pending = f.page.onShow();
  f.page.openMenu();
  assert.equal(f.page.data.loading, false);
  assert.equal(f.page.data.menuOpen, true);
  assert.equal(f.page.data.authChecking, false);
  assert.equal(f.bar.authBlocked, false);
  resolve(user);
  await pending;
  assert.equal(f.page.data.menuOpen, true);
});

test('菜单收放及其他页面返回复用已加载头像，不重复写入图片源或重置加载状态', async () => {
  const options = { cachedUser: { ...user } };
  options.restore = () => ({ ...options.cachedUser });
  const f = fixture(options);
  f.page.onLoad();
  f.page.onHomeAvatarLoad({ currentTarget: { dataset: { source: user.avatarFileID } } });
  const avatarWrites = [], setData = f.page.setData.bind(f.page);
  f.page.setData = value => {
    if ('homeAvatarSource' in value || 'homeAvatarReady' in value) avatarWrites.push(value);
    setData(value);
  };
  for (let i = 0; i < 3; i++) {
    await f.page.onShow();
    f.page.openMenu(); f.page.closeMenu();
    f.page.openMenu(); f.page.openProfile(); f.page.onHide();
    await f.page.onShow();
    assert.equal(f.page.data.homeAvatarReady, true);
    assert.equal(f.page.data.homeAvatarSource, user.avatarFileID);
    assert.equal(f.page.data.menuOpen, true);
    f.page.closeMenu();
  }
  assert.equal(avatarWrites.length, 0);
});

test('头像失败不因返回重试闪烁，更新头像或退出时即时切换，旧图片事件不能覆盖新图', async () => {
  const options = { cachedUser: { ...user } };
  options.restore = () => ({ ...options.cachedUser });
  const f = fixture(options); f.page.onLoad();
  f.page.onAvatarError({ currentTarget: { dataset: { source: user.avatarFileID } } });
  await f.page.onShow();
  assert.equal(f.page.data.avatarFailed, true);
  assert.equal(f.page.data.homeAvatarSource, '/images/avatar.png');
  options.cachedUser = { ...user, avatarFileID: 'cloud://real/avatar-new.png' };
  f.page.onHide(); await f.page.onShow();
  assert.equal(f.page.data.homeAvatarSource, options.cachedUser.avatarFileID);
  assert.equal(f.page.data.homeAvatarReady, false);
  assert.equal(f.page.data.avatarFailed, false);
  f.page.onAvatarError({ currentTarget: { dataset: { source: user.avatarFileID } } });
  f.page.onHomeAvatarLoad({ currentTarget: { dataset: { source: user.avatarFileID } } });
  assert.equal(f.page.data.homeAvatarReady, false);
  assert.equal(f.page.data.homeAvatarSource, options.cachedUser.avatarFileID);
  f.page.onHomeAvatarLoad({ currentTarget: { dataset: { source: options.cachedUser.avatarFileID } } });
  assert.equal(f.page.data.homeAvatarReady, true);
  f.page.applyUser(null);
  assert.equal(f.page.data.homeAvatarSource, '/images/avatar.png');
  assert.equal(f.page.data.homeAvatarReady, true);
});

test('首页恢复真实头像及ID，侧栏遮挡时保留当前板块', async () => {
  const f = fixture();
  f.page.onLoad();
  await f.page.onShow();
  assert.equal(f.page.data.navTop, 52);
  assert.equal(f.page.data.navButtonHeight, 32);
  assert.equal(f.page.data.user.avatarFileID, user.avatarFileID);
  assert.equal(f.page.data.user.accountId, user.accountId);
  assert.equal(f.bar.selected, 0);
  assert.equal(f.bar.authBlocked, false);
  assert.equal(f.page.data.followerCount, '—');
  assert.deepEqual(f.page.data.menuItems, menuConfig.menuItems);
  await tapTab(f.page, 'following');
  f.page.openMenu();
  assert.equal(f.page.data.menuOpen, true);
  assert.equal(f.bar.menuOpen, true);
  f.page.selectTab({ currentTarget: { dataset: { key: 'campus' } } });
  assert.equal(f.page.data.activeTab, 'following');
  f.page.closeMenu();
  assert.equal(f.bar.menuOpen, false);
  f.page.selectTab({ currentTarget: { dataset: { key: 'campus' } } });
  assert.equal(f.page.data.activeTab, 'campus');
});

test('首页依次显示广场、校园圈和关注，标签重复点击不打开菜单', async () => {
  const f = fixture();
  await f.page.onShow();
  f.page.onAvatarError();
  assert.equal(f.page.data.avatarFailed, true);
  assert.deepEqual(Array.from(f.page.data.tabs, tab => tab.key), ['square', 'campus', 'following']);
  assert.doesNotMatch(fs.readFileSync('miniprogram/pages/home/panel.wxml', 'utf8'), /tab-dropdown|home-tab-arrow/);
  const calls = f.feedRequests.length;
  await tapTab(f.page, 'following'); await tapTab(f.page, 'following');
  assert.equal(f.page.data.activeTab, 'following');
  await tapTab(f.page, 'campus'); await tapTab(f.page, 'unknown');
  await f.page.refreshFeed(); await f.page.loadMoreFeed();
  assert.equal(f.feedRequests.length, calls);
  assert.equal(f.page.data.activeTab, 'campus');
  await tapTab(f.page, 'square');
  assert.equal(f.page.data.activeTab, 'square');
  f.page.openMenu();
  f.page.onHide();
  assert.equal(f.bar.menuOpen, false);
  await f.page.onShow();
  f.page.openMenu(); f.page.onUnload();
  assert.equal(f.bar.menuOpen, false);
});

test('三个板块往返切换在同一帧提交内容位置与白色胶囊索引，保留已有动态', async () => {
  const feed = { items: [{ _id: 'retained', content: '已有动态', author: { nickname: '同学' } }], hasMore: false, nextOffset: 1 };
  const f = fixture({ cachedFeed: feed, list: () => feed }); f.page.onLoad();
  const changes = [], setData = f.page.setData.bind(f.page);
  f.page.setData = value => { if ('activeTab' in value) changes.push(value); setData(value); };
  for (const key of ['campus', 'following', 'campus', 'square']) {
    await tapTab(f.page, key);
    const state = changes.at(-1);
    assert.equal(state.activeTab, key);
    assert.equal(state.activeTabIndex, ['square', 'campus', 'following'].indexOf(key));
    assert.equal(f.page.data.posts[0]._id, 'retained');
  }
  assert.equal(f.page.data.activeTabIndex, 0);
  assert.equal(changes.length, 4);
  await Promise.resolve();
});

test('首页顶部标签栏采用液态玻璃胶囊组件，支持组件事件切换且不再包含旧蓝条或展开图标', () => {
  const wxml = fs.readFileSync('miniprogram/pages/home/panel.wxml', 'utf8');
  const tabWxml = fs.readFileSync('miniprogram/components/home-glass-tabs/index.wxml', 'utf8');
  const tabWxss = fs.readFileSync('miniprogram/components/home-glass-tabs/index.wxss', 'utf8');
  assert.match(wxml, /<home-glass-tabs[\s\S]*bind:change="selectTab"/);
  assert.doesNotMatch(wxml, /label-indicator|home-tab-icon-slot/);
  assert.match(tabWxml, /id="home-tabs-webgl"[^>]*type="webgl"/);
  assert.match(tabWxss, /\.hgt-root\s*\{[^}]*border-radius:\s*999rpx;/);
  assert.match(tabWxss, /\.has-glass-track \.hgt-pill-fallback::before\s*\{[^}]*background:\s*rgba\(118,118,128,\.14\)/);
  assert.match(tabWxss, /\.hgt-pill-fallback\.is-held::before\s*\{[^}]*inset:\s*-8px -10px;/);
  assert.match(tabWxml, /change:prop="{{drag\.sync}}"[\s\S]*catchtouchmove="{{drag\.move}}"/);
  assert.match(tabWxml, /bindtouchmove="onTabTouchMove"/);
  const f = fixture(); f.page.onLoad();
  f.page.selectTab({ detail: { key: 'following', index: 2, source: 'drag' } });
  assert.equal(f.page.data.activeTab, 'following');
  assert.equal(f.page.data.activeTabIndex, 2);
});

test('认证入口连接原有认证页，未登录头像先弹登录，其他菜单保持占位', async () => {
  const f = fixture({ cachedUser: user });
  await f.page.onShow();
  f.page.openMenu();
  f.page.selectMenuItem({ currentTarget: { dataset: { key: 'certification' } } });
  assert.deepEqual(f.routes, ['/pages/certification/index']);
  assert.equal(f.bar.menuOpen, true);
  f.page.onHide();
  assert.equal(f.page.data.menuOpen, true);
  await f.page.onShow();
  assert.equal(f.bar.menuOpen, true);
  f.page.applyUser({ ...user, role: 'admin' });
  f.page.openMenu();
  f.page.selectMenuItem({ currentTarget: { dataset: { key: 'certification' } } });
  assert.equal(f.routes.length, 1);
  assert.equal(f.toasts.at(-1), '管理员账号无需学生认证');
  f.page.selectMenuItem({ currentTarget: { dataset: { key: 'friends' } } });
  assert.equal(f.toasts.at(-1), '萃友功能将在后续开放');
  const guest = fixture({ restore: () => null });
  await guest.page.onShow();
  guest.page.openMenu();
  assert.equal(guest.page.data.menuOpen, false);
  assert.deepEqual(guest.routes, ['/pages/login/index']);
  guest.page.selectMenuItem({ currentTarget: { dataset: { key: "logout" } } });
  assert.equal(guest.modals.length, 0);
  guest.page.selectMenuItem({ currentTarget: { dataset: { key: 'certification' } } });
  assert.deepEqual(guest.routes, ['/pages/login/index', '/pages/login/index']);
  assert.deepEqual(guest.requests, ['restore']);
});

test('菜单头像与个人资料直接跳转，原生返回保持来源侧栏和底栏展开', async () => {
  const f = fixture({ cachedUser: user });
  await f.page.onShow();
  f.page.openMenu();
  f.page.openProfile();
  assert.deepEqual(f.routes, ['/pages/profile/index']);
  assert.equal(f.page.data.menuOpen, true);
  assert.equal(f.bar.menuOpen, true);
  f.page.onHide();
  assert.equal(f.page.data.menuOpen, true);
  assert.equal(f.bar.menuOpen, true);
  await f.page.onShow();
  assert.equal(f.page.data.menuOpen, true);
  assert.equal(f.page.data.menuInstant, true);
  assert.equal(f.bar.menuOpen, true);
  assert.equal(f.bar.menuInstant, true);
  assert.equal(f.page.data.menuItems[0].key, 'profile');
  f.page.selectMenuItem({ currentTarget: { dataset: { key: 'profile' } } });
  assert.deepEqual(f.routes, ['/pages/profile/index', '/pages/profile/index']);
  assert.equal(f.page.data.menuOpen, true);
  assert.equal(f.bar.menuOpen, true);
});

test('认证页覆盖首页期间可预先恢复菜单与底栏，保留头像且不额外联网或跳页', async () => {
  const f = fixture({ cachedUser: user }); await f.page.onShow();
  f.page.onHomeAvatarLoad({ currentTarget: { dataset: { source: user.avatarFileID } } });
  f.page.openMenu();
  f.page.selectMenuItem({ currentTarget: { dataset: { key: 'certification' } } });
  f.page.onHide(); assert.equal(f.page.data.menuOpen, true);
  const reads = f.feedRequests.length;
  f.page.prepareMenuReturn();
  assert.equal(f.page._visible, false);
  assert.equal(f.page.data.menuOpen, true); assert.equal(f.page.data.menuInstant, true);
  assert.equal(f.bar.menuOpen, true); assert.equal(f.bar.menuInstant, true);
  assert.equal(f.page.data.homeAvatarReady, true);
  assert.equal(f.page.data.homeAvatarSource, user.avatarFileID);
  assert.equal(f.feedRequests.length, reads);
  assert.deepEqual(f.routes, ['/pages/certification/index']);
  await f.page.onShow();
  f.page.closeMenu();
  assert.equal(f.page.data.menuOpen, false); assert.equal(f.page.data.menuInstant, false);
  assert.equal(f.bar.menuOpen, false); assert.equal(f.bar.menuInstant, false);
});

test('校园占位入口不跳转，侧栏跳转期间更换会话返回时不恢复侧栏', async () => {
  const options = { cachedUser: user, restore: () => options.cachedUser };
  const f = fixture(options); await f.page.onShow();
  await tapTab(f.page, 'campus');
  f.page.campusEntry({ currentTarget: { dataset: { label: '二手集市' } } });
  assert.equal(f.routes.length, 0);
  f.page.onHide(); f.page.prepareMenuReturn(); await f.page.onShow();
  assert.equal(f.page.data.menuOpen, false);
  f.page.openMenu(); f.page.openProfile(); f.page.onHide();
  options.sessionVersion = 1;
  f.page.prepareMenuReturn();
  assert.equal(f.bar.menuOpen, false);
  await f.page.onShow();
  assert.equal(f.page.data.menuOpen, false);
});

test('菜单跳转期间阻止重复跳转和收起；跳转失败保留菜单并允许重试', async () => {
  const f = fixture();
  await f.page.onShow();
  f.page.openMenu();
  f.page.openProfile();
  f.page.openProfile();
  f.page.selectMenuItem({ currentTarget: { dataset: { key: 'certification' } } });
  f.page.closeMenu();
  f.page.selectMenuItem({ currentTarget: { dataset: { key: "logout" } } });
  assert.equal(f.routes.length, 1);
  assert.equal(f.page.data.menuOpen, true);
  assert.equal(f.bar.menuOpen, true);
  assert.equal(f.modals.length, 0);
  f.navigation[0].fail();
  assert.equal(f.toasts.at(-1), '个人主页打开失败，请重试');
  assert.equal(f.page.data.menuOpen, true);
  f.page.selectMenuItem({ currentTarget: { dataset: { key: 'certification' } } });
  assert.deepEqual(f.routes, ['/pages/profile/index', '/pages/certification/index']);
  f.navigation[1].fail();
  assert.equal(f.toasts.at(-1), '认证页面打开失败，请重试');
  f.page.closeMenu();
  assert.equal(f.page.data.menuOpen, false);
});

test('未登录点击首页头像直接进入独立登录页，登录成功后留在首页且再次点击才展开菜单', async () => {
  const f = fixture({ restore: () => null });
  await f.page.onShow();
  f.page.openMenu();
  assert.equal(f.page.data.menuOpen, false);
  assert.deepEqual(f.routes, ['/pages/login/index']);
  f.page.onLoginPageSuccess(user);
  assert.equal(f.page.data.user._id, user._id);
  assert.equal(f.page.data.menuOpen, false);
  assert.equal(f.bar.authBlocked, false);
  f.page.openMenu();
  assert.equal(f.page.data.menuOpen, true);
});

test('登录页取消返回后保持首页可浏览，不会误开菜单', async () => {
  const f = fixture({ restore: () => null });
  await f.page.onShow();
  f.page.openMenu();
  assert.deepEqual(f.routes, ['/pages/login/index']);
  f.page.onLoginPageCancel();
  assert.equal(f.bar.authBlocked, false);
  assert.equal(f.page.data.user, null);
  assert.equal(f.page.data.menuOpen, false);
});

test('头像点击等待会话恢复后再决定进入登录页；离开首页后不触发迟到跳转', async () => {
  let resolve;
  const f = fixture({ restore: () => new Promise(done => { resolve = done; }) });
  const pending = f.page.onShow();
  f.page.openMenu();
  assert.equal(f.page.data.authChecking, true);
  assert.equal(f.bar.authBlocked, true);
  resolve(null);
  await pending;
  assert.deepEqual(f.routes, ['/pages/login/index']);
  const g = fixture({ restore: () => new Promise(done => { resolve = done; }) });
  const waiting = g.page.onShow();
  g.page.openMenu(); g.page.onHide(); resolve(null);
  await waiting;
  assert.deepEqual(g.routes, []);
  assert.equal(g.bar.authBlocked, false);
});

test('底栏最右入口为搜索，个人主页保留为独立页面，登录面板及菜单头像使用共享模板', () => {
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '../miniprogram/app.json'), 'utf8'));
  const { routes } = require('../miniprogram/shell/navigation');
  assert.equal(routes.at(-1), '/pages/search/index');
  assert.ok(!routes.includes('/pages/profile/index'));
  assert.ok(config.subpackages.some(pack => pack.root === 'pages/profile' && pack.pages.includes('index')));
  assert.ok(config.pages.includes('pages/search/index'));
  const profile = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/profile/index.wxml'), 'utf8');
  assert.doesNotMatch(profile, /has-tab-bar/);
  assert.match(profile, /bind:activate="backToHome"/);
});

test('离开首页后的迟到恢复不覆盖新页面，首次头像加载过程中打开菜单不会突然关闭', async () => {
  let resolve;
  const f = fixture({ restore: () => new Promise(done => { resolve = done; }) });
  const pending = f.page.onShow();
  f.page.openMenu();
  resolve(user);
  await pending;
  assert.equal(f.page.data.menuOpen, true);
  assert.equal(f.page.data.user._id, user._id);
  let finish;
  const g = fixture({ restore: () => new Promise(done => { finish = done; }) });
  const waiting = g.page.onShow();
  g.page.onHide();
  finish(user);
  await waiting;
  assert.equal(g.page.data.user, null);
  assert.equal(g.bar.menuOpen, false);
});

test('首页读取失败不会展示旧账号，重新进入后可恢复真实资料', async () => {
  let fail = false;
  const f = fixture({ restore: () => { if (fail) throw new Error('连接失败'); return user; } });
  await f.page.onShow();
  f.page.onHide(); fail = true;
  await f.page.onShow();
  assert.equal(f.page.data.user, null);
  assert.equal(f.page.data.accountHint, '账号信息暂不可用');
  assert.equal(f.page.data.loading, false);
  f.page.onHide(); fail = false;
  await f.page.onShow();
  assert.equal(f.page.data.user._id, user._id);
  assert.equal(f.page.data.error, '');
});

test('首页Cui起伏等待真实刷新，不清空已有动态，重复下拉合并请求，成功后收起', async () => {
  let finish;
  const old = { _id: 'old', content: '已有动态', author: { nickname: '同学' } };
  const f = fixture({ cachedFeed: { items: [old], hasMore: false, nextOffset: 1 }, list: () => new Promise(resolve => { finish = resolve; }) });
  f.page.onLoad();
  const refreshing = f.page.refreshFeed();
  assert.equal(f.page.data.pullRefreshing, true); assert.equal(f.page.data.posts[0].content, old.content);
  assert.equal(f.feedRequests[0].force, true);
  assert.equal(f.page.refreshFeed(), refreshing); assert.equal(f.feedRequests.length, 1);
  finish({ items: [{ ...old, content: '最新动态' }], hasMore: false, nextOffset: 1 });
  await refreshing;
  assert.equal(f.page.data.posts[0].content, '最新动态'); assert.equal(f.page.data.pullRefreshing, false);
  assert.equal(f.page._pullRefresh, null);
});

test('已有主动刷新请求时Cui起伏等待同一请求；失败保留内容并收起，离开后不干扰新刷新', async () => {
  let fail;
  const f = fixture({ list: () => new Promise((resolve, reject) => { fail = reject; }) });
  f.page.data.posts = [{ _id: 'old', content: '已有内容', author: {} }];
  const existing = f.page.loadFeed(true);
  const refreshing = f.page.refreshFeed();
  assert.equal(f.feedRequests.length, 1); assert.equal(f.page.data.pullRefreshing, true);
  fail(new Error('网络失败')); await existing; await refreshing;
  assert.equal(f.page.data.posts[0].content, '已有内容'); assert.equal(f.page.data.feedError, '网络失败');
  assert.equal(f.page.data.pullRefreshing, false);
  let finish;
  const g = fixture({ list: () => new Promise(resolve => { finish = resolve; }) });
  const stale = g.page.refreshFeed(); g.page.onHide();
  assert.equal(g.page.data.pullRefreshing, false);
  finish({ items: [], hasMore: false, nextOffset: 0 }); await stale;
  assert.equal(g.page.data.pullRefreshing, false);
});

test('分页中的下拉在分页结束后刷新首屏；菜单、登录面板和占位板块不触发刷新', async () => {
  let finish;
  const f = fixture({ list: args => args.offset ? new Promise(resolve => { finish = resolve; }) : { items: [], hasMore: false, nextOffset: 0 } });
  f.page.data.feedOffset = 20;
  const more = f.page.loadFeed(false, true), refreshing = f.page.refreshFeed();
  assert.equal(f.feedRequests.length, 1);
  finish({ items: [], hasMore: false, nextOffset: 20 }); await more; await refreshing;
  assert.equal(f.feedRequests.length, 2); assert.equal(f.feedRequests[1].force, true); assert.equal(f.feedRequests[1].offset, 0);
  for (const state of [{ menuOpen: true }, { activeTab: 'following' }, { commentPostId: 'open' }]) {
    const g = fixture(); Object.assign(g.page.data, state); await g.page.refreshFeed();
    assert.equal(g.page.data.pullRefreshing, false); assert.equal(g.feedRequests.length, 0);
  }
});

test('内容区触底继续分页，刷新或弹层期间不并发触发分页', async () => {
  const f = fixture();
  f.page.data.feedHasMore = true; f.page.data.feedOffset = 20;
  await f.page.loadMoreFeed();
  assert.equal(f.feedRequests[0].offset, 20);
  for (const state of [{ menuOpen: true }, { pullRefreshing: true }, { commentPostId: 'open' }]) {
    const g = fixture(); Object.assign(g.page.data, { feedHasMore: true, feedOffset: 20 }, state);
    await g.page.loadMoreFeed(); assert.equal(g.feedRequests.length, 0);
  }
});

test('原生相册、拍照及预览往返保留评论组件；普通离开仍关闭面板', async () => {
  const f = fixture({ cachedUser: user }); f.page.onLoad(); await f.page.onShow();
  let mediaActive = true;
  f.page.selectComponent = selector => selector === '#active-comments' ? { isNativeMediaActive: () => mediaActive } : null;
  f.page.openComments({ detail: { id: 'post' } }); f.page.onHide();
  assert.equal(f.page.data.commentPostId, 'post');
  mediaActive = false; await f.page.onShow(); assert.equal(f.page.data.commentPostId, 'post'); assert.equal(f.bar.commentsOpen, true);
  f.page.onHide(); assert.equal(f.page.data.commentPostId, '');
});

test('评论面板打开时隐藏底栏，关闭、离开及重新进入首页后恢复底栏', () => {
  const f = fixture();
  f.page.openComments({ detail: { id: 'post' } });
  assert.equal(f.page.data.commentPostId, 'post'); assert.equal(f.bar.commentsOpen, true);
  f.page.syncNavigation(); assert.equal(f.bar.commentsOpen, true);
  f.page.closeComments(); assert.equal(f.bar.commentsOpen, false);
  f.page.openComments({ detail: { id: 'post' } }); f.page.onHide();
  assert.equal(f.page.data.commentPostId, ''); assert.equal(f.bar.commentsOpen, false);
  f.page.syncNavigation(); assert.equal(f.bar.commentsOpen, false);
});

test('旧分享参数不再插入指定动态，首页正常显示广场列表', () => {
  const normal = { _id: 'normal', content: '正常广场动态', author: { nickname: '同学' } };
  const f = fixture({ cachedFeed: { items: [normal], hasMore: false, nextOffset: 1 } });
  f.page.onLoad({ postId: 'p_' + 'a'.repeat(40) });
  assert.equal(f.page.data.posts.length, 1); assert.equal(f.page.data.posts[0]._id, normal._id);
  assert.equal(f.page.loadSharedPost, undefined); assert.equal(f.page.onShareAppMessage, undefined);
});

test('首页发布在原位打开面板，不跳转路由；取消后恢复操作并保留原列表', () => {
  const normal = { _id: 'normal', content: '原列表内容', author: { nickname: '同学' } };
  const f = fixture({ cachedUser: user, cachedFeed: { items: [normal], hasMore: false, nextOffset: 1 } });
  f.page.onLoad(); f.page.openComposer();
  assert.equal(f.page.data.composerOpen, true); assert.equal(f.routes.length, 0);
  assert.equal(f.bar.composerOpen, true);
  assert.equal(f.page.interactionBlocked(), true);
  f.page.openMenu(); assert.equal(f.page.data.menuOpen, false);
  f.page.openComposer(); assert.equal(f.routes.length, 0);
  f.page.closeComposer({ detail: { published: false } });
  assert.equal(f.page.data.composerOpen, false); assert.equal(f.page.interactionBlocked(), false);
  assert.equal(f.bar.composerOpen, false);
  assert.equal(f.page.data.posts[0]._id, normal._id); assert.equal(f.feedRequests.length, 0);
});

test('首页发布面板保留后台草稿时释放底栏标记，返回后恢复遮挡状态', async () => {
  const f = fixture({ cachedUser: user }); f.page.onLoad(); f.page.openComposer();
  assert.equal(f.bar.composerOpen, true);
  f.page.onHide(); assert.equal(f.bar.composerOpen, false);
  assert.equal(f.page.data.composerOpen, true);
  await f.page.onShow(); assert.equal(f.bar.composerOpen, true);
  f.page.closeComposer({ detail: { published: false } }); assert.equal(f.bar.composerOpen, false);
});

test('发布时账号失效关闭面板，同时清理底栏发布遮挡标记', () => {
  const f = fixture({ cachedUser: user }); f.page.onLoad(); f.page.openComposer();
  assert.equal(f.bar.composerOpen, true);
  f.page.applyUser(null);
  assert.equal(f.page.data.composerOpen, false); assert.equal(f.bar.composerOpen, false);
});


test('侧栏获赞先展示缓存，后台更新只写统计；失败及切换账号不显示假零或旧账号数据', async () => {
  let finish, fail = false;
  const options = { cachedUser: user, cachedOwnStats: { receivedLikes: 27 }, getOwnStats: () => fail ? Promise.reject(new Error('offline')) : new Promise(resolve => { finish = resolve; }) };
  const f = fixture(options); f.page.onLoad();
  assert.equal(f.page.data.menuLikeCount, 27);
  f.page.openMenu(); const rows = f.page.data.posts, avatar = f.page.data.homeAvatarSource;
  finish({ receivedLikes: 35 }); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.page.data.menuLikeCount, 35); assert.equal(f.page.data.posts, rows); assert.equal(f.page.data.homeAvatarSource, avatar);
  options.cachedOwnStats = { receivedLikes: 35 }; fail = true;
  f.page.closeMenu(); f.page.openMenu(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.page.data.menuLikeCount, 35);
  fail = false; f.page.closeMenu(); f.page.openMenu();
  options.cachedUser = { ...user, _id: 'bob' }; options.cachedOwnStats = null; options.sessionVersion = 1;
  f.page.applyUser(options.cachedUser); finish({ receivedLikes: 999 }); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.page.data.menuLikeCount, '—');
});
