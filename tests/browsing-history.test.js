const { runSource } = require('./helpers/vm-source');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const history = require('../miniprogram/pages/history/browsing-history');
const { accountMenuRoutes } = require('../miniprogram/utils/account-menu');
const { fixture } = require('./helpers/certification-fixture');
const { applyPageData } = require('./helpers/post-actions-fixture');

const postId = value => 'p_' + value.toString(16).padStart(40, '0');

function deviceStorage() {
  const values = new Map();
  return { getStorageSync: key => values.get(key), setStorageSync: (key, value) => values.set(key, value) };
}

test('浏览记录只保存当前账号的有效ID，重新访问后移动到最前', () => {
  const storage = deviceStorage();
  history.record('alice', 'visited', postId(1), storage);
  history.record('alice', 'visited', postId(2), storage);
  history.record('alice', 'visited', postId(1), storage);
  history.record('alice', 'people', '12345678', storage);
  history.record('bob', 'visited', postId(3), storage);
  assert.equal(history.record('', 'visited', postId(4), storage), false);
  assert.equal(history.record('alice', 'people', 'invalid', storage), false);
  assert.deepEqual(history.read('alice', 'visited', storage), [postId(1), postId(2)]);
  assert.deepEqual(history.read('alice', 'people', storage), ['12345678']);
  assert.deepEqual(history.read('bob', 'visited', storage), [postId(3)]);
  assert.deepEqual(history.read('bob', 'people', storage), []);
});

test('侧栏打开历史时保留该账号原有展开状态', () => {
  let route;
  const api = { navigateTo: ({ url }) => { route = url; } }, user = { _id: 'alice' };
  const page = { ...accountMenuRoutes(api, { getSessionVersion: () => 1 }), data: { user, menuOpen: true },
    interactionBlocked: () => false };
  page.selectMenuItem({ currentTarget: { dataset: { key: 'history' } } });
  assert.equal(route, '/pages/history/index');
  assert.equal(page.data.menuOpen, true);
  assert.equal(page.canRestoreMenu(user), true);
  assert.equal(page.canRestoreMenu({ _id: 'bob' }), false);
});

test('喜欢列表绑定真实会话，按点赞时间倒序排列并跳过失效和拉黑动态继续分页', async () => {
  const f = fixture();
  const alice = await f.login(), bob = await f.login(f.bob), blocked = await f.login(f.admin);
  const add = (number, authorId, status = 'published') => {
    const _id = postId(number);
    f.squarePosts.set(_id, { _id, authorId, scope: 'square', status, content: '一条动态', createdAt: new Date(number * 1000) });
    return _id;
  };
  const interact = (post, user, active = true, kind = 'like', likedAt = 0) => {
    f.squareInteractions.set(post + user._id + kind, { userId: user._id, postId: post, kind, active, ...(likedAt ? { likedAt } : {}) });
  };
  interact(add(1, bob._id, 'deleted'), alice, true, 'like', 30000);
  interact(add(2, blocked._id), alice, true, 'like', 29000);
  // 故意让发布更早的动态有更晚的点赞时间，验证按点赞时间而非发布时间排序。
  for (let index = 3; index <= 22; index++) interact(add(index, bob._id), alice, true, 'like', (25 - index) * 1000);
  interact(add(23, bob._id), alice, false, 'like', 40000);
  interact(add(24, bob._id), alice, true, 'bookmark', 50000);
  interact(add(25, alice._id), bob, true, 'like', 10000);
  assert.equal((await f.handle({ action: 'setSquareBlock', accountId: blocked.accountId, blocked: true }, f.alice)).success, true);
  const first = await f.handle({ action: 'listSquareLikedPosts', userId: bob._id }, f.alice);
  assert.equal(first.success, true, first.message);
  assert.deepEqual(first.square.items.map(row => row._id), Array.from({ length: 18 }, (_, index) => postId(index + 3)));
  assert.equal(first.square.hasMore, true);
  assert.equal(first.square.nextCursor, '20');
  const second = await f.handle({ action: 'listSquareLikedPosts', cursor: first.square.nextCursor }, f.alice);
  assert.deepEqual(second.square.items.map(row => row._id), [postId(21), postId(22)]);
  assert.equal(second.square.hasMore, false);
  const bobsLikes = await f.handle({ action: 'listSquareLikedPosts' }, f.bob);
  assert.deepEqual(bobsLikes.square.items.map(row => row._id), [postId(25)]);
  const guest = await f.handle({ action: 'listSquareLikedPosts' }, { openid: 'unregistered', env: 'test' });
  assert.equal(guest.code, 'NOT_REGISTERED');
  const invalid = await f.handle({ action: 'listSquareLikedPosts', cursor: { postId: postId(20) } }, f.alice);
  assert.equal(invalid.code, 'INVALID_POST');
});

