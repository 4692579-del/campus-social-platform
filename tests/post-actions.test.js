const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { applyPageData, loadPostActions, postMenuAnchor, choosePostMenu, controlRemovalCanvas } = require('./helpers/post-actions-fixture');

const user = { _id: 'alice', accountId: '12345678' };
const post = { _id: 'p_' + 'a'.repeat(40), content: '真实动态', isOwn: true, author: { accountId: user.accountId } };
function fixture(options = {}) {
  let account = options.guest ? null : { ...user }, version = 0, stored = { ...post, liked: false, likeCount: 0, ...(options.post || {}) };
  const reactionCalls = [], updates = [], listeners = new Set();
  const sheets = [], modals = [], toasts = [], deleted = [], reports = [], routes = [], logins = [];
  const users = { getCachedUser: () => account, getSessionVersion: () => version };
  const square = {
    cachedPost: () => stored,
    subscribePost: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    setCampusBusinessStatus: async (id, key, version) => {
      const business = stored.campusBusiness;
      assert.equal(id, stored._id);
      assert.equal(version, business.version);
      const campusBusiness = { ...business, version: version + 1, current: business.choices.find(item => item.key === key) };
      stored = { ...stored, campusBusiness };
      for (const listener of listeners) listener(stored);
      return campusBusiness;
    },
    react: async (id, kind, active, source) => {
      reactionCalls.push({ id, kind, active });
      stored = options.react ? await options.react(id, kind, active, source) : { ...stored, liked: active, likeCount: active ? 1 : 0 };
      return stored;
    },
    deletePost: async id => {
      deleted.push(id);
      if (options.failDelete) throw new Error('删除失败');
      if (options.deletePost) await options.deletePost(id);
      stored = null;
    },
    reportPost: async (id, reason) => { reports.push({ id, reason }); return options.reportPost ? options.reportPost() : { alreadyReported: false }; },
  };
  const wx = { showActionSheet: args => sheets.push(args), showModal: args => modals.push(args), showToast: args => toasts.push(args.title),
    navigateBack: () => routes.push('back'), switchTab: args => routes.push(args.url) };
  const page = { ...loadPostActions(users, square, wx, undefined, options.publishQueue), _visible: true, data: { user: account, posts: [{ ...stored }], ownPosts: [{ ...stored }], feedOffset: 1, postsOffset: 1 },
    setData(values, callback) { updates.push(values); applyPageData(this.data, values); callback?.(); }, requestLogin() { logins.push(true); } };
  return { page, sheets, modals, toasts, deleted, reports, routes, logins, reactionCalls, updates, listeners,
    emitPost(row) { stored = row; for (const listener of listeners) listener(row); },
    switchUser() { account = { _id: 'bob', accountId: '87654321' }; version++; },
  };
}
const event = { detail: { id: post._id, anchor: postMenuAnchor } };
test('校园动态业务状态菜单只给作者，确认后原位更新关联列表', async () => {
  const pending = { key: 'pending', label: '待解决', tone: 'blue' };
  const resolved = { key: 'resolved', label: '已解决', tone: 'gray' };
  const business = { version: 0, kind: 'help', current: pending, choices: [pending, resolved, { key: 'closed', label: '已关闭', tone: 'gray' }] };
  const f = fixture({ post: { scope: 'campus', campusBusiness: business } });
  f.page.startPostUpdates();
  const saving = f.page.managePost(event);
  assert.equal(f.page.data.postPopover.options.find(option => option.key === 'campus-status')?.label, '更改状态');
  await choosePostMenu(f.page, 'campus-status');
  assert.deepEqual(Array.from(f.page.data.postPopover.options, option => option.key), ['pending', 'resolved']);
  assert.equal(f.page.data.postPopover.selectedKey, 'pending');
  assert.equal(f.page.data.postPopover.top, postMenuAnchor.top + 7.25);
  await choosePostMenu(f.page, 'resolved');
  await saving;
  assert.equal(f.page.data.posts[0].campusBusiness.current.label, '已解决');
  assert.equal(f.page.data.ownPosts[0].campusBusiness.version, 1);
  const other = fixture({ post: { scope: 'campus', campusBusiness: business, isOwn: false, author: { accountId: '87654321' } } });
  const menu = other.page.managePost(event);
  assert.ok(!other.page.data.postPopover.options.some(option => option.key === 'campus-status'));
  other.page.closePostPopover(true);
  await menu;
  const rollback = f.page.managePost(event);
  await choosePostMenu(f.page, 'campus-status');
  assert.equal(f.page.data.postPopover.selectedKey, 'resolved');
  await choosePostMenu(f.page, 'pending');
  await rollback;
  assert.equal(f.page.data.posts[0].campusBusiness.current.key, 'pending');
});

