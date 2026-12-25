const test = require('node:test');
const assert = require('node:assert/strict');
const { applyPageData } = require('./helpers/post-actions-fixture');
const { loadWxModule } = require('./helpers/vm-source');

function fixture(t) {
  const viewer = { _id: 'a', accountId: '99999999', role: 'student', certificationStatus: 'approved', schoolId: 'test' };
  const rows = Array.from({ length: 120 }, (_, i) => ({
    _id: 'p_' + String(i).padStart(40, '0'), content: String(i),
    author: { accountId: String(10000000 + i) }, createdAt: new Date(1700000000000 - i * 1000).toISOString(),
  }));
  let component, now = 1800000000000;
  const calls = [], patches = [], reads = [];
  const time = t.mock.method(Date, 'now', () => now);
  const previous = { wx: global.wx, getApp: global.getApp, Component: global.Component };
  t.after(() => {
    require('../miniprogram/services/display-cache').fence();
    time.mock.restore();
    Object.assign(global, previous);
    for (const name of ['pages/home/panel', 'services/square', 'services/display-cache', 'utils/post-actions']) {
      delete require.cache[require.resolve('../miniprogram/' + name)];
    }
  });
  global.Component = value => { component = value; };
  global.getApp = () => ({ globalData: { currentUser: viewer } });
  global.wx = {
    getStorageSync(key) { reads.push(key); return key === 'campus.session.v1' ? viewer._id : undefined; },
    setStorageSync() {}, removeStorageSync() {},
    cloud: { async callFunction({ data }) {
      calls.push(data);
      if (data.action === 'getSquareFollowStates') return { result: { success: true, square: {
        items: data.accountIds.map(accountId => ({ accountId, following: false, version: 1 })),
      } } };
      if (data.action === 'listCampusPosts' || data.action === 'listSquareFollowing') {
        const offset = Number(data.cursor || 0);
        return { result: { success: true, square: { items: rows.slice(offset, offset + 20), hasMore: true, nextCursor: String(offset + 20) } } };
      }
      assert.equal(data.action, 'listSquarePosts');
      const end = data.offset + 20;
      return { result: { success: true, square: {
        items: rows.slice(data.offset, end), hasMore: end < rows.length, nextOffset: Math.min(end, rows.length),
      } } };
    } },
  };
  require('../miniprogram/pages/home/panel');
  const square = require('../miniprogram/services/square');
  const page = { ...component.methods, _visible: true, data: { ...structuredClone(component.data), user: viewer },
    setData(values) { patches.push(values); applyPageData(this.data, values); } };
  async function load(force = false, append = false) {
    await page.loadFeed(force, append);
    await new Promise(resolve => setImmediate(resolve));
  }
  return { page, rows, calls, patches, reads, load, expire() { now += 61000; }, square };
}

test('首页热返回不重复提交，存储读取不随已加载页数增长', async t => {
  const f = fixture(t);
  for (let i = 0; i < 5; i++) {
    await f.load(false, i > 0);
    assert.equal(f.page.data.posts.length, (i + 1) * 20);
    assert.equal(Object.keys(f.page.data.followByAccount).length, (i + 1) * 20);
    f.reads.length = f.calls.length = f.patches.length = 0;
    await f.load();
    assert.equal(f.calls.length, 0);
    assert.equal(f.patches.length, 0);
    assert.ok(f.reads.length <= 14, '会话读取应为常数级');
  }
});

test('浏览中多次静默刷新保留尾页、同步字段，不重复累计新增头部偏移', async t => {
  const f = fixture(t);
  await f.load(); await f.load(false, true); await f.load(false, true);
  const before = f.page.data.posts.map(row => row._id);
  f.page._chromePositions = { square: 1800 };
  f.rows[0] = { ...f.rows[0], likeCount: 3 };
  f.rows.unshift({ ...f.rows[0], _id: 'p_' + 'a'.repeat(40) });
  for (let i = 0; i < 2; i++) {
    f.expire(); f.patches.length = 0;
    await f.load();
    assert.deepEqual(f.page.data.posts.map(row => row._id), before);
    assert.equal(f.page.data.posts[0].likeCount, 3);
    assert.equal(f.page.data.feedOffset, 61);
    assert.ok(!f.patches.some(patch => 'posts' in patch));
  }
  await f.load(false, true);
  assert.equal(f.page.data.posts[60].content, '60');
  await f.load(true);
  assert.equal(f.page.data.posts.length, 20);
  assert.equal(f.page.data.posts[0]._id, f.rows[0]._id);
});

test('关注与校园静默更新各自保留末页游标，显式刷新重新对齐首屏', async t => {
  const f = fixture(t);
  for (const tab of ['following', 'campus']) {
    Object.assign(f.page.data, { activeTab: tab, campusSchoolId: 'test' });
    await f.load(); await f.load(false, true);
    f.expire();
    await f.load();
    assert.equal(f.page.data[tab + 'Posts'].length, 40);
    assert.equal(f.page.data[tab + 'Cursor'], '40');
    await f.load(true);
    assert.equal(f.page.data[tab + 'Cursor'], '20');
  }
});

test('非关键快照按键合并，只写一次索引，失效时不得迟到落盘', () => {
  const timers = [], writes = [], storage = new Map();
  const cache = loadWxModule('services/display-cache.js', {
    getStorageSync: k => storage.get(k),
    setStorageSync(k, v) { writes.push(k); storage.set(k, v); },
    removeStorageSync: k => storage.delete(k),
  }, { setTimeout: run => timers.push(run) });
  for (const i of [1, 2, 3]) cache.writeLater('a', 'square', 'stats', { i }, 60000);
  cache.writeLater('a', 'square', 'feed', { items: [] }, 60000);
  assert.equal(writes.length, 0);
  assert.equal(timers.length, 1);
  timers.shift()();
  assert.equal(writes.length, 3);
  assert.equal(cache.read('a', 'square', 'stats').i, 3);
  cache.writeLater('a', 'square', 'stats', { i: 4 }, 60000);
  cache.clear();
  timers.shift()();
  assert.equal(storage.size, 0);
});

test('首页首次读取同批移除骨架和显示列表，弱网下热返回保留原内容，失败可重试', async t => {
  const f = fixture(t);
  assert.equal(f.page.data.feedLoading, true);
  const call = global.wx.cloud.callFunction;
  let fail;
  global.wx.cloud.callFunction = () => new Promise((_, reject) => { fail = reject; });
  const first = f.page.loadFeed();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.page.data.feedLoading, true);
  fail(new Error('offline'));
  await first;
  assert.equal(f.page.data.feedLoading, false);
  assert.ok(f.page.data.feedError);
  global.wx.cloud.callFunction = call;
  await f.load(true);
  assert.equal(f.page.data.feedError, '');
  assert.ok(f.patches.some(p => p['posts[0]'] && p.feedLoading === false));
  const rows = f.page.data.posts;
  f.expire(); f.patches.length = 0;
  global.wx.cloud.callFunction = () => new Promise((_, reject) => { fail = reject; });
  const stale = f.page.loadFeed();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.page.data.feedLoading, false);
  fail(new Error('offline'));
  await stale;
  assert.equal(f.page.data.posts, rows);
  assert.equal(f.page.data.feedError, '');
  assert.ok(f.patches.every(p => !p.feedLoading && !p.posts && !p['posts[0]']));
});
