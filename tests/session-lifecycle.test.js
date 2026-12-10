const test = require('node:test');
const assert = require('node:assert/strict');
const { runSource } = require('./helpers/vm-source');

test('应用先初始化云 SDK 再恢复会话，后台返回遇到失效会话才离开受保护页面', async () => {
  const calls = [];
  let app, rejection, route = 'pages/profile/index';
  runSource('miniprogram/app.js', {
    App: value => { app = value; },
    wx: {
      cloud: { init: () => calls.push('cloud:init') },
      reLaunch: args => calls.push(args.url),
    },
    getCurrentPages: () => [{ route }],
    require: () => ({
      startSessionValidation: async () => calls.push('session:start'),
      restore: async ({ force }) => {
        assert.equal(force, true);
        calls.push('session:restore');
        if (rejection) throw Object.assign(new Error('fixture'), { code: rejection });
      },
    }),
  });
  app.onLaunch();
  assert.deepEqual(calls, ['cloud:init', 'session:start']);
  assert.equal(app.globalData.currentUser, null);
  rejection = 'NETWORK_ERROR';
  app.onShow();
  await new Promise(setImmediate);
  assert.equal(calls.at(-1), 'session:restore');
  rejection = 'SECURITY_REAUTH_REQUIRED';
  app.onShow();
  await new Promise(setImmediate);
  assert.equal(calls.at(-1), '/pages/home/index');
  route = 'pages/login/index';
  app.onShow();
  await new Promise(setImmediate);
  assert.equal(calls.filter(call => call === '/pages/home/index').length, 1);
});

test('黑名单冷启动使用当前账号缓存，换账号和卸载后忽略迟到的分页结果', async () => {
  const requests = [];
  let definition, account = 'alice';
  const cached = { alice: { items: [{ accountId: '12345678' }], hasMore: true },
    bob: { items: [{ accountId: '87654321' }], hasMore: false } };
  const users = { getCachedUser: () => ({ _id: account }), searchSessionKey: () => account };
  const square = {
    cachedBlockedUsers: () => cached[account],
    getBlockedUsers: options => new Promise(resolve => requests.push({ options, resolve })),
  };
  runSource('miniprogram/pages/settings/blocked-users.js', {
    Page: value => { definition = value; },
    require: name => name.endsWith('/user') ? users : square,
  });
  const page = { ...definition, data: structuredClone(definition.data),
    setData(patch) { Object.assign(this.data, patch); } };
  page.onLoad();
  assert.deepEqual(page.data.items, cached.alice.items);
  const first = page.onShow();
  assert.equal(page.data.loading, false);
  requests[0].resolve(cached.alice);
  await first;
  const more = page.loadMore();
  assert.equal(requests[1].options.more, true);
  assert.equal(page.data.loadingMore, true);
  account = 'bob';
  requests[1].resolve(cached.alice);
  await more;
  assert.deepEqual(page.data.items, cached.bob.items);
  assert.equal(page.data.loadingMore, false);
  const refresh = page.retry();
  page.onUnload();
  requests[2].resolve({ items: [], hasMore: false });
  await refresh;
  assert.deepEqual(page.data.items, cached.bob.items);
});