test('普通动态的双箭头打开转发选项，新闻不打开，实时引用数量只更新对应字段', () => {
  const guest = fixture({ guest: true });
  guest.page.quotePost(event);
  assert.equal(guest.page.data.quoteOptions.closing, false);
  assert.equal(guest.logins.length, 0);
  assert.equal(guest.page.data.composerOpen, undefined);
  const news = fixture({ post: { contentType: 'news' } });
  news.page.quotePost(event);
  assert.equal(news.page.data.quoteOptions, undefined);

  const f = fixture();
  f.page.startPostUpdates(); f.emitPost({ ...post, liked: false, likeCount: 0, quoteCount: 2 });
  assert.equal(f.page.data.posts[0].quoteCount, 2); assert.equal(f.page.data.ownPosts[0].quoteCount, 2);
  assert.ok(f.updates.every(update => Object.keys(update).every(key => /quoteCount$/.test(key))));
});

test('带双箭头的普通动态页面共用一个转发面板，全球新闻没有接入', () => {
  const readPage = name => fs.readFileSync(path.join(__dirname, '../miniprogram/pages', name), 'utf8');
  for (const page of ['home/panel', 'profile/index', 'square-detail/index', 'history/index', 'bookmark-folder/index', 'search-results/index']) {
    const markup = readPage(page + '.wxml');
    assert.match(markup, /bind:quote="quotePost"/, page);
    assert.equal(Array.from(markup.matchAll(/<template is="quote-options"/g)).length, 1, page);
  }
  assert.doesNotMatch(readPage('global-news/index.wxml'), /bind:quote|quote-options/);
  const card = fs.readFileSync(path.join(__dirname, '../miniprogram/components/square-post/index.wxml'), 'utf8');
  assert.match(card, /post.contentType === 'news'.*catchtap="stopEvent".*\/images\/post-actions\/quote.svg/);
});

test('点选引用带原帖进入现有发布面板，游客走登录，旧会话不能打开编辑器', () => {
  for (const method of ['openComposer', 'publishPost']) {
    const { page } = fixture();
    const launched = [];
    page[method] = ({ quotePost }) => {
      assert.equal(page.data.quoteOptions, null);
      launched.push(quotePost._id);
    };
    page.quotePost(event);
    page.selectQuoteOption();
    page.selectQuoteOption();
    assert.deepEqual(launched, [post._id]);
  }

  const { page } = fixture();
  page.quotePost(event);
  page.selectQuoteOption();
  assert.equal(page.data.composerOpen, true);
  assert.equal(page.data.composerQuote._id, post._id);
  assert.equal(page.data.composerQuoteOwnerId, user._id);
  assert.equal(page.data.posts[0].quoted, undefined);

  const guest = fixture({ guest: true });
  guest.page.quotePost(event);
  guest.page.selectQuoteOption();
  assert.equal(guest.logins.length, 1);
  assert.equal(guest.page.data.composerOpen, undefined);

  const stale = fixture();
  stale.page.quotePost(event);
  stale.switchUser();
  stale.page.selectQuoteOption();
  assert.equal(stale.page.data.quoteOptions, null);
  assert.equal(stale.page.data.composerOpen, undefined);
});

