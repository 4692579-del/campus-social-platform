const { runSource } = require('./helpers/vm-source');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function group(owner, digit) {
  const story = { _id: 'st_' + digit.repeat(40), isOwn: true, expiresAt: Date.now() + 60000 };
  return { authorId: owner, isOwn: true, items: [story] };
}

function fixture({ respond, clock, schedule, cancel } = {}) {
  let user = { _id: 'alice' }, version = 0;
  const alice = group('alice', 'a'), bob = group('bob', 'b');
  const calls = [], reads = [];
  const users = { getCachedUser: () => user, searchSessionKey: () => `${user?._id || 'guest'}:${version}` };
  const display = {
    read(owner) { reads.push(owner); return [owner === 'bob' ? bob : alice]; },
    clear() {}, write() {}, revision: () => 0,
  };
  const module = { exports: {} };
  runSource(path.join(__dirname, '../miniprogram/services/stories.js'), {
    module,
    Date: clock ? { now: clock } : Date,
    setTimeout: schedule || setTimeout,
    clearTimeout: cancel || clearTimeout,
    require: name => ({ './display-cache': display, './user': users, './post-images': {}, './square': { isBlocked: () => false } }[name]),
    wx: { cloud: { callFunction({ data }) {
      calls.push(data.action);
      const response = respond ? respond(data) : { groups: [alice] };
      return Promise.resolve(response).then(square => ({ result: { success: true, square } }));
    } } },
  });
  return { stories: module.exports, users, calls, reads, alice, bob,
    switchUser(id) { user = id ? { _id: id } : null; version++; } };
}

test('退出后忽略旧的游客时刻缓存，读取和删除均不发云请求', async () => {
  const f = fixture();
  assert.equal((await f.stories.list())[0].authorId, 'alice');
  f.switchUser(null);
  assert.equal((await f.stories.list(true)).length, 0);
  assert.equal(f.stories.cached(), null);
  await assert.rejects(f.stories.remove(f.alice.items[0]._id), { code: 'UNAUTHENTICATED' });
  assert.deepEqual(f.calls, ['listStories']);
  assert.deepEqual(f.reads, ['alice']);
});

test('旧会话的时刻删除回调不会覆盖新会话列表', async () => {
  let finish, finishList;
  let reads = 0;
  const f = fixture({ respond(data) {
    if (data.action === 'deleteStory') return new Promise(resolve => { finish = resolve; });
    if (reads++ === 0) return { groups: [f.alice] };
    return new Promise(resolve => { finishList = resolve; });
  } });
  await f.stories.list();
  const removal = f.stories.remove(f.alice.items[0]._id);
  assert.equal(f.stories.cached().length, 0);
  f.switchUser('bob');
  const listing = f.stories.list(true);
  finish({ deleted: true });
  await assert.rejects(removal, { code: 'SESSION_CHANGED' });
  const refreshed = { ...f.bob, items: [...f.bob.items, { ...f.bob.items[0], _id: 'st_' + 'c'.repeat(40) }] };
  finishList({ groups: [refreshed] });
  assert.equal((await listing)[0].items.length, 2);
  assert.equal(f.stories.cached()[0].authorId, 'bob');
});

test('首页停留期间按最近的到期点清除时刻，无需再发列表请求', async () => {
  let now = Date.now(), timer;
  const f = fixture({ clock: () => now,
    schedule: (callback, delay) => (timer = { callback, delay }),
    cancel: () => { timer = null; },
  });
  Object.assign(f.alice.items[0], { createdAt: now, expiresAt: now + 30 });
  const changes = [];
  const unsubscribe = f.stories.onChange(groups => changes.push(groups.length));
  await f.stories.list();
  assert.equal(timer.delay, 30);
  now += 30;
  timer.callback();
  assert.deepEqual(changes, [0]);
  assert.equal(f.stories.cached().length, 0);
  assert.deepEqual(f.calls, ['listStories']);
  unsubscribe();
});

test('退出或换账号期间返回的删除确认不会调用删除服务', async () => {
  const f = fixture();
  let definition, confirm;
  const mutations = [], events = [];
  runSource(path.join(__dirname, '../miniprogram/components/story-viewer/index.js'), {
    Component: value => { definition = value; },
    require: name => ({
      '../../services/stories': { remove(id) { mutations.push(id); return Promise.resolve(); } },
      '../../services/user': f.users,
      '../../utils/glass-dialog': { showGlassModal: () => new Promise(resolve => { confirm = resolve; }) },
      '../../utils/dock-transparency': { glassMaterialStyle: () => '' },
      '../../utils/dock-blur': { DEFAULT_BLUR: 8 },
    }[name]),
  });
  const viewer = {
    ...definition.methods, data: { ...definition.data, groups: [f.alice] },
    stopTimer() {}, triggerEnter() {}, setData(values) { Object.assign(this.data, values); },
    showSlide() { this.setData({ currentGroup: f.alice, currentItem: f.alice.items[0] }); },
    triggerEvent(name) { events.push(name); },
  };
  viewer.openViewer('alice');
  const first = viewer.onDeleteStory();
  f.switchUser(null);
  confirm({ confirm: true });
  await first;
  viewer.openViewer('alice');
  assert.deepEqual(events, ['close']);

  f.switchUser('alice');
  viewer.openViewer('alice');
  const second = viewer.onDeleteStory();
  f.switchUser('bob');
  confirm({ confirm: true });
  await second;
  assert.deepEqual(mutations, []);

  f.switchUser('alice');
  viewer.data.mode = 'view';
  viewer.openViewer('alice');
  f.alice.items[0].expiresAt = Date.now();
  definition.observers.groups.call(viewer, []);
  assert.deepEqual(events, ['close', 'close']);
});

test('访客面板收起保留节点到本层动画结束，重新打开不接收旧请求', async () => {
  let definition;
  const waiting = [];
  runSource('miniprogram/components/story-viewer/index.js', {
    Component: def => { definition = def; }, setTimeout, clearTimeout,
    require: name => ({
      '../../services/stories': { listViewers: () => new Promise(done => waiting.push(done)), relativeTime: () => '刚刚' },
      '../../services/user': { getCachedUser: () => ({ _id: 'alice' }), searchSessionKey: () => 'a' },
      '../../utils/dock-transparency': { glassMaterialStyle: () => '' },
      '../../utils/dock-blur': { DEFAULT_BLUR: 8 },
    }[name] || {}),
  });
  const c = { ...definition.methods, _storySession: 'a',
    data: { ...definition.data, currentGroup: { authorId: 'alice' }, currentItem: { _id: 's', isOwn: true } },
    setData(values, done) { Object.assign(this.data, values); done?.(); } };
  const first = c.openViewers();
  c.closeViewers();
  c.finishViewers({ target: { id: 'child' }, detail: { propertyName: 'transform' } });
  assert.equal(c.data.viewersOpen, true);
  assert.equal(c.data.paused, true);
  c.finishViewers({ target: { id: 'viewer-motion' }, detail: { propertyName: 'transform' } });
  assert.equal(c.data.viewersOpen, false);
  assert.equal(c.data.paused, false);
  const next = c.openViewers();
  waiting[1]([{ name: 'new' }]); await next;
  waiting[0]([{ name: 'old' }]); await first;
  assert.equal(c.data.viewers[0].name, 'new');
});