test('书签独立保存，只返回本人可见动态，游标在移除首条后仍继续分页', async () => {
  const f = fixture();
  const alice = await f.login(), bob = await f.login(f.bob);
  const bookmark = (id, active = true, identity = f.alice) =>
    f.handle({ action: 'setSquareReaction', postId: id, kind: 'bookmark', active }, identity);
  for (let i = 1; i <= 22; i++) {
    const id = postId(i);
    f.squarePosts.set(id, { _id: id, authorId: bob._id, scope: 'square', status: 'published', content: '动态', likeCount: 7 });
    const response = await bookmark(id);
    assert.equal(response.success, true, response.message);
    assert.equal(response.square.post.bookmarked, true);
    assert.equal(response.square.post.bookmarkCount, 1);
    assert.equal(response.square.post.likeCount, 7);
  }
  const list = (cursor, identity = f.alice) => f.handle({ action: 'listSquareBookmarkedPosts', cursor, userId: alice._id }, identity);
  const first = await list('');
  assert.equal(first.success, true, first.message);
  assert.equal(first.square.items.length, 20);
  assert.ok(first.square.hasMore);
  const id = first.square.items[0]._id;
  const saved = (await bookmark(id)).square.post;
  assert.equal(saved.bookmarkSortKey, first.square.items[0].bookmarkSortKey);
  const bobView = (await f.handle({ action: 'getSquarePost', postId: id, personalize: true }, f.bob)).square.post;
  assert.equal(bobView.bookmarked, false);
  assert.equal(bobView.bookmarkCount, 1);
  assert.equal((await bookmark(id, false)).square.post.bookmarkCount, 0);
  const second = await list(first.square.nextCursor);
  assert.equal(second.square.items.length, 2);
  assert.ok(second.square.items.every(row => !first.square.items.some(firstRow => firstRow._id === row._id)));
  assert.deepEqual((await list('', f.bob)).square.items, []);
  assert.equal((await list('bad')).code, 'INVALID_POST');
  f.squarePosts.get(second.square.items[0]._id).status = 'deleted';
  assert.equal((await list(first.square.nextCursor)).square.items.length, 1);
});