test('使用影音内容只带入该动态的公开附件，纯文字和失效会话无法打开编辑器', () => {
  const file = 'cloud://test.bucket/square-media/bob/post/';
  const source = { media: [{ fileID: file + 'image.png', type: 'image' }, { fileID: file + 'video.mp4', type: 'video', poster: file + 'poster.jpg' }] };
  for (const method of ['openComposer', 'publishPost', 'fallback']) {
    const { page } = fixture({ post: source });
    if (method !== 'fallback') page[method] = ({ mediaImport }) => { page.data.composerMedia = mediaImport; };
    page.quotePost(event);
    assert.equal(page.data.quoteOptions.canUseMedia, true);
    page.selectMediaOption();
    assert.equal(page.data.quoteOptions, null);
    assert.equal(page.data.composerMedia.ownerId, user._id);
    assert.deepEqual(page.data.composerMedia.items.map(item => item.fileID), [file + 'image.png', file + 'video.mp4']);
    assert.equal(page.data.composerMedia.items[1].poster, file + 'poster.jpg');
    assert.equal(page.data.composerQuote || null, null);
  }
  const plain = fixture();
  plain.page.quotePost(event);
  assert.equal(plain.page.data.quoteOptions.canUseMedia, false);
  plain.page.selectMediaOption();
  assert.equal(plain.page.data.composerOpen, undefined);
  const stale = fixture({ post: source });
  stale.page.quotePost(event);
  stale.switchUser();
  stale.page.selectMediaOption();
  assert.equal(stale.page.data.composerOpen, undefined);
});

test('仅转发一次点击即加入现有发布队列，跳过编辑器和确认', () => {
  const submitted = [];
  const { page, logins, modals } = fixture({ publishQueue: { enqueuePostPublish(job) { submitted.push(job); return 'job'; } } });
  page.quotePost(event);
  page.selectRepostOption();
  page.selectRepostOption();
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].repostPostId, post._id);
  assert.equal(submitted[0].content, '');
  assert.equal(page.data.quoteOptions, null);
  assert.equal(page.data.composerOpen, undefined);
  assert.equal(logins.length, 0);
  assert.equal(modals.length, 0);
});

test('爱心与数量先于云端响应更新，快速取消可立即操作，只更新卡片两个字段', async () => {
  const completions = [];
  const f = fixture({ react: (id, kind, active) => new Promise(resolve => completions.push(() => resolve({ ...post, liked: active, likeCount: active ? 1 : 0 }))) });
  const likeEvent = { detail: { id: post._id, kind: 'like' } };
  const liking = f.page.reactPost(likeEvent);
  assert.equal(f.page.data.posts[0].liked, true); assert.equal(f.page.data.posts[0].likeCount, 1);
  assert.equal(f.page.data.ownPosts[0].liked, true);
  const cancelling = f.page.reactPost(likeEvent);
  assert.equal(f.page.data.posts[0].liked, false); assert.equal(f.page.data.posts[0].likeCount, 0);
  assert.deepEqual(f.reactionCalls.map(row => row.active), [true, false]);
  assert.ok(f.updates.every(update => Object.keys(update).every(key => /^(posts|ownPosts)\[0\]\.(liked|likeCount)$/.test(key))));
  completions[0](); await liking;
  assert.equal(f.page.data.posts[0].liked, false);
  completions[1](); await cancelling;
  assert.equal(f.page.data.posts[0].likeCount, 0); assert.equal(f.toasts.length, 0);
});

test('点赞失败回退并提示，切换账号后的迟到响应不修改新账号卡片', async () => {
  let fail;
  const f = fixture({ react: () => new Promise((resolve, reject) => { fail = reject; }) });
  const likeEvent = { detail: { id: post._id, kind: 'like' } };
  const pending = f.page.reactPost(likeEvent);
  assert.equal(f.page.data.posts[0].likeCount, 1);
  fail(new Error('保存失败')); await pending;
  assert.equal(f.page.data.posts[0].liked, false); assert.equal(f.page.data.posts[0].likeCount, 0);
  assert.deepEqual(f.toasts, ['保存失败']);
  let finish;
  const changed = fixture({ react: () => new Promise(resolve => { finish = resolve; }) });
  const old = changed.page.reactPost(likeEvent);
  changed.switchUser(); changed.page.data.user = { _id: 'bob' };
  changed.page.data.posts = [{ ...post, liked: false, likeCount: 15 }];
  finish({ ...post, liked: true, likeCount: 1 }); await old;
  assert.equal(changed.page.data.posts[0].liked, false); assert.equal(changed.page.data.posts[0].likeCount, 15);
});

