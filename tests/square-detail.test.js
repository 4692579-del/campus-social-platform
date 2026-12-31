const { runSource } = require('./helpers/vm-source');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadPostActions, applyPageData, postMenuAnchor, choosePostMenu } = require('./helpers/post-actions-fixture');

const user = { _id: 'alice', accountId: '12345678', certificationStatus: 'unverified' };
const id = 'p_' + 'a'.repeat(40);
const post = { _id: id, author: { nickname: '真实作者', accountId: '12345678' }, isOwn: true,
  content: '正文'.repeat(180), createdAt: '2026-11-18T03:20:00Z', liked: false, likeCount: 0, replyCount: 2 };
const tick = async () => { await Promise.resolve(); await Promise.resolve(); };
function fixture(options = {}) {
  let definition, account = options.guest ? null : user, version = 0, cached = options.cached || null;
  const calls = [], routes = [], updates = [], toasts = [], listeners = new Set();
  const followListeners = new Set();
  let followState;
  const translations = new Map();
  const users = { getCachedUser: () => account, getSessionVersion: () => version,
  };
  const square = {
    cachedPost: () => cached,
    cachedFollowState: () => followState,
    subscribeFollow(fn) { followListeners.add(fn); return () => followListeners.delete(fn); },
    async setFollow(accountId, following) {
      const before = followState;
      publishFollow({ accountId, following, pending: true });
      try {
        await options.saveFollow?.();
        publishFollow({ accountId, following, pending: false });
      } catch (error) {
        publishFollow({ accountId, following: Boolean(before?.following), pending: false, rollback: true });
        throw error;
      }
    },
    cachedNewsTranslation: (id, key) => translations.get(`${version}:${id}:${key}`),
    async translateNews(id, key) {
      calls.push({ type: 'translation', id, key });
      const cacheKey = `${version}:${id}:${key}`;
      const result = await options.translateNews(id, key);
      translations.set(cacheKey, result);
      return result;
    },
    subscribePost(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    detail: async (postId, force) => {
      calls.push({ type: 'detail', postId, force });
      const result = options.detail ? await options.detail(postId, force) : post;
      // 服务层在真实项目中已有账号隔离；此处不将迟到数据写入缓存。
      return result;
    },
    react: async (postId, kind, active) => {
      calls.push({ type: 'react', postId, kind, active });
      if (options.react) return options.react();
      cached = { ...(cached || post), liked: active, likeCount: active ? 1 : 0 }; return cached;
    },
    deletePost: async postId => { calls.push({ type: 'delete', postId }); cached = null; },
  };
  function publishFollow(state) {
    followState = state;
    for (const listener of followListeners) listener(state);
  }
  const wx = { getWindowInfo: () => ({ windowHeight: 812, statusBarHeight: 44 }),
    getMenuButtonBoundingClientRect: () => ({ top: 52, height: 32 }), hideKeyboard() {},
    showToast: args => toasts.push(args.title),
    showModal: args => args.success({ confirm: true }),
    navigateBack(args) { routes.push('back'); if (options.failBack) args.fail(); },
    navigateTo(args) { routes.push(args.url); args.complete?.(); },
    switchTab: args => routes.push(args.url), nextTick: fn => fn() };
  const gateContext = { module: { exports: {} }, require: () => users, wx };
  runSource(path.join(__dirname, '../miniprogram/utils/login-gate.js'), gateContext);
  const detailRequire = name => name.endsWith('/display-patch') ? require('../miniprogram/utils/display-patch') :
    name.endsWith('/shell/navigation') ? { openTab: wx.switchTab } : name.includes('services/user') ? users : name.includes('services/square') ? square :
      name.includes('login-gate') ? gateContext.module.exports : name.includes('post-actions') ? loadPostActions(users, square, wx) :
        require('../miniprogram/utils/post-view');
  detailRequire.async = options.loadBrowsingHistory || (() => Promise.resolve(require('../miniprogram/pages/history/browsing-history')));
  runSource(path.join(__dirname, '../miniprogram/pages/square-detail/index.js'), {
    Page: value => { definition = value; }, wx,
    getCurrentPages: () => options.returnPage ? [options.returnPage, page] : [page],
    require: detailRequire,
  });
  const page = { ...definition, data: structuredClone(definition.data),
    setData(values, callback) { updates.push(values); applyPageData(this.data, values); callback?.(); },
    selectComponent: () => options.comments || null };
  return { page, calls, routes, toasts, updates, listeners, publishFollow,
    start(postId = id) { page.onLoad({ id: postId }); return page.onShow(); },
    setUser(next) { account = next; version++; cached = null; },
    setCached(next) { cached = next; } };
}

test('详情先显示正文，浏览记录分包加载后保留有效访问并跳过换账号的迟到记录', async () => {
  const records = [];
  const history = { record(ownerId, kind, targetId) { records.push([ownerId, kind, targetId]); return true; } };
  let loadPackage;
  const options = { loadBrowsingHistory: () => new Promise(resolve => { loadPackage = resolve; }) };
  const visited = fixture(options);
  await visited.start();
  assert.equal(visited.page.data.posts[0]._id, id);
  assert.deepEqual(records, []);
  visited.page.onHide();
  loadPackage(history);
  await tick();
  assert.deepEqual(records, [[user._id, 'visited', id]]);

  const changedAccount = fixture(options);
  await changedAccount.start();
  changedAccount.setUser({ _id: 'bob', accountId: '87654321' });
  loadPackage(history);
  await tick();
  assert.equal(records.length, 1);
});

test('详情关注即时播放，确认取关才反向播放，后台同步和回退不重播', async () => {
  const authorId = '87654321';
  const otherPost = { ...post, isOwn: false, author: { ...post.author, accountId: authorId } };
  let rejectSave;
  const f = fixture({
    cached: otherPost,
    detail: () => otherPost,
    saveFollow: () => new Promise((_, reject) => { rejectSave = reject; }),
  });
  await f.start();
  f.publishFollow({ accountId: authorId, following: true, pending: true });
  assert.equal(f.page.data.detailFollowMotion, null);

  const unfollowPrompt = f.page.followDetailAuthor();
  assert.equal(f.page.data.unfollowTarget.accountId, authorId);
  assert.equal(f.page.data.detailFollowMotion, null);
  const unfollow = f.page.confirmUnfollowPrompt();
  assert.ok(f.page.data.detailFollowMotion.token < 0);
  assert.equal(f.page.data.followByAccount[authorId].following, false);
  assert.equal(await unfollowPrompt, true);
  rejectSave(new Error('保存失败'));
  await unfollow;
  assert.equal(f.page.data.followByAccount[authorId].following, true);
  assert.ok(f.page.data.detailFollowMotion.token < 0);
  assert.equal(f.toasts.at(-1), '保存失败');

  f.page.closeUnfollowPrompt(true);
  f.publishFollow({ accountId: authorId, following: false, pending: false });
  const follow = f.page.followDetailAuthor();
  assert.ok(f.page.data.detailFollowMotion.token > 0);
  assert.equal(f.page.data.followByAccount[authorId].following, true);
  f.page.onHide();
  rejectSave(new Error('保存失败'));
  await follow;
  assert.equal(f.page.data.detailFollowMotion, null);
});

const news = { ...post, _id: 'n_' + 'a'.repeat(40), contentType: 'news', title: 'English headline', content: 'First.\n\nSecond.',
  translationVersion: '1'.repeat(40), images: ['https://images.example.com/a.jpg'] };
const translation = { version: news.translationVersion, title: '中文标题', content: '第一段。\n\n第二段。' };

test('新闻详情首次点击展现翻译状态，后续原文译文切换复用首次结果，只更新译文展示', async () => {
  let finish;
  const f = fixture({ cached: news, detail: () => news, translateNews: () => new Promise(resolve => { finish = resolve; }) });
  await f.start(news._id);
  const original = f.page.data.posts[0];
  const pending = f.page.toggleNewsTranslation();
  assert.equal(f.page.data.translatingNews, true);
  assert.equal(f.page.data.newsTranslation, null);
  await f.page.toggleNewsTranslation();
  finish(translation); await pending;
  assert.equal(f.page.data.translatingNews, false);
  assert.deepEqual(f.page.data.newsTranslation, translation);
  await f.page.toggleNewsTranslation();
  assert.equal(f.page.data.newsTranslation, null);
  await f.page.toggleNewsTranslation();
  assert.deepEqual(f.page.data.newsTranslation, translation);
  assert.equal(f.page.data.posts[0], original);
  assert.equal(f.calls.filter(call => call.type === 'translation').length, 1);
  await f.page.loadPost();
  assert.deepEqual(f.page.data.newsTranslation, translation);
  f.page.showPost({ ...news, translationVersion: '2'.repeat(40), title: 'Updated' });
  assert.equal(f.page.data.newsTranslation, null);
});

test('页面隐藏后的译文不主动覆盖界面，返回后可使用已完成结果', async () => {
  let finish;
  const f = fixture({ cached: news, detail: () => news, translateNews: () => new Promise(resolve => { finish = resolve; }) });
  await f.start(news._id);
  const pending = f.page.toggleNewsTranslation();
  f.page.onHide();
  finish(translation); await pending;
  assert.equal(f.page.data.newsTranslation, null);
  await f.page.onShow();
  assert.equal(f.page.data.translatingNews, false);
  await f.page.toggleNewsTranslation();
  assert.deepEqual(f.page.data.newsTranslation, translation);
  assert.equal(f.calls.filter(call => call.type === 'translation').length, 1);
});

test('详情首帧展示真实缓存全文，复用会话，不等待后台，不重复加载', async () => {
  let finish;
  const f = fixture({ cached: { ...post, content: post.content.slice(0, 280), fullContent: post.content, truncated: true },
    detail: () => new Promise(resolve => { finish = resolve; }) });
  f.page.onLoad({ id });
  assert.equal(f.page.data.posts[0].content, post.content);
  assert.equal(f.page.data.posts[0].exactTime, '2026年11月18日 11:20');
  assert.equal(f.page.data.posts[0].detailTime, '11:20 · 2026/11/18');
  assert.equal(f.page.data.user._id, user._id); assert.equal(f.calls.length, 0);
  const reading = f.page.onShow(), duplicate = f.page.loadPost();
  assert.equal(reading, duplicate); assert.equal(f.page.data.loading, false);
  await tick(); assert.equal(f.calls.length, 1); assert.equal(f.calls[0].force, false);
  finish(post); await reading;
  assert.equal(f.page.data.posts[0].author.nickname, post.author.nickname);
});

test('首次无缓存按需读动态，失败保留原内容，重试不重建评论区或清空草稿', async () => {
  let failed = false;
  const f = fixture({ detail: () => { if (failed) throw new Error('网络暂不可用'); return post; } });
  f.page.onLoad({ id }); assert.equal(f.page.data.loading, true);
  await f.page.onShow(); const mounts = f.page.data.commentMounts;
  failed = true; await f.page.retry();
  assert.equal(f.page.data.posts[0].content, post.content); assert.equal(f.page.data.error, '网络暂不可用');
  assert.equal(f.page.data.commentMounts, mounts); assert.equal(f.calls.at(-1).force, true);
  failed = false; await f.page.retry();
  assert.equal(f.page.data.error, ''); assert.equal(f.page.data.commentMounts, mounts);
  f.setCached({ ...post, replyCount: 3 }); f.page.commentChanged({ detail: { id } });
  assert.equal(f.page.data.posts[0].replyCount, 3); assert.equal(f.page.data.posts[0].fullContent, post.content);
  assert.equal(f.page.data.commentMounts, mounts);
});

test('离开时解除点赞订阅和忽略迟到读取，返回后重新使用缓存', async () => {
  let finish;
  const f = fixture({ cached: post, detail: () => new Promise(resolve => { finish = resolve; }) });
  const reading = f.start(); await tick(); assert.equal(f.listeners.size, 1);
  f.page.onHide(); assert.equal(f.listeners.size, 0);
  finish({ ...post, content: '迟到旧正文' }); await reading;
  assert.equal(f.page.data.posts[0].content, post.content);
  f.setCached({ ...post, likeCount: 5 });
  const returning = f.page.onShow(); await tick();
  assert.equal(f.page.data.posts[0].likeCount, 5);
  finish({ ...post, likeCount: 5 }); await returning;
  f.page.onUnload(); assert.equal(f.listeners.size, 0);
});

test('换账号重建私人评论状态，旧账号迟到的详情不能覆盖新账号', async () => {
  const completions = [];
  const f = fixture({ cached: { ...post, liked: true }, detail: () => new Promise(resolve => completions.push(resolve)) });
  const old = f.start(); await tick(); const oldMounts = f.page.data.commentMounts;
  f.setUser({ _id: 'bob', accountId: '87654321' });
  const fresh = f.page.onLoggedIn(); await tick();
  assert.equal(f.page.data.posts.length, 0); assert.notEqual(f.page.data.commentMounts, oldMounts);
  completions[1]({ ...post, liked: false, likeCount: 4 }); await fresh;
  completions[0]({ ...post, liked: true, likeCount: 99 }); await old;
  assert.equal(f.page.data.user._id, 'bob'); assert.equal(f.page.data.posts[0].likeCount, 4);
  assert.equal(f.page.data.posts[0].liked, false);
});

test('游客可读详情，互动时打开独立登录页，返回后保留详情和评论入口', async () => {
  const f = fixture({ guest: true, cached: post }); await f.start();
  assert.equal(f.page.data.posts[0]._id, id);
  await f.page.reactPost({ detail: { id, kind: 'like' } });
  assert.deepEqual(f.routes, ['/pages/login/index']);
  assert.equal(f.calls.filter(row => row.type === 'react').length, 0);
  f.page.onHide(); await f.page.onShow();
  assert.equal(f.page.data.posts[0]._id, id);
  f.page.commentLogin();
  assert.deepEqual(f.routes, ['/pages/login/index', '/pages/login/index']);
  f.setUser(user);
  await f.page.onLoggedIn();
  assert.equal(f.page.data.user._id, user._id);
});

test('未认证账号在详情中点赞立即变红；评论按钮直接聚焦原有输入组件', async () => {
  let finish, focused = 0;
  const f = fixture({ cached: post, react: () => new Promise(resolve => { finish = resolve; }), comments: { focusComposer() { focused++; } } });
  await f.start();
  const liking = f.page.reactPost({ detail: { id, kind: 'like' } });
  assert.equal(f.page.data.posts[0].liked, true); assert.equal(f.page.data.posts[0].likeCount, 1);
  f.page.focusComments(); assert.equal(focused, 1);
  f.setCached({ ...post, liked: true, likeCount: 1 }); finish({ ...post, liked: true, likeCount: 1 }); await liking;
  assert.equal(f.page.data.posts[0].liked, true);
});

test('删除本人的详情后清理正文与评论，不多跳页面；远端不可见也移除缓存展示', async () => {
  const f = fixture({ cached: post }); await f.start();
  const deletion = f.page.managePost({ detail: { id, anchor: postMenuAnchor } });
  await choosePostMenu(f.page, 'delete');
  await deletion;
  assert.equal(f.page.data.posts.length, 0); assert.equal(f.calls.at(-1).type, 'delete');
  assert.equal(f.routes.length, 0); assert.deepEqual(f.toasts, []);
  const missing = fixture({ cached: post, detail: () => { throw Object.assign(new Error('不存在'), { code: 'POST_NOT_FOUND' }); } });
  await missing.start(); assert.equal(missing.page.data.posts.length, 0); assert.equal(missing.page.data.unavailable, true);
});

test('无效入口不发云端请求；原生返回只执行一次并提前恢复来源首页', async () => {
  const invalid = fixture(); invalid.page.onLoad({ id: '../非法ID' }); await invalid.page.onShow();
  assert.equal(invalid.calls.length, 0); assert.equal(invalid.page.data.unavailable, true);
  let prepared = 0;
  const f = fixture({ cached: post, returnPage: { prepareMenuReturn() { prepared++; } } }); await f.start();
  f.page.back(); f.page.back(); f.page.onUnload();
  assert.deepEqual(f.routes, ['back']); assert.equal(prepared, 1);
  const direct = fixture({ failBack: true }); direct.page.onLoad({ id }); direct.page.back();
  assert.deepEqual(direct.routes, ['back', '/pages/home/index']);
});

test('回复排序与文字顶边对齐，从入口中心展开，靠近屏幕底部时完整可见', async () => {
  const f = fixture();
  await f.start();
  const { page } = f;
  for (const top of [172.25, 1500]) {
    const opening = page.openReplySortMenu({ detail: {
      trigger: { left: 22, width: 58, top: top - 5, bottom: top + 24 },
      anchor: { left: 65, width: 12, top: top + 3, bottom: top + 15, height: 12 },
      labelTop: top, sort: 'hot',
    } });
    const menu = page.data.postPopover;
    assert.equal(menu.kind, 'reply-sort');
    assert.equal(menu.left + menu.originX, 51);
    if (top < 1000) assert.equal(menu.top, top);
    else assert.ok(menu.top < 1000);
    assert.equal(menu.top + menu.originY, top + 9);
    page.closePostPopover(true);
    await opening;
  }
});