function historyPage({ storage = deviceStorage(), detail = async id => ({ _id: id, content: '一条动态' }),
  profile = async id => ({ accountId: id, nickname: '同学' }), listLikedPosts = async () => ({ items: [], hasMore: false }),
  listBookmarkedPosts = async () => ({ items: [], hasMore: false }), listBookmarkFolders,
  viewer = { _id: 'alice' } } = {}) {
  let definition, account = viewer, now = 0;
  const calls = [], timers = new Map();
  const source = { prepareMenuReturn: () => calls.push('prepare') };
  const users = { getCachedUser: () => account, searchSessionKey: () => account?._id || 'guest', getCachedPublicProfile: () => null,
    getPublicProfile: profile };
  const square = { detail, listLikedPosts, listBookmarkedPosts, listBookmarkFolders, cachedPost: () => null, visiblePosts: rows => rows, isBlocked: () => false };
  const actions = Object.fromEntries(['closeComments', 'closePostPopover', 'clearQuoteOptions', 'closeUnfollowPrompt', 'startPostUpdates', 'stopPostUpdates', 'commentsUsingNativeMedia'].map(key => [key, () => {}]));
  actions.openPost = event => calls.push(event.detail.id);
  const mods = { navigation: require('../miniprogram/shell/navigation'), user: users, square, 'browsing-history': history,
    'post-actions': actions, 'login-gate': {}, 'post-view': require('../miniprogram/utils/post-view'),
    'post-image-layout': require('../miniprogram/utils/post-image-layout'), 'history-card': require('../miniprogram/utils/history-card'), 'label-indicator': require('../miniprogram/utils/label-indicator'),
    'dock-transparency': require('../miniprogram/utils/dock-transparency'), 'user-role': require('../miniprogram/utils/user-role') };
  runSource('miniprogram/pages/history/index.js', {
    Page(value) { definition = value; },
    require(name) { return mods[name.split('/').pop()]; },
    getCurrentPages: () => [source, page],
    wx: { ...storage, nextTick: fn => fn(), navigateBack: () => calls.push('back'),
      hideKeyboard: () => calls.push('hide-keyboard') },
    Date: { now: () => now },
    setTimeout(fn, delay) { timers.set(fn, now + delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  const page = { ...definition, data: structuredClone(definition.data), setData(values, done) { applyPageData(this.data, values); done?.(); } };
  page.onLoad();
  return { page, calls, storage, switchAccount(id) { account = { _id: id }; },
    advance(ms) {
      now += ms;
      for (const [fn, due] of timers) if (due <= now) { timers.delete(fn); fn(); }
    } };
}

test('历史页拒绝换账号后的迟到结果，返回前准备显示侧栏', async () => {
  let resolve;
  const { page, calls, storage, switchAccount } = historyPage({ detail: () => new Promise(settle => { resolve = settle; }) });
  history.record('alice', 'visited', postId(1), storage);
  const first = page.onShow();
  await Promise.resolve();
  switchAccount('bob');
  await page.onShow();
  resolve({ _id: postId(1), content: 'Alice已浏览' });
  await first;
  assert.equal(page.data.user._id, 'bob');
  assert.equal(page.data.visitedColumns.flatMap(column => column.cards).length, 0);
  page.back();
  assert.deepEqual(calls, ['prepare', 'back']);
});

const cardEvent = id => ({ currentTarget: { dataset: { id } } });
const visibleIds = page => Array.from(page.data.visitedColumns.flatMap(column => column.cards.map(card => card._id)));

test('历史页按板块展示浏览和喜欢记录，切换板块时隔离收藏夹请求', async () => {
  const folders = [];
  let finishCampus;
  const likes = [];
  const detailRequests = [];
  const squarePost = { _id: postId(1), scope: 'square', content: '广场动态', liked: true };
  const campusPost = { _id: postId(2), scope: 'campus', content: '校园动态', liked: true };
  const { page, storage } = historyPage({
    viewer: { _id: 'alice', role: 'student', certificationStatus: 'approved', schoolId: 'school-a' },
    detail: async (id, _force, campus = false) => {
      detailRequests.push([id, campus]);
      return campus ? campusPost : squarePost;
    },
    listLikedPosts: async ({ schoolId }) => {
      likes.push(schoolId);
      return { items: [schoolId ? campusPost : squarePost], hasMore: false };
    },
    listBookmarkFolders: ({ schoolId }) => {
      folders.push(schoolId);
      if (schoolId) return new Promise(resolve => { finishCampus = resolve; });
      return Promise.resolve({ folders: [{ id: 'default' }] });
    },
  });
  page.createSelectorQuery = () => ({
    select() { return this; }, boundingClientRect() { return this; },
    exec(done) { done([{ left: 30, width: 60, top: 45, bottom: 80 }, { left: 44, width: 34, top: 52.5, bottom: 72.5 }]); },
  });
  let choose;
  page.openPostPopover = (_, options, __, menu) => {
    assert.equal(options.map(option => option.key).join(','), 'square,campus');
    assert.equal(menu.placement.labelTop, 52.5);
    assert.equal(menu.selectedKey, page.data.historyScopes[page.data.tabs[page.data.tabIndex].key]);
    return new Promise(resolve => { choose = resolve; });
  };
  const tab = index => page.selectTab({ currentTarget: { dataset: { index } } });
  async function pick(index, scope) {
    const opening = tab(index);
    await Promise.resolve();
    choose(scope);
    return opening;
  }
  history.record('alice', 'visited', squarePost._id, storage);
  history.record('alice', 'visited', campusPost._id, storage, 'school-a');
  history.record('alice', 'visited', postId(3), storage, 'school-b');
  await page.onShow();
  assert.deepEqual(visibleIds(page), [squarePost._id]);
  await pick(0, 'campus');
  assert.equal(page.data.historyScopes.visited, 'campus');
  assert.deepEqual(visibleIds(page), [campusPost._id]);
  assert.deepEqual(detailRequests, [[squarePost._id, false], [campusPost._id, true]]);
  assert.equal(page.canManageVisits(), true);
  await tab(3);
  assert.deepEqual(Array.from(page.data.posts, row => row._id), [squarePost._id]);
  await pick(3, 'campus');
  assert.deepEqual(likes, [undefined, 'school-a']);
  assert.deepEqual(Array.from(page.data.posts, row => row._id), [campusPost._id]);
  await tab(2);
  const campus = pick(2, 'campus');
  await new Promise(setImmediate);
  assert.deepEqual(folders, [undefined, 'school-a']);
  await pick(2, 'square');
  finishCampus({ folders: [{ id: 'campus-default' }] });
  await campus;
  assert.equal(page.data.bookmarkFolders[0].id, 'default');
  assert.equal(page.data.historyScopes.likes, 'campus');
});

test('长按历史菜单可移除单条，批量模式支持全选、反选单张并只删除本机动态历史', async () => {
  const { page, calls, storage, advance } = historyPage();
  const first = postId(3), second = postId(2), third = postId(1);
  for (const id of [third, second, first]) history.record('alice', 'visited', id, storage);
  history.record('alice', 'people', '12345678', storage);
  history.record('bob', 'visited', first, storage);
  await page.onShow();
  page.openVisited(cardEvent(first));
  assert.deepEqual(calls, []);
  advance(254);
  assert.deepEqual(calls, [first]);
  page.openVisitMenu(cardEvent(first));
  assert.equal(page.data.visitMenuId, first);
  assert.equal(page.data.visitActionDialog.id, first);
  page.openVisited(cardEvent(first));
  assert.deepEqual(calls, [first]);
  page.chooseVisitDelete();
  assert.equal(page.data.visitActionDialog.closing, true);
  advance(404);
  assert.equal(page.data.visitMenuId, '');
  assert.deepEqual(history.read('alice', 'visited', storage), [second, third]);
  assert.equal(visibleIds(page).includes(first), false);

  page.openVisitMenu(cardEvent(second));
  page.chooseVisitManage();
  advance(404);
  page.selectAllVisits();
  assert.equal(page.data.allVisitsSelected, true);
  page.openVisited(cardEvent(third));
  assert.equal(page.data.allVisitsSelected, false);
  assert.equal(page.data.selectedVisitCount, 1);
  page.deleteSelectedVisits();
  assert.equal(page.data.managingVisits, false);
  assert.deepEqual(visibleIds(page), [third]);
  assert.deepEqual(history.read('alice', 'visited', storage), [third]);
  assert.deepEqual(history.read('alice', 'people', storage), ['12345678']);
  assert.deepEqual(history.read('bob', 'visited', storage), [first]);
});

test('全选覆盖尚未加载的记录，迟到的分页不会恢复已移除的卡片', async () => {
  const pending = [];
  let defer = false;
  const { page, advance, storage } = historyPage({ detail: id => {
    const row = { _id: id, content: '一条动态' };
    return defer ? new Promise(resolve => pending.push(() => resolve(row))) : Promise.resolve(row);
  } });
  const ids = Array.from({ length: 14 }, (_, index) => postId(index + 1));
  for (const id of ids) history.record('alice', 'visited', id, storage);
  await page.onShow();
  assert.equal(visibleIds(page).length, 12);
  defer = true;
  const append = page.loadMore({ currentTarget: { dataset: { kind: 'visited' } } });
  await Promise.resolve();
  assert.equal(pending.length, 2);
  page.openVisitMenu(cardEvent(ids.at(-1)));
  page.chooseVisitManage();
  advance(404);
  page.selectAllVisits();
  assert.equal(page.data.selectedVisitCount, 14);
  page.deleteSelectedVisits();
  pending.forEach(resolve => resolve());
  await append;
  assert.deepEqual(visibleIds(page), []);
  assert.deepEqual(history.read('alice', 'visited', storage), []);
  assert.equal(page.data.state.visited.more, false);
});

test('快速轻点会等卡片压到底才导航，页面隐藏取消等待中的导航', async () => {
  const { page, calls, storage, advance } = historyPage();
  const id = postId(1);
  history.record('alice', 'visited', id, storage);
  await page.onShow();
  const event = cardEvent(id);
  page.startVisitPress({ ...event, touches: [{}] });
  advance(30);
  page.openVisited(event);
  page.openVisited(event);
  advance(223);
  assert.equal(page.data.visitPressId, id);
  assert.deepEqual(calls, []);
  advance(1);
  assert.deepEqual(calls, [id]);
  page.openVisited(event);
  page.onHide();
  advance(300);
  assert.deepEqual(calls, [id]);
});

test('浏览记录存储成功后保留离场卡片，补位动画结束才卸载节点', async () => {
  const { page, storage } = historyPage();
  const departing = postId(2), staying = postId(1);
  for (const id of [staying, departing]) history.record('alice', 'visited', id, storage);
  await page.onShow();
  page.createSelectorQuery = () => ({
    selectAll() { return this; }, fields() { return this; },
    exec(done) { done([[{ dataset: { slot: departing }, height: 140 }, { dataset: { slot: staying }, height: 160 }]]); },
  });
  page.removeVisits([departing]);
  assert.deepEqual(history.read('alice', 'visited', storage), [staying]);
  assert.equal(page.data.visitRemovalHeights[departing], 140);
  assert.deepEqual(visibleIds(page), [departing, staying]);
  page.visitRemovalEnded({ target: { dataset: {} }, currentTarget: { dataset: { slot: departing } } });
  assert.deepEqual(visibleIds(page), [departing, staying]);
  page.visitRemovalEnded({ target: { dataset: { slot: departing } }, currentTarget: { dataset: { slot: departing } } });
  assert.deepEqual(visibleIds(page), [staying]);
});

test('底部搜索框随标签切换并继续分页，清空后恢复完整记录', async () => {
  const first = postId(1), liked = postId(31), unrelated = postId(30), saved = postId(32);
  const { page, storage, advance } = historyPage({
    detail: async id => ({ _id: id, content: id === first ? '松树' : '其他动态' }),
    profile: async accountId => ({ accountId, nickname: '小松树' }),
    listLikedPosts: async ({ cursor }) => cursor ? { items: [{ _id: liked, content: '松树', liked: true }], hasMore: false } :
      { items: [{ _id: unrelated, content: '其他动态', liked: true }], hasMore: true, nextCursor: 'next' },
    listBookmarkedPosts: async () => ({ items: [{ _id: saved, content: '松树书签', bookmarked: true }], hasMore: false }),
  });
  for (let i = 1; i <= 14; i++) history.record('alice', 'visited', postId(i), storage);
  history.record('alice', 'people', '12345678', storage);
  await page.onShow();
  assert.equal(visibleIds(page).includes(first), false);
  page.inputHistorySearch({ detail: { value: ' 松树 ' } });
  assert.equal(page.data.searchQuery, ' 松树 ');
  advance(220);
  await page._searchRun?.promise;
  assert.deepEqual(visibleIds(page), [first]);
  await page.selectTab({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(page.data.people[0].accountId, '12345678');
  await page.selectTab({ currentTarget: { dataset: { index: 2 } } });
  assert.deepEqual(Array.from(page.data.tabs, tab => tab.label), ['动态', '用户', '书签', '喜欢']);
  assert.deepEqual(Array.from(page.data.bookmarks, row => row._id), [saved]);
  await page.selectTab({ currentTarget: { dataset: { index: 3 } } });
  assert.equal(page.data.searchQuery, ' 松树 ');
  assert.equal(page.data.searchKeyword, '松树');
  assert.deepEqual(Array.from(page.data.posts, row => row._id), [liked]);
  page.clearHistorySearch();
  assert.equal(page.data.searchQuery, '');
  assert.equal(page.data.searchKeyword, '');
  assert.deepEqual(Array.from(page.data.posts, row => row._id), [unrelated, liked]);
});

test('搜索结果从左列重新排布，清空搜索恢复完整列表的顺序', async () => {
  const newest = postId(4), right = postId(3), older = postId(1);
  const { page, storage } = historyPage({
    detail: async id => ({ _id: id, content: id === right ? '单条 多条' : id === older ? '多条' : '其他' }),
  });
  for (let i = 1; i <= 4; i++) history.record('alice', 'visited', postId(i), storage);
  await page.onShow();
  assert.equal(page.data.visitedColumns[1].cards[0]._id, right);
  await page.confirmHistorySearch({ detail: { value: '单条' } });
  assert.equal(page.data.visitedColumns[0].cards[0]._id, right);
  assert.equal(page.data.visitedColumns[1].cards.length, 0);
  await page.confirmHistorySearch({ detail: { value: '多条' } });
  assert.equal(page.data.visitedColumns[0].cards[0]._id, right);
  assert.equal(page.data.visitedColumns[1].cards[0]._id, older);
  page.clearHistorySearch();
  assert.equal(page.data.visitedColumns[0].cards[0]._id, newest);
  assert.equal(page.data.visitedColumns[1].cards[0]._id, right);
});

test('旧关键词的分页迟到只更新底层记录，当前结果保留新关键词', async () => {
  let complete;
  const first = postId(1), recent = postId(13);
  const { page, storage, advance } = historyPage({
    detail: id => id === first ? new Promise(resolve => { complete = resolve; }) :
      Promise.resolve({ _id: id, content: id === recent ? '乙' : '其他' }),
  });
  for (let i = 1; i <= 13; i++) history.record('alice', 'visited', postId(i), storage);
  await page.onShow();
  page.inputHistorySearch({ detail: { value: '甲' } });
  advance(220);
  await Promise.resolve();
  page.inputHistorySearch({ detail: { value: '乙' } });
  advance(220);
  const latest = page._searchRun.promise;
  complete({ _id: first, content: '甲' });
  await latest;
  assert.equal(page.data.searchKeyword, '乙');
  assert.deepEqual(visibleIds(page), [recent]);
});

test('历史页与收藏夹子页均复用设置页同款 bottom-glass-search 且移除顶部搜索按钮', () => {
  const settingsJson = JSON.parse(fs.readFileSync('miniprogram/pages/settings/index.json', 'utf8'));
  const historyJson = JSON.parse(fs.readFileSync('miniprogram/pages/history/index.json', 'utf8'));
  const folderJson = JSON.parse(fs.readFileSync('miniprogram/pages/bookmark-folder/index.json', 'utf8'));
  assert.equal(historyJson.usingComponents['bottom-glass-search'], settingsJson.usingComponents['bottom-glass-search']);
  assert.equal(folderJson.usingComponents['bottom-glass-search'], settingsJson.usingComponents['bottom-glass-search']);

  for (const dir of ['miniprogram/pages/history', 'miniprogram/pages/bookmark-folder']) {
    const wxml = fs.readFileSync(`${dir}/index.wxml`, 'utf8');
    const wxss = fs.readFileSync(`${dir}/index.wxss`, 'utf8');
    assert.match(wxml, /<bottom-glass-search[\s\S]*bind:clear="/);
    assert.doesNotMatch(wxml, /has-accessory|history-search/);
    assert.doesNotMatch(wxss, /\.history-search/);
    assert.match(wxss, /page \.post-popover-layer\s*\{\s*z-index:\s*310;\s*\}/);
    assert.match(wxss, /calc\(136rpx \+ env\(safe-area-inset-bottom\)\)/);
  }

  // 验证 bottom-glass-search 与设置页一致同步液态玻璃材质，且禁用时复位键盘并拦截事件
  let componentDef;
  const events = [];
  runSource('miniprogram/components/bottom-glass-search/index.js', {
    Component(value) { componentDef = value; },
    require() { return { readGlassMaterial: () => '--dock-material-opacity:0.6;' }; },
    wx: {},
  });
  const searchBar = { ...componentDef.methods, data: { ...structuredClone(componentDef.data), value: '', placeholder: '搜索', maxlength: 100, disabled: false },
    setData(values) { applyPageData(this.data, values); },
    triggerEvent(name, detail) { events.push([name, detail]); } };
  componentDef.lifetimes.attached.call(searchBar);
  assert.equal(searchBar.data.glassStyle, '--dock-material-opacity:0.6;');
  searchBar.onFocus({ detail: { height: 280 } });
  assert.equal(searchBar.data.keyboardHeight, 280);
  searchBar.onInput({ detail: { value: '测试' } });
  assert.equal(events.at(-1)[0], 'input');
  assert.equal(events.at(-1)[1].value, '测试');
  searchBar.data.disabled = true;
  componentDef.observers.disabled.call(searchBar, true);
  assert.equal(searchBar.data.keyboardHeight, 0);
  const countBefore = events.length;
  searchBar.onInput({ detail: { value: '忽略' } });
  searchBar.onClear();
  assert.equal(events.length, countBefore);
});

test('收藏夹子页底部搜索支持防抖、确认与清空恢复列表', async () => {
  let definition, now = 0;
  const timers = new Map();
  const rows = [
    { _id: postId(51), content: '玉兰花开', bookmarked: true },
    { _id: postId(52), content: '其他书签', bookmarked: true },
  ];
  const users = { getCachedUser: () => ({ _id: 'alice' }), searchSessionKey: () => 'alice' };
  const square = {
    listBookmarkedPosts: async () => ({ items: rows, hasMore: false, nextCursor: '' }),
    cachedPost: id => rows.find(row => row._id === id) || null,
    cachedBookmarkFolders: () => ({ folders: [{ id: 'f1', name: '校园风景' }] }),
    visiblePosts: list => list,
  };
  const actions = Object.fromEntries(['closeComments', 'closePostPopover', 'clearQuoteOptions', 'closeUnfollowPrompt', 'startPostUpdates', 'stopPostUpdates', 'commentsUsingNativeMedia'].map(key => [key, () => {}]));
  const mods = {
    navigation: require('../miniprogram/shell/navigation'),
    user: users, square, 'post-actions': actions, 'login-gate': {},
    'post-view': require('../miniprogram/utils/post-view'), 'user-role': require('../miniprogram/utils/user-role'),
  };
  runSource('miniprogram/pages/bookmark-folder/index.js', {
    Page(value) { definition = value; },
    require(name) { return mods[name.split('/').pop()]; },
    wx: {},
    setTimeout(fn, delay) { timers.set(fn, now + delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  const page = { ...definition, data: structuredClone(definition.data), setData(values, done) { applyPageData(this.data, values); done?.(); } };
  page.onLoad({ id: 'f1' });
  await page.onShow();
  assert.equal(page.data.folderName, '校园风景');
  assert.equal(page.data.bookmarks.length, 2);
  page.inputFolderSearch({ detail: { value: '玉兰' } });
  assert.equal(page.data.searchQuery, '玉兰');
  now += 220;
  for (const [fn, due] of timers) if (due <= now) { timers.delete(fn); fn(); }
  await page._searchRun?.promise;
  assert.deepEqual(Array.from(page.data.bookmarks, row => row._id), [postId(51)]);
  page.clearFolderSearch();
  assert.equal(page.data.searchQuery, '');
  assert.equal(page.data.searchKeyword, '');
  assert.equal(page.data.bookmarks.length, 2);
});

test('云端浏览记录按真实账号严格隔离动态与用户历史，支持置顶、删除与清空防倒灌', async () => {
  const f = fixture();
  const alice = await f.login(), bob = await f.login(f.bob);
  const p1 = postId(101), p2 = postId(102), p3 = postId(103);

  const empty = await f.handle({ action: 'listBrowsingHistory', kind: 'visited', userId: bob._id }, f.alice);
  assert.equal(empty.success, true);
  assert.equal(empty.browsingHistory.exists, false);
  assert.deepEqual(empty.browsingHistory.items, []);

  assert.equal((await f.handle({ action: 'recordBrowsingHistory', kind: 'visited', targetId: p1 }, f.alice)).success, true);
  assert.equal((await f.handle({ action: 'recordBrowsingHistory', kind: 'visited', targetId: p2 }, f.alice)).success, true);
  assert.equal((await f.handle({ action: 'recordBrowsingHistory', kind: 'visited', targetId: p1 }, f.alice)).success, true);
  assert.equal((await f.handle({ action: 'recordBrowsingHistory', kind: 'people', targetId: bob.accountId }, f.alice)).success, true);
  assert.equal((await f.handle({ action: 'recordBrowsingHistory', kind: 'visited', targetId: p3 }, f.bob)).success, true);

  const aliceVisited = await f.handle({ action: 'listBrowsingHistory', kind: 'visited' }, f.alice);
  assert.deepEqual(aliceVisited.browsingHistory.items, [p1, p2]);
  const alicePeople = await f.handle({ action: 'listBrowsingHistory', kind: 'people' }, f.alice);
  assert.deepEqual(alicePeople.browsingHistory.items, [bob.accountId]);
  const bobVisited = await f.handle({ action: 'listBrowsingHistory', kind: 'visited' }, f.bob);
  assert.deepEqual(bobVisited.browsingHistory.items, [p3]);
  const bobPeople = await f.handle({ action: 'listBrowsingHistory', kind: 'people' }, f.bob);
  assert.deepEqual(bobPeople.browsingHistory.items, []);

  const removed = await f.handle({ action: 'removeBrowsingHistory', kind: 'visited', targetIds: [p1, p2] }, f.alice);
  assert.equal(removed.success, true);
  assert.deepEqual(removed.browsingHistory.items, []);
  // 清空后云端文档依然存在，首次批量迁移不会把旧本机记录倒灌回来。
  const afterClear = await f.handle({ action: 'recordBrowsingHistory', kind: 'visited', targetIds: [p1] }, f.alice);
  assert.equal(afterClear.success, true);
  assert.deepEqual(afterClear.browsingHistory.items, []);

  assert.equal((await f.handle({ action: 'listBrowsingHistory', kind: 'invalid' }, f.alice)).code, 'INVALID_HISTORY_KIND');
  assert.equal((await f.handle({ action: 'recordBrowsingHistory', kind: 'people', targetId: 'bad' }, f.alice)).code, 'INVALID_HISTORY_TARGET');
  assert.equal((await f.handle({ action: 'listBrowsingHistory', kind: 'visited' }, { openid: 'guest', env: 'test' })).code, 'NOT_REGISTERED');
  assert.ok(alice._id && bob._id);
});

test('前端浏览记录支持云端同步、首次迁移本机历史与换设备恢复', async () => {
  const f = fixture();
  const alice = await f.login(), bob = await f.login(f.bob);
  const p1 = postId(201), p2 = postId(202);
  const makeApi = identity => ({
    ...deviceStorage(),
    cloud: { callFunction: async ({ name, data }) => ({ result: await f.handle(data, identity) }) },
  });

  // 设备 A 本机已有旧动态与用户记录，首次同步自动平滑迁移到云端。
  const deviceA = makeApi(f.alice);
  deviceA.setStorageSync(`cui:browsing-history:v1:${alice._id}:visited`, [p1, p2]);
  deviceA.setStorageSync(`cui:browsing-history:v1:${alice._id}:people`, [bob.accountId]);
  assert.deepEqual(await history.sync(alice._id, 'visited', deviceA), [p1, p2]);
  assert.deepEqual(await history.sync(alice._id, 'people', deviceA), [bob.accountId]);

  // 设备 B（全新空本机存储）登录同一账号，直接从云端恢复完整动态与用户浏览记录。
  const deviceB = makeApi(f.alice);
  assert.deepEqual(history.read(alice._id, 'visited', deviceB), []);
  assert.deepEqual(await history.sync(alice._id, 'visited', deviceB), [p1, p2]);
  assert.deepEqual(await history.sync(alice._id, 'people', deviceB), [bob.accountId]);
  assert.deepEqual(history.read(alice._id, 'visited', deviceB), [p1, p2]);

  // 设备 B 删除一条记录后，设备 A 再次同步立即同步删除。
  assert.deepEqual(await history.removeCloud(alice._id, 'visited', [p1], deviceB), [p2]);
  assert.deepEqual(await history.sync(alice._id, 'visited', deviceA), [p2]);

  // 其他账号（Bob）完全看不到 Alice 的云端记录。
  const bobDevice = makeApi(f.bob);
  assert.deepEqual(await history.sync(bob._id, 'visited', bobDevice), []);
  assert.deepEqual(await history.sync(bob._id, 'people', bobDevice), []);
});

test('喜欢页按点赞时间排序，取消点赞后留在当前页直到离开历史页才消失', async () => {
  const olderPostLikedLater = postId(10), newerPostLikedEarlier = postId(20);
  const state = new Map([
    [olderPostLikedLater, { _id: olderPostLikedLater, content: '旧帖晚赞', liked: true, likeCount: 3, likedAt: 2000 }],
    [newerPostLikedEarlier, { _id: newerPostLikedEarlier, content: '新帖早赞', liked: true, likeCount: 5, likedAt: 1000 }],
  ]);
  let definition, account = { _id: 'alice' };
  const users = { getCachedUser: () => account, searchSessionKey: () => account?._id || 'guest', getCachedPublicProfile: () => null, getPublicProfile: async () => null };
  const square = {
    detail: async id => state.get(id) || null,
    listLikedPosts: async () => ({
      items: [...state.values()].filter(row => row.liked).sort((a, b) => b.likedAt - a.likedAt),
      hasMore: false, nextCursor: '',
    }),
    cachedPost: id => state.get(id) || null,
    visiblePosts: rows => rows,
    isBlocked: () => false,
  };
  const actions = Object.fromEntries(['closeComments', 'closePostPopover', 'clearQuoteOptions', 'closeUnfollowPrompt', 'startPostUpdates', 'stopPostUpdates', 'commentsUsingNativeMedia'].map(key => [key, () => {}]));
  actions.reactPost = async function (event) {
    const id = event.detail.id, row = state.get(id);
    const updated = { ...row, liked: !row.liked, likeCount: row.likeCount + (row.liked ? -1 : 1) };
    state.set(id, updated);
    const index = this.data.posts.findIndex(item => item._id === id);
    if (index >= 0) this.setData({ [`posts[${index}].liked`]: updated.liked, [`posts[${index}].likeCount`]: updated.likeCount });
  };
  const mods = { navigation: require('../miniprogram/shell/navigation'), user: users, square, 'browsing-history': history, 'post-actions': actions, 'login-gate': {},
    'post-view': require('../miniprogram/utils/post-view'), 'post-image-layout': require('../miniprogram/utils/post-image-layout'), 'history-card': require('../miniprogram/utils/history-card'),
    'label-indicator': require('../miniprogram/utils/label-indicator'), 'dock-transparency': require('../miniprogram/utils/dock-transparency'),
    'user-role': require('../miniprogram/utils/user-role') };
  runSource('miniprogram/pages/history/index.js', {
    Page(value) { definition = value; },
    require(name) { return mods[name.split('/').pop()]; },
    getCurrentPages: () => [page],
    wx: { ...deviceStorage(), nextTick: fn => fn(), navigateBack() {}, hideKeyboard() {} },
    Date, setTimeout, clearTimeout,
  });
  const page = { ...definition, data: structuredClone(definition.data), setData(values, done) { applyPageData(this.data, values); done?.(); } };
  page.onLoad();
  await page.onShow();
  await page.selectTab({ currentTarget: { dataset: { index: 3 } } });
  // 按点赞时间倒序排列，而不是按 _id 或发布时间。
  assert.deepEqual(Array.from(page.data.posts, row => row._id), [olderPostLikedLater, newerPostLikedEarlier]);

  // 取消点赞后不立即消失，保持原位并更新点赞态。
  await page.reactPost({ detail: { id: olderPostLikedLater, kind: 'like' } });
  assert.deepEqual(Array.from(page.data.posts, row => row._id), [olderPostLikedLater, newerPostLikedEarlier]);
  assert.equal(page.data.posts[0].liked, false);
  assert.equal(page.data.posts[0].likeCount, 2);

  // 在历史页内切到其他标签再切回喜欢，仍保留刚才取消点赞的动态。
  await page.selectTab({ currentTarget: { dataset: { index: 0 } } });
  await page.selectTab({ currentTarget: { dataset: { index: 3 } } });
  assert.deepEqual(Array.from(page.data.posts, row => row._id), [olderPostLikedLater, newerPostLikedEarlier]);
  assert.equal(page.data.posts[0].liked, false);

  // 离开历史页（跳转其他页返回或退出重进）后才消失。
  page._openingPost = true;
  page.onHide();
  await page.onShow();
  assert.deepEqual(Array.from(page.data.posts, row => row._id), [newerPostLikedEarlier]);
});