test('书签即时上色与计数，失败回退时保留原点赞数量和图片', async () => {
  let fail;
  const images = ['cloud://example/photo'];
  const f = fixture({ post: { bookmarked: false, bookmarkCount: 0, liked: true, likeCount: 9, images },
    react: () => new Promise((resolve, reject) => { fail = reject; }) });
  f.page.data.bookmarks = [{ ...f.page.data.posts[0] }];
  const saving = f.page.reactPost({ detail: { id: post._id, kind: 'bookmark' } });
  assert.equal(f.page.data.posts[0].bookmarked, true);
  assert.equal(f.page.data.posts[0].bookmarkCount, 1);
  assert.equal(f.page.data.bookmarks[0].bookmarked, true);
  assert.equal(f.page.data.bookmarks[0].bookmarkCount, 1);
  assert.equal(f.page.data.posts[0].likeCount, 9);
  assert.ok(f.updates.every(update => Object.keys(update).every(key => /\.(bookmarked|bookmarkCount)$/.test(key))));
  fail(new Error('保存失败'));
  await saving;
  assert.equal(f.page.data.posts[0].bookmarked, false);
  assert.equal(f.page.data.posts[0].bookmarkCount, 0);
  assert.deepEqual(f.page.data.posts[0].images, images);
  assert.equal(f.page.data.posts[0].liked, true);
});

test('可见页面订阅共享点赞结果，离开解除订阅，不覆盖其他卡片字段或旧账号', () => {
  const f = fixture({ post: { replyCount: 7 } });
  f.page.startPostUpdates(); f.page.startPostUpdates(); assert.equal(f.listeners.size, 1);
  f.emitPost({ ...post, liked: true, likeCount: 5, replyCount: 99 });
  assert.equal(f.page.data.posts[0].liked, true); assert.equal(f.page.data.posts[0].likeCount, 5);
  assert.equal(f.page.data.posts[0].replyCount, 7);
  f.switchUser(); f.emitPost({ ...post, liked: false, likeCount: 20 });
  assert.equal(f.page.data.posts[0].likeCount, 5);
  f.page.stopPostUpdates(); assert.equal(f.listeners.size, 0);
});

test('自己的动态有删除和数据分析入口；确认删除后调用云端，成功后静默同步列表', async () => {
  const f = fixture();
  let pending = f.page.managePost(event);
  assert.deepEqual(Array.from(f.page.data.postPopover.options, item => item.label), ['编辑动态', '查看数据分析', '删除动态']);
  const choosing = choosePostMenu(f.page, 'delete');
  assert.equal(f.page.data.postPopover.closing, true); assert.equal(f.modals.length, 0);
  await choosing;
  f.modals[0].success({ confirm: false }); await pending;
  assert.equal(f.deleted.length, 0); assert.equal(f.page.data.posts.length, 1);
  pending = f.page.managePost(event);
  const active = f.page.data.postPopover;
  await f.page.managePost(event); assert.equal(f.page.data.postPopover, active);
  await choosePostMenu(f.page, 'delete');
  f.modals[1].success({ confirm: true }); await pending;
  assert.deepEqual(f.deleted, [post._id]);
  assert.equal(f.page.data.posts.length, 0); assert.equal(f.page.data.ownPosts.length, 0);
  assert.equal(f.page.data.feedOffset, 0); assert.equal(f.page.data.postsOffset, 0);
  assert.deepEqual(f.toasts, []);
  const placeholder = fixture();
  const analytics = placeholder.page.managePost(event);
  await choosePostMenu(placeholder.page, 'analytics');
  await analytics;
  assert.deepEqual([placeholder.deleted, placeholder.modals, placeholder.toasts, placeholder.routes], [[], [], [], []]);
});

test('自己的动态菜单支持编辑，原位更新内容并显示编辑于时间', async () => {
  const { postView } = require('../miniprogram/utils/post-view');
  const { fixture: cloudFixture } = require('./helpers/certification-fixture');
  const f = fixture();
  let openedEdit = null;
  f.page.openComposer = payload => { openedEdit = payload; };
  const pending = f.page.managePost(event);
  await choosePostMenu(f.page, 'edit');
  await pending;
  assert.equal(openedEdit?.editPost?._id, post._id);

  // 订阅收到编辑后的动态时原位更新正文与“编辑于”时间，不移动位置。
  f.page.startPostUpdates();
  const editedAt = new Date(Date.now() - 120000);
  f.emitPost({ ...post, content: '已修改正文', fullContent: '已修改正文', editedAt });
  assert.equal(f.page.data.posts[0]._id, post._id);
  assert.equal(f.page.data.posts[0].content, '已修改正文');
  assert.equal(f.page.data.posts[0].timeText, '编辑于2分钟');
  assert.match(f.page.data.posts[0].exactTime, /^编辑于\d{4}年/);
  assert.equal(postView({ createdAt: new Date(Date.now() - 120000) }).timeText, '2分钟');
  f.page.stopPostUpdates();

  // 云端 editSquarePost 校验作者、保留 createdAt 与 sortKey、写入 editedAt，且支持复用原图。
  const cf = cloudFixture({
    checkText: async text => !text.includes('违禁'),
    processSquareImages: async files => files.map((_, i) => `cloud://test.bucket/square-media/new_${i}.jpg`),
  });
  const alice = await cf.login();
  await cf.login(cf.bob);
  const first = await cf.handle({ action: 'publishSquarePost', post: { content: '第一条动态', requestId: 'test-edit-req-000001', scope: 'square' } }, cf.alice);
  await new Promise(resolve => setTimeout(resolve, 5));
  const second = await cf.handle({ action: 'publishSquarePost', post: { content: '第二条动态', requestId: 'test-edit-req-000002', scope: 'square' } }, cf.alice);
  assert.equal(first.success, true);
  assert.equal(second.success, true);
  const originalDoc = cf.squarePosts.get(first.square.post._id);
  const originalSortKey = originalDoc.sortKey;
  const originalCreatedAt = originalDoc.createdAt;

  const forbidden = await cf.handle({ action: 'editSquarePost', post: { postId: first.square.post._id, content: '别人想改' } }, cf.bob);
  assert.equal(forbidden.code, 'FORBIDDEN');
  const rejected = await cf.handle({ action: 'editSquarePost', post: { postId: first.square.post._id, content: '含违禁词' } }, cf.alice);
  assert.equal(rejected.code, 'CONTENT_REJECTED');
  const tooLong = await cf.handle({ action: 'editSquarePost', post: { postId: first.square.post._id, content: '字'.repeat(151) } }, cf.alice);
  assert.equal(tooLong.code, 'INVALID_POST');

  const edited = await cf.handle({ action: 'editSquarePost', post: { postId: first.square.post._id, content: '第一条已修改', declaration: 'opinion' } }, cf.alice);
  assert.equal(edited.success, true, edited.message);
  assert.equal(edited.square.post.content, '第一条已修改');
  assert.equal(edited.square.post.declaration, 'opinion');
  assert.ok(edited.square.post.editedAt);
  const updatedDoc = cf.squarePosts.get(first.square.post._id);
  assert.equal(updatedDoc.sortKey, originalSortKey);
  assert.equal(updatedDoc.createdAt, originalCreatedAt);

  // 列表顺序保持不变：第二条仍在第一条前面。
  const list = await cf.handle({ action: 'listSquarePosts' }, cf.alice);
  assert.deepEqual(list.square.items.map(item => item._id), [second.square.post._id, first.square.post._id]);
  assert.ok(list.square.items[1].editedAt);
});

test('删除当前评论面板所属动态会关闭面板；云端失败不清理内容或提示成功', async () => {
  const f = fixture(); f.page.data.commentPostId = post._id;
  const pending = f.page.managePost(event);
  await choosePostMenu(f.page, 'delete'); f.modals[0].success({ confirm: true }); await pending;
  assert.equal(f.page.data.commentPostId, ''); assert.equal(f.routes.length, 0);
  const failed = fixture({ failDelete: true });
  const deleting = failed.page.managePost(event);
  await choosePostMenu(failed.page, 'delete'); failed.modals[0].success({ confirm: true }); await deleting;
  assert.equal(failed.page.data.posts.length, 1); assert.deepEqual(failed.toasts, ['删除失败']);
});

test('快速确认等待真实粒子出现才请求删除，云端拒绝后恢复原卡片', async () => {
  let rejectDelete;
  const f = fixture({ deletePost: () => new Promise((resolve, reject) => { rejectDelete = reject; }) });
  const card = f.page.data.posts[0];
  f.page.postRemovalTarget = () => 'home';
  f.page.currentView = () => true;
  f.page.interactionBlocked = () => false;
  const canvas = controlRemovalCanvas(f.page, { width: 375, height: 210, top: 120, bottom: 330 });
  const deleting = f.page.managePost(event);
  await choosePostMenu(f.page, 'delete');
  assert.equal(f.page.data.postRemoval, undefined);
  assert.deepEqual(f.deleted, []);
  f.modals[0].success({ confirm: true });
  await new Promise(setImmediate);
  assert.equal(f.page.data.postRemoval.phase, 'prepare');
  assert.deepEqual(f.deleted, []);
  await canvas.finishCapture();
  assert.equal(f.page.data.postRemoval.phase, 'scatter');
  assert.deepEqual(f.deleted, []);
  canvas.renderFrame(30);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.deleted, [post._id]);
  assert.equal(f.page.data.posts[0], card);
  assert.deepEqual(f.toasts, []);
  rejectDelete(new Error('删除失败'));
  await deleting;
  assert.equal(f.page.data.postRemoval, null);
  assert.equal(f.page.data.posts[0], card);
  assert.deepEqual(f.toasts, ['删除失败']);
});

test('活动卡片飞散画面无法准备时仍提交删除，等云端确认后移除', async () => {
  let confirmDelete;
  const f = fixture({ post: { scope: 'campus', campusSection: 'events' },
    deletePost: () => new Promise(resolve => { confirmDelete = resolve; }) });
  f.page.postRemovalTarget = () => 'home';
  f.page.currentView = () => true;
  f.page.interactionBlocked = () => false;
  const canvas = controlRemovalCanvas(f.page, { width: 375, height: 210, top: 120, bottom: 330 });
  const deleting = f.page.managePost(event);
  await choosePostMenu(f.page, 'delete');
  f.modals[0].success({ confirm: true });
  await canvas.finishCapture(null);
  assert.deepEqual(f.deleted, [post._id]);
  assert.equal(f.page.data.posts.length, 1);
  assert.equal(f.page.data.postRemoval, null);
  assert.deepEqual(f.toasts, []);
  confirmDelete();
  await deleting;
  assert.equal(f.page.data.posts.length, 0);
});

test('别人的动态提供举报而非删除，选择原因并确认后真实提交；切账号撤销旧确认', async () => {
  const f = fixture({ post: { isOwn: false, author: { accountId: '87654321' } } });
  const pending = f.page.managePost(event);
  assert.deepEqual(Array.from(f.page.data.postPopover.options, item => item.label), ['减少推荐', '举报动态']);
  await choosePostMenu(f.page, 'report');
  assert.equal(f.page.data.postPopover.label, '举报原因');
  assert.equal(f.page.data.postPopover.top, postMenuAnchor.top + 7.25);
  await choosePostMenu(f.page, 'abuse');
  f.modals[0].success({ confirm: true }); await pending;
  assert.deepEqual(f.reports, [{ id: post._id, reason: 'abuse' }]); assert.equal(f.deleted.length, 0);
  assert.deepEqual(f.toasts, ['举报已提交']);
  assert.equal(f.sheets.length, 0);
  const placeholder = fixture({ post: { isOwn: false, author: { accountId: '87654321' } } });
  const less = placeholder.page.managePost(event);
  await choosePostMenu(placeholder.page, 'less');
  await less;
  assert.deepEqual([placeholder.reports, placeholder.modals, placeholder.toasts, placeholder.routes], [[], [], [], []]);
  const switched = fixture(); const deleting = switched.page.managePost(event);
  await choosePostMenu(switched.page, 'delete');
  switched.switchUser(); switched.modals[0].success({ confirm: true }); await deleting;
  assert.equal(switched.deleted.length, 0); assert.equal(switched.toasts.length, 0);
});

test('未登录管理动态时打开登录，保留删除和举报入口的身份校验', async () => {
  const guest = fixture({ guest: true }); await guest.page.managePost(event);
  assert.equal(guest.logins.length, 1); assert.equal(guest.sheets.length, 0);
});

test('动态举报等待云端确认，失败没有成功提示，换号后不提示旧结果', async () => {
  for (const outcome of ['failure', 'duplicate', 'switched']) {
    let settle, reject;
    const f = fixture({ post: { isOwn: false, author: { accountId: '87654321' } },
      reportPost: () => new Promise((resolve, fail) => { settle = resolve; reject = fail; }) });
    const pending = f.page.managePost(event);
    await choosePostMenu(f.page, 'report');
    await choosePostMenu(f.page, 'spam');
    f.modals[0].success({ confirm: true });
    await new Promise(setImmediate);
    assert.equal(f.reports.length, 1);
    assert.deepEqual(f.toasts, []);
    if (outcome === 'switched') f.switchUser();
    if (outcome === 'failure') reject(new Error('网络故障'));
    else settle({ alreadyReported: outcome === 'duplicate' });
    await pending;
    assert.deepEqual(f.toasts, outcome === 'switched' ? [] : [outcome === 'failure' ? '网络故障' : '你已举报过这条动态']);
  }
});


test('引用蓝色状态只更新对应字段，三类列表同步且未确认操作不改变颜色', () => {
  const f = fixture(); f.page.data.quotePosts = [{ ...post }];
  f.page.quotePost(event); assert.equal(f.page.data.posts[0].quoted, undefined);
  f.page.startPostUpdates();
  f.updates.length = 0;
  f.emitPost({ ...post, liked: false, likeCount: 0, quoted: true });
  for (const key of ['posts', 'ownPosts', 'quotePosts']) assert.equal(f.page.data[key][0].quoted, true);
  assert.ok(f.updates.every(update => Object.keys(update).every(key => /\.quoted$/.test(key))));
  f.switchUser(); f.emitPost({ ...post, quoted: false });
  assert.equal(f.page.data.posts[0].quoted, true);
  const template = fs.readFileSync(path.join(__dirname, '../miniprogram/components/square-post/index.wxml'), 'utf8');
  assert.match(template, /post\.quoted \? '-active' : ''/);
  const normal = fs.readFileSync(path.join(__dirname, '../miniprogram/images/post-actions/quote.svg'), 'utf8');
  const active = fs.readFileSync(path.join(__dirname, '../miniprogram/images/post-actions/quote-active.svg'), 'utf8');
  assert.equal(active.trim(), normal.replace('#536471', '#0088FF').trim());
});

test('动态更多菜单贴齐第一笔上沿，保留图标中心和屏幕边界', async () => {
  const { page } = fixture();
  for (const [top, size] of [[120.5, 17], [300, 20.4], [640, 17]]) {
    const anchor = { left: 330, width: size, top, bottom: top + size, height: size };
    const pending = page.managePost({ detail: { ...event.detail, anchor } });
    const menu = page.data.postPopover;
    assert.equal(menu.top, Math.min(top + size / 3 - .75, 667 - menu.height - 12));
    assert.ok(Math.abs(menu.top + menu.originY - (top + size / 2)) < .001);
    page.closePostPopover(true);
    await pending;
  }
});
