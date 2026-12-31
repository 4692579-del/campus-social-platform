const { loadWxModule, runSource } = require('./helpers/vm-source');
const { loadPostActions, applyPageData, choosePostMenu, postMenuAnchor, controlRemovalCanvas } = require('./helpers/post-actions-fixture');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describeUser } = require('../miniprogram/utils/user-role');

const user = { _id: 'alice', nickname: '本人', role: 'user', certificationStatus: 'unverified' };
const post = { _id: 'p_' + 'a'.repeat(40), content: '本人的广场动态', author: { nickname: '本人' }, createdAt: '2026-11-17T06:00:00Z', liked: false, likeCount: 0 };
const result = { items: [post], hasMore: false, nextOffset: 1 };
const event = key => ({ currentTarget: { dataset: { key } } });
const dropdown = kind => ({ currentTarget: { dataset: { kind } } });
const scopeTap = (tab, scope) => ({ currentTarget: { dataset: { tab } }, detail: { key: scope } });
function measureProfileMenu(page) {
  page.createSelectorQuery = () => ({
    selectors: [],
    select(selector) { this.selectors.push(selector); return this; },
    selectAll(selector) { return this.select(selector); },
    boundingClientRect() { return this; },
    scrollOffset() { return this; },
    exec(callback) {
      if (!callback) return;
      if (!this.selectors[0].endsWith(' .content-tab-label')) { callback([]); return; }
      const left = this.selectors[0].startsWith('.content-tab-album ') ? 281.25 :
        this.selectors[0].startsWith('.content-tab-reposts ') ? 187.5 : 0;
      callback([{ left: left + 43, width: 16, top: 180.5, bottom: 197.5 }]);
    },
  });
}
function fixture(options = {}) {
  let definition, cached = options.cached || null, current = { ...user }, albumCache = options.albumCache || null, quoteCache = options.quoteCache || null, session = 0;
  let repostCache = options.repostCache || null;
  const calls = [], routes = [], statsListeners = new Set();
  const users = { getCachedUser: () => current, getSessionVersion: () => session, restore: async () => current };
  const square = {
    cachedOwnFeed: type => type === 'quotes' ? quoteCache : type === 'reposts' ? repostCache : cached, cachedPost: () => null,
    cachedAlbum: () => albumCache,
    cachedPublicContent: () => null,
    listPublicContent: (_account, kind, args) => { calls.push({ ...args, kind }); return options.publicContent(kind, args); },
    album: async args => { calls.push({ album: true, ...args }); albumCache = options.album ? await options.album(args) : { items: [], hasMore: false, nextOffset: 0 }; return albumCache; },
    cachedProfileVideos: () => options.cachedVideos || null,
    listProfileVideos: async (accountId, args) => { calls.push({ videos: true, accountId, ...args }); return options.videos ? options.videos(args) : { items: [], hasMore: false, nextCursor: '' }; },
    list: async args => {
      calls.push(args);
      if (args.postType === 'quotes') { quoteCache = options.quotes ? await options.quotes(args) : { items: [], hasMore: false, nextOffset: 0 }; return quoteCache; }
      if (args.postType === 'reposts') { repostCache = options.reposts ? await options.reposts(args) : { items: [], hasMore: false, nextOffset: 0 }; return repostCache; }
      cached = options.list ? await options.list(args) : result; return cached;
    },
    react: async () => ({ ...post, liked: true, likeCount: 1 }),
    cachedOwnStats: () => options.cachedStats || null,
    getOwnStats: options.getOwnStats,
    reportUser: options.reportUser,
    subscribeOwnStats(listener) { statsListeners.add(listener); return () => statsListeners.delete(listener); },
  };
  const wx = { getWindowInfo: () => ({ statusBarHeight: 44 }), getMenuButtonBoundingClientRect: () => ({ top: 52, height: 32 }),
      navigateTo: args => routes.push(args.url), showToast: options.showToast || (() => {}),
      createSelectorQuery: () => ({ in() { return this; }, select() { return this; }, boundingClientRect(fn) { this.resolve = fn; return this; }, scrollOffset() { return this; }, exec() { this.resolve?.(postMenuAnchor); } }), showModal: options.showModal, stopPullDownRefresh() {} };
  runSource(path.join(__dirname, '../miniprogram/pages/profile/index.js'), {
    Page: value => { definition = value; }, setTimeout: options.setTimeout || setTimeout, clearTimeout: options.clearTimeout || clearTimeout,
    require: name => name.endsWith('/dock-transparency') ? require('../miniprogram/utils/dock-transparency') : name.endsWith('/glass-dialog') ? loadWxModule('utils/glass-dialog.js', wx) : name.includes('display-patch') ? require('../miniprogram/utils/display-patch') :
      name.includes('label-indicator') ? require('../miniprogram/utils/label-indicator') : name.includes('post-removal-motion') ? require('../miniprogram/utils/post-removal-motion') : name.includes('cui-refresh-drawing') ? require('../miniprogram/utils/cui-refresh-drawing') : name.includes('profile-navigation') ? require('../miniprogram/pages/profile/profile-navigation') : name.includes('post-actions') ? loadPostActions(users, square, wx) : name.includes('services/square') ? square : name.includes('user-role') ? { describeUser } :
      name.includes('post-view') ? require('../miniprogram/utils/post-view') : name.endsWith('/utils/interests') ? require('../miniprogram/utils/interests') : name.includes('account-menu') ? require('../miniprogram/utils/account-menu') : name.includes('post-images') ? { resolveVideoPlayback: options.resolveVideoPlayback } :
      name.includes('publish-queue') ? { onPublished: () => () => {}, isDraftPublishing: () => false } :
        name.endsWith('/campus') ? require('../miniprogram/utils/campus') : name.includes('post-drafts') ? options.drafts : name.includes('history-card') ? require('../miniprogram/utils/history-card') : users,
    wx,
  });
  const page = { ...definition, data: structuredClone(definition.data), setData(values, callback) { applyPageData(this.data, values); callback?.(); } };
  return { page, calls, routes, statsListeners, setUser: value => { if ((current && current._id) !== (value && value._id)) { session++; cached = null; albumCache = null; quoteCache = null; repostCache = null; options.cachedStats = null; } current = value; page.applyUser(value); } };
}

test('本人主页最右侧草稿使用板块胶囊，只能继续编辑当前账号的草稿', () => {
  const entry = { id: 'draft-one', content: '草稿内容', images: [] };
  const owners = [], timers = [];
  const { page } = fixture({ setTimeout(run, delay) { if (delay !== 80) return timers.push({ run, delay }); }, clearTimeout() {}, drafts: {
    list(owner) { owners.push(owner); return [entry]; },
    get(owner, id) { owners.push(owner); return id === entry.id ? entry : undefined; },
  } });
  page.onLoad();
  measureProfileMenu(page);
  const owner = page.data.user._id;
  assert.deepEqual(Array.from(page.data.contentTabs, tab => tab.key), ['posts', 'replies', 'reposts', 'album', 'drafts']);
  page.selectContent(event('drafts'));
  assert.equal(page.data.selectedContent, 'drafts');
  assert.equal(page.data.contentIndex, 4);
  assert.match(page.data.labelIndicatorStyle, /90% - 40rpx.*64rpx/);
  assert.equal(page.data.postScope, 'square');
  assert.equal(page.data.draftColumns[0].cards[0].title, entry.content);

  page.selectContent(event('drafts'));
  assert.equal(page.data.postPopover, null);
  assert.deepEqual(Array.from(page.data.profileScopeOptions, option => option.label), ['动态广场', '校园圈']);
  const tap = { currentTarget: { dataset: { id: entry.id } } };
  page.continueDraft(tap);
  page.continueDraft(tap);
  assert.equal(page.data.draftPressId, entry.id);
  assert.equal(page.data.composerOpen, false);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delay, 254);
  timers.shift().run();
  assert.equal(page.data.draftPressId, '');
  assert.equal(page.data.composerOpen, true);
  assert.equal(page.data.composerDraftId, entry.id);
  assert.equal(page.data.composerDraftOwnerId, owner);
  page.closeComposer({ detail: {} });
  assert.equal(page.data.composerDraftId, '');
  assert.deepEqual(owners, [owner, owner, owner]);
  page.continueDraft(tap);
  page.selectProfileScope(scopeTap('drafts', 'campus'));
  assert.equal(page.data.postScope, 'square');
  assert.equal(page.data.draftScope, 'campus');
  assert.equal(page.data.draftColumns.length, 0);
  assert.equal(page.currentDraftOwner(), '');
  page.loadDrafts();
  timers.shift().run();
  assert.equal(page.data.draftPressId, '');
  assert.equal(page.data.composerOpen, false);
  page.selectContent(event('posts'));
  page.setData({ isVisitor: true });
  page.selectContent(event('drafts'));
  page.openDraft(owner, entry.id);
  assert.equal(page.data.selectedContent, 'posts');
  assert.equal(owners.length, 3);
});

test('访客主页菜单在确认后才提交用户举报，取消和过期确认不写数据', async () => {
  const reports = [], toasts = [], confirmations = [];
  let confirmReport;
  const f = fixture({
    showModal: args => confirmations.push(args),
    reportUser: (...args) => { reports.push(args); return new Promise(resolve => { confirmReport = resolve; }); },
    showToast: args => toasts.push(args.title),
  });
  const settle = () => new Promise(setImmediate);
  const keys = () => Array.from(f.page.data.postPopover.options, option => option.key);
  f.page.onLoad();
  await f.page.openProfileUserMenu();
  assert.equal(f.page.data.postPopover, null);
  Object.assign(f.page.data, { isVisitor: true, profileUser: { accountId: '10000002' }, navActionsOpacity: 0 });
  await f.page.openProfileUserMenu();
  assert.equal(f.page.data.postPopover, null);
  f.page.data.navActionsOpacity = 1;
  const canceled = f.page.openProfileUserMenu();
  await settle(); await f.page.openProfileUserMenu();
  assert.deepEqual(keys(), ['report', 'block']);
  const menu = f.page.data.postPopover;
  assert.equal(menu.circle, true);
  assert.equal(menu.left + menu.originX, postMenuAnchor.left + postMenuAnchor.width / 2);
  assert.equal(menu.top + menu.originY, (postMenuAnchor.top + postMenuAnchor.bottom) / 2);
  assert.match(menu.material, /--transfer:blur/);
  assert.match(menu.motion, /--box0:/);
  await choosePostMenu(f.page, 'block');
  confirmations.shift().success({ confirm: false }); await canceled;
  assert.deepEqual(reports, []);
  assert.deepEqual(toasts, []);
  const dismissed = f.page.openProfileUserMenu();
  await settle(); f.page.closePostPopover(true);
  await dismissed;
  assert.equal(f.page.data.postPopover, null);
  const pickReport = async () => {
    await settle();
    const closing = choosePostMenu(f.page, 'report');
    assert.match(f.page.data.postPopover.motion, /--out-end:/);
    await closing;
    assert.equal(f.page.data.postPopover.circle, true);
    assert.deepEqual(Array.from(f.page.data.postPopover.options, option => option.label), ['垃圾广告', '违法违规', '色情低俗', '辱骂骚扰', '其他问题']);
    await choosePostMenu(f.page, 'spam');
  };
  const first = f.page.openProfileUserMenu();
  await pickReport();
  assert.deepEqual(reports, []);
  confirmations.shift().success({ confirm: true }); await settle();
  assert.deepEqual(reports, [['10000002', 'spam']]);
  assert.deepEqual(toasts, []);
  confirmReport({ alreadyReported: false }); await first;
  assert.equal(toasts.at(-1), '举报已提交');
  const stale = f.page.openProfileUserMenu();
  await pickReport();
  f.page._visible = false;
  confirmations.shift().success({ confirm: true }); await stale;
  assert.equal(reports.length, 1);
  f.page._visible = true;
  const late = f.page.openProfileUserMenu();
  await settle();
  f.page.cancelPublicReads = () => {};
  f.page.onHide();
  await late;
  assert.equal(f.page.data.postPopover, null);
  assert.equal(reports.length, 1);
});

test('本人主页首帧复用侧栏获赞缓存，统计失效后只更新数字，失败保留已有值', async () => {
  let fail = false, receivedLikes = 8;
  const options = { cached: result, cachedStats: { receivedLikes: 5 }, async getOwnStats() {
    if (fail) throw new Error('offline');
    return options.cachedStats = { receivedLikes };
  } };
  const f = fixture(options);
  f.page.onLoad();
  assert.equal(f.page.data.likeCount, 5);
  await f.page.onShow();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.page.data.likeCount, 8);
  const posts = f.page.data.ownPosts;
  receivedLikes = 9;
  await [...f.statsListeners][0]();
  assert.equal(f.page.data.likeCount, 9);
  assert.equal(f.page.data.ownPosts, posts);
  fail = true;
  await [...f.statsListeners][0]();
  assert.equal(f.page.data.likeCount, 9);
  f.page.onHide();
  assert.equal(f.statsListeners.size, 0);
});

test('本人主页的迟到获赞请求不能覆盖另一账号', async () => {
  let finish;
  const f = fixture({ getOwnStats: () => new Promise(resolve => { finish = resolve; }) });
  f.page.onLoad();
  assert.equal(f.page.data.likeCount, '—');
  f.page._visible = true;
  const pending = f.page.refreshOwnLikes(), resolveAlice = finish;
  f.setUser({ ...user, _id: 'bob' });
  resolveAlice({ receivedLikes: 99 });
  await pending;
  assert.equal(f.page.data.likeCount, '—');
  finish({ receivedLikes: 0 });
  await Promise.resolve();
  assert.equal(f.page.data.likeCount, 0);
});

test('个人主页发布打开原位面板，取消回到原个人主页，不跳转或清空动态', () => {
  const f = fixture({ cached: result }); f.page.onLoad(); f.page.publishPost();
  assert.equal(f.page.data.composerOpen, true); assert.equal(f.routes.length, 0);
  assert.equal(f.page.interactionBlocked(), true);
  f.page.closeComposer({ detail: { published: false } });
  assert.equal(f.page.data.composerOpen, false); assert.equal(f.routes.length, 0);
  assert.equal(f.page.data.ownPosts[0]._id, post._id);
});

test('个人相册同步预填缓存，后台失败保留图片；分页与账号切换不让迟到响应串号', async () => {
  const photo = { _id: 'photo', fileID: 'cloud://test.bucket/square-media/alice/photo.jpg' };
  let finish, attempts = 0;
  const f = fixture({ albumCache: { items: [photo], hasMore: true, nextOffset: 20 }, album: async args => {
    if (++attempts === 1) throw new Error('网络失败');
    assert.equal(args.offset, 20);
    return new Promise(resolve => { finish = resolve; });
  } });
  f.page.onLoad(); await f.page.selectContent(event('album'));
  assert.equal(f.page.data.albumImages[0]._id, 'photo'); assert.equal(f.page.data.albumError, '网络失败');
  const pending = f.page.loadMoreOwnPosts();
  f.page.onHide(); f.setUser({ ...user, _id: 'bob' });
  finish({ items: [photo], hasMore: false, nextOffset: 21 }); await pending;
  assert.equal(f.page.data.albumImages.length, 0); assert.equal(f.page.data.albumError, '');
});

test('个人主页视频复用第四项位置，播放和动态详情分开，视频分页保留相册', async () => {
  const photo = { _id: 'photo', fileID: 'cloud://test.bucket/square-media/alice/photo.jpg' };
  const album = { items: [photo], hasMore: true, nextOffset: 20 };
  const video = { _id: `${post._id}_0`, postId: post._id, fileID: 'cloud://test.bucket/square-media/alice/video.mp4', content: '视频正文', createdAt: post.createdAt };
  let finish;
  const f = fixture({ albumCache: album, album: async () => album, videos: ({ cursor }) => ({ items: [video], hasMore: !cursor, nextCursor: cursor ? '' : 'older' }),
    resolveVideoPlayback: () => new Promise(resolve => { finish = resolve; }) });
  f.page.onLoad();
  measureProfileMenu(f.page);
  await f.page.toggleProfileDropdown(dropdown('media'));
  assert.equal(f.page.data.selectedContent, 'posts');
  assert.equal(f.page.data.postPopover, null);
  const postsIndicator = f.page.data.labelIndicatorStyle;
  await f.page.selectContent(event('album'));
  assert.equal(f.page.data.postPopover, null);
  assert.match(postsIndicator, /10% \+ 40rpx.*64rpx/);
  assert.match(f.page.data.labelIndicatorStyle, /70% - 26rpx.*79rpx/);
  const markup = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/profile/index.wxml'), 'utf8');
  assert.match(markup, /<text class="content-tab-label">/);
  assert.match(markup, /wx:if="{{item.menuKind && !profileBlocked}}" class="profile-dropdown-trigger"[^>]*aria-hidden="{{selectedContent !== item.key}}"/);
  assert.equal(f.page.data.contentIndex, 3);
  const images = f.page.data.albumImages;
  const firstMenu = f.page.selectContent(event('album'));
  await Promise.resolve();
  assert.equal(f.page.data.postPopover.kind, 'media');
  assert.equal(f.page.data.postPopover.left + f.page.data.postPopover.originX, 281.25 + 51);
  assert.equal(f.page.data.postPopover.selectedKey, 'album');
  assert.equal(f.page.data.postPopover.secondaryOptions, undefined);
  assert.deepEqual(Array.from(f.page.data.postPopover.options, option => option.label), ['相册', '视频']);
  await choosePostMenu(f.page, 'videos', 'media');
  await firstMenu;
  assert.equal(f.page.data.mediaTab, 'videos');
  assert.equal(f.page.data.selectedContent, 'album');
  assert.equal(f.page.data.contentIndex, 3);
  assert.equal(f.page.data.videos[0].content, '视频正文');
  assert.match(f.page.data.videos[0].timeText, /11月17日/);
  await f.page.loadMoreOwnPosts();
  assert.equal(f.calls.at(-1).cursor, 'older');
  assert.equal(f.calls.filter(call => call.album).length, 1);
  assert.equal(f.page.data.albumImages, images);
  const tap = { currentTarget: { dataset: { id: video._id, post: post._id } } };
  const playing = f.page.playProfileVideo(tap);
  assert.equal(f.page.data.videoPlayback.id, video._id);
  assert.equal(f.routes.length, 0);
  finish('https://example.com/video.mp4'); await playing;
  assert.equal(f.page.data.videoPlayback.src, 'https://example.com/video.mp4');
  f.page.openVideoPost(tap);
  assert.equal(f.page.data.videoPlayback, null);
  assert.equal(f.routes[0], `/pages/square-detail/index?id=${post._id}`);
  const late = f.page.playProfileVideo(tap);
  const secondMenu = f.page.toggleProfileDropdown(dropdown('media'));
  finish('https://example.com/late.mp4'); await late;
  assert.equal(f.page.data.videoPlayback, null);
  const beforeCampus = f.calls.length;
  f.page.selectProfileScope(scopeTap('album', 'campus'));
  assert.equal(f.page.data.mediaScope, 'square');
  await choosePostMenu(f.page, 'videos', 'media');
  await secondMenu;
  f.page.selectProfileScope(scopeTap('album', 'campus'));
  const campusMenu = f.page.toggleProfileDropdown(dropdown('media'));
  await Promise.resolve();
  await choosePostMenu(f.page, 'album', 'media');
  await campusMenu;
  assert.equal(f.page.data.mediaTab, 'album');
  assert.equal(f.page.data.mediaScope, 'campus');
  assert.equal(f.page.data.postPopover, null);
  await f.page.loadMoreOwnPosts();
  await f.page.retryProfileVideos();
  assert.equal(f.calls.length, beforeCampus);
  assert.equal(f.page.data.albumImages.length, 0);
  assert.equal(f.page.data.profileScopeViews.square.albumImages, images);
  await f.page.selectProfileScope(scopeTap('album', 'square'));
  assert.equal(f.page.data.mediaScope, 'square');
  assert.equal(f.page.data.albumImages, images);
  const pendingMenu = f.page.toggleProfileDropdown(dropdown('media'));
  f.page.onHide();
  await pendingMenu;
  assert.equal(f.page.data.postPopover, null);
});

test('引用菜单仅切换类型，板块胶囊独立切换，换账号清除旧选择', async () => {
  const quote = { ...post, _id: 'p_' + 'b'.repeat(40), quotePostId: post._id };
  const quotes = { items: [quote], hasMore: true, nextOffset: 20 };
  const repost = { ...post, _id: 'p_' + 'd'.repeat(40), declaration: 'repost', repostPostId: post._id };
  const { page, calls, setUser } = fixture({ quoteCache: quotes, quotes: async () => quotes,
    reposts: ({ offset }) => ({ items: [repost], hasMore: !offset, nextOffset: offset ? 2 : 1 }) });
  page.onLoad();
  measureProfileMenu(page);
  await page.toggleProfileDropdown(dropdown('reposts'));
  assert.equal(page.data.postPopover, null);
  await page.selectContent(event('reposts'));
  const cards = page.data.quotePosts;
  const indicator = page.data.labelIndicatorStyle;
  assert.match(indicator, /50%.*79rpx/);

  const menu = page.toggleProfileDropdown(dropdown('reposts'));
  await Promise.resolve();
  assert.equal(page.data.postPopover.centered, true);
  assert.equal(page.data.postPopover.top, 180.5);
  assert.equal(page.data.postPopover.left + page.data.postPopover.originX, 187.5 + 51);
  assert.ok(Math.abs(page.data.postPopover.originX - page.data.postPopover.width / 2) < .001);
  assert.equal(page.data.postPopover.selectedKey, 'quotes');
  assert.equal(page.data.postPopover.secondaryOptions, undefined);
  assert.deepEqual(Array.from(page.data.postPopover.options, option => option.label), ['引用', '转发']);
  const quoteCallCount = calls.length;
  await choosePostMenu(page, 'reposts', 'reposts');
  await menu;
  await page.loadMoreOwnPosts();
  assert.deepEqual(calls.slice(quoteCallCount).map(call => [call.postType, call.offset]), [['reposts', 0], ['reposts', 1]]);
  assert.equal(page.data.repostPosts[0]._id, repost._id);
  assert.equal(page.data.repostPosts[0].declarationText, '内容为转载信息');
  assert.equal(page.data.repostTab, 'reposts');
  assert.equal(page.data.contentIndex, 2);
  assert.equal(page.data.labelIndicatorStyle, indicator);
  assert.equal(page.data.quotePosts, cards);
  const markup = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/profile/index.wxml'), 'utf8');
  assert.match(markup, /<view hidden="{{repostTab !== 'quotes'}}">/);
  assert.match(markup, /<view hidden="{{repostTab !== 'reposts'}}">/);
  assert.match(markup, /<template wx:if="{{area.key === 'square' \|\| \(identity.isStudent && !profileCampusDenied\)}}" is="profile-reposts-scope-content"/);

  const campusCallCount = calls.length;
  page.selectProfileScope(scopeTap('reposts', 'campus'));
  assert.equal(page.data.repostScope, 'campus');
  assert.equal(page.data.repostTab, 'reposts');
  const reopened = page.selectContent(event('reposts'));
  await Promise.resolve();
  assert.equal(page.data.postPopover.selectedKey, 'reposts');
  await choosePostMenu(page, 'quotes', 'reposts');
  await reopened;
  await page.loadMoreOwnPosts();
  assert.equal(page.data.repostTab, 'quotes');
  assert.equal(calls.length, campusCallCount);
  assert.equal(page.data.quotePosts.length, 0);
  assert.equal(page.data.profileScopeViews.square.quotePosts, cards);

  const staleMenu = page.toggleProfileDropdown(dropdown('reposts'));
  await Promise.resolve();
  const staleChoice = choosePostMenu(page, 'reposts', 'reposts');
  setUser({ ...user, _id: 'bob' });
  await Promise.all([staleMenu, staleChoice]);
  assert.equal(page.data.repostScope, 'square');
  assert.equal(page.data.repostTab, 'quotes');
  assert.equal(page.data.postPopover, null);
  assert.equal(page.data.repostPosts.length, 0);
});

test('切到空板块时保留滚动高度，切回沿用原有内容和分页', async () => {
  const emptyCampus = { scope: 'campus', items: [], hasMore: false, nextOffset: 0 };
  let resolveCampus;
  const f = fixture({ list: async () => ({ ...result, hasMore: true, nextOffset: 21 }),
    publicContent: () => new Promise(resolve => { resolveCampus = resolve; }) });
  const { page, calls } = f;
  f.setUser({ ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school' });
  await page.loadOwnPosts();
  const squareRows = page.data.ownPosts;
  page._profileViewportHeight = 800;
  page._profilePanelTop = 500;
  page._profilePanelEndInset = 16;
  page._profileScrollTop = 560;

  const firstCampus = page.selectProfileScope(scopeTap('posts', 'campus'));
  assert.equal(page._profileScrollTop, 560);
  assert.equal(page.data.profilePanelScrollFloor, 844);
  assert.equal(page.data.profileScopeViews.square.ownPosts, squareRows);
  await page.selectProfileScope(scopeTap('posts', 'square'));
  resolveCampus(emptyCampus);
  await firstCampus;
  assert.equal(page.data.profileScopeViews.campus.postsLoading, false);
  assert.equal(page.data.ownPosts, squareRows);

  await page.selectProfileScope(scopeTap('posts', 'campus'));
  assert.equal(page.data.ownPosts.length, 0);
  assert.equal(page.data.profilePanelScrollFloor, 844);
  await page.selectProfileScope(scopeTap('posts', 'square'));
  assert.equal(page._profileScrollTop, 560);
  assert.equal(page.data.profilePanelScrollFloor, 844);
  assert.equal(page.data.ownPosts, squareRows);
  assert.equal(page.data.postsOffset, 21);
  assert.equal(calls.length, 2);
});

test('五个主标签共享当前高度，用户往上滚动后才缩减保留的滚动空间', async () => {
  const { page } = fixture();
  page.onLoad();
  page._profileViewportHeight = 800;
  page._profilePanelTop = 500;
  page._profilePanelEndInset = 16;
  page._profileScrollTop = 600;

  for (const tab of ['replies', 'reposts', 'album', 'drafts', 'posts']) {
    await page.selectContent(event(tab));
    assert.equal(page.data.selectedContent, tab);
    assert.equal(page._profileScrollTop, 600);
    assert.equal(page.data.profilePanelScrollFloor, 884);
  }
  page.trimProfilePanelScrollFloor();
  assert.equal(page.data.profilePanelScrollFloor, 884);
  page._profileScrollTop = 300;
  page.trimProfilePanelScrollFloor();
  assert.equal(page.data.profilePanelScrollFloor, 584);
  page._profileScrollTop = 0;
  page.trimProfilePanelScrollFloor();
  assert.equal(page.data.profilePanelScrollFloor, 0);
});

test('学校权限变化后，切换板块不会恢复旧校园内容或重发读取', async () => {
  let allowed = true;
  const campusPost = { ...post, scope: 'campus' };
  const f = fixture({ cached: result, publicContent: async () => {
    if (!allowed) throw Object.assign(new Error('学校认证已变更'), { code: 'CAMPUS_SCHOOL_CHANGED' });
    return { ...result, scope: 'campus', items: [campusPost] };
  } });
  f.setUser({ ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school' });
  await f.page.selectProfileScope(scopeTap('posts', 'campus'));
  assert.equal(f.page.data.ownPosts[0].scope, 'campus');
  allowed = false;
  await f.page.retryOwnPosts();
  assert.equal(f.page.data.profileCampusDenied, true);
  assert.equal(f.page.data.ownPosts.length, 0);
  await f.page.selectProfileScope(scopeTap('posts', 'square'));
  assert.equal(f.page.data.ownPosts[0].content, post.content);
  await f.page.selectProfileScope(scopeTap('posts', 'campus'));
  assert.equal(f.page.data.ownPosts.length, 0);
  assert.equal(f.calls.length, 2);
});

test('动态和回复通过各自的胶囊切换板块，评论保留原面板，正文可进入详情', async () => {
  const f = fixture({ cached: result }); f.page.onLoad();
  measureProfileMenu(f.page);
  assert.equal(f.page.data.ownPosts[0].content, post.content);
  assert.equal(f.calls.length, 0);
  f.page.selectContent(event('posts'));
  assert.equal(f.page.data.postPopover, null);
  f.page.selectProfileScope(scopeTap('posts', 'campus'));
  assert.equal(f.page.data.postPopover, null); assert.equal(f.page.data.postScope, 'campus');
  assert.equal(f.calls.length, 0);
  await f.page.selectProfileScope(scopeTap('posts', 'square'));
  await Promise.resolve(); await Promise.resolve();
  assert.equal(f.calls.length, 0);
  f.page.openComments({ detail: { id: post._id } });
  assert.equal(f.page.data.commentPostId, post._id);
  assert.equal(f.routes.length, 0);
  f.page.closeComments(); assert.equal(f.page.data.commentPostId, '');
  f.page.openPost({ detail: { id: post._id } });
  assert.equal(f.routes[0], `/pages/square-detail/index?id=${post._id}`);
  await f.page.reactPost({ detail: { id: post._id, kind: 'like' } });
  assert.equal(f.page.data.ownPosts[0].likeCount, 1);
  f.page.selectContent(event('replies')); assert.equal(f.page.data.postPopover, null);
  assert.equal(f.page.data.selectedContent, 'replies');
  assert.equal(f.page.data.contentIndex, 1);
  f.page.selectContent(event('replies'));
  f.page.selectProfileScope(scopeTap('replies', 'campus'));
  assert.equal(f.page.data.postPopover, null);
  assert.equal(f.page.data.replyScope, 'campus');
  assert.equal(f.page.data.postScope, 'square');
  f.page.selectContent(event('reposts')); assert.equal(f.page.data.contentIndex, 2);
  await f.page.selectContent(event('album')); assert.equal(f.page.data.contentIndex, 3);
  f.page.selectContent(event('posts')); assert.equal(f.page.data.postPopover, null); assert.equal(f.page.data.contentIndex, 0);
  assert.equal(f.page.data.ownPosts[0]._id, post._id);
  // 连续点击的最终面板与小蓝条使用同一索引，不依赖动画结束回调。
  for (const key of ['album', 'posts', 'reposts', 'replies']) f.page.selectContent(event(key));
  assert.equal(f.page.data.selectedContent, 'replies'); assert.equal(f.page.data.contentIndex, 1);
});

test('读取失败保留已有动态可重试，分页、离开页面和换账号均不让迟到数据覆盖', async () => {
  let finish, attempts = 0;
  const f = fixture({ cached: result, list: async () => {
    if (++attempts === 1) throw new Error('网络失败');
    return new Promise(resolve => { finish = resolve; });
  } });
  f.page.onLoad(); await f.page.loadOwnPosts(true);
  assert.equal(f.page.data.ownPosts[0].content, post.content); assert.equal(f.page.data.postsError, '网络失败');
  f.page.setData({ postsHasMore: true, postsOffset: 20 });
  // 缓存保留分页位置，触底使用服务端返回的 nextOffset。
  const pending = f.page.retryOwnPosts();
  f.page.onHide(); f.setUser({ ...user, _id: 'bob' });
  finish(result); await pending;
  assert.equal(f.page.data.ownPosts.length, 0);
  assert.equal(f.page.data.postsError, '');
  assert.equal(f.page.data.user._id, 'bob');
});

test('本人列表首次无缓存按需读取，分页请求不会重复；退出后立即清理页面', async () => {
  const f = fixture({ list: async args => ({ items: args.offset ? [post, { ...post, _id: 'older' }] : [post], hasMore: !args.offset, nextOffset: args.offset ? 2 : 1 }) });
  f.page.onLoad(); await f.page.loadOwnPosts();
  assert.equal(f.page.data.ownPosts.length, 1);
  await f.page.loadMoreOwnPosts();
  assert.equal(f.calls.at(-1).offset, 1); assert.equal(f.page.data.ownPosts.length, 2);
  f.setUser(null);
  assert.equal(f.page.data.ownPosts.length, 0); assert.equal(f.page.data.postPopover, null);
  f.page.selectContent(event('posts')); assert.equal(f.page.data.postPopover, null);
});

test('下拉刷新合并正在进行的读取，失败保留现有内容并完成Cui动画', async () => {
  let fail;
  const f = fixture({ cached: result, list: () => new Promise((resolve, reject) => { fail = reject; }) });
  f.page.onLoad(); f.page._visible = true;
  const reading = f.page.loadOwnPosts(true);
  const refreshing = f.page.refreshProfilePosts();
  assert.equal(f.calls.length, 1); assert.equal(f.page.data.profileRefreshing, true);
  await Promise.resolve(); assert.equal(f.page.data.profileRefreshing, true);
  fail(new Error('网络失败')); await reading; await refreshing;
  assert.equal(f.page.data.profileRefreshing, true);
  f.page.resetProfilePull(); assert.equal(f.page.data.profileRefreshing, false);
  assert.equal(f.page.data.ownPosts[0].content, post.content);
  assert.equal(f.page.data.postsError, '网络失败');
});


test('引用标签同步预填真实缓存，独立分页和刷新，普通动态不包含引用且切换不销毁列表', async () => {
  const quote = { ...post, _id: 'p_' + 'b'.repeat(40), quotePostId: post._id };
  const older = { ...quote, _id: 'p_' + 'c'.repeat(40) };
  const f = fixture({ cached: { ...result, items: [post, quote] }, quoteCache: { items: [quote], hasMore: true, nextOffset: 20 },
    quotes: async args => ({ items: args.offset ? [quote, older] : [quote], hasMore: !args.offset, nextOffset: args.offset ? 21 : 20 }) });
  f.page.onLoad(); assert.equal(f.page.data.ownPosts.length, 1); assert.equal(f.page.data.quotePosts[0]._id, quote._id);
  await f.page.selectContent(event('reposts'));
  assert.equal(f.page.data.contentIndex, 2); assert.equal(f.calls.at(-1).postType, 'quotes');
  await f.page.loadMoreOwnPosts(); assert.equal(f.calls.at(-1).offset, 20); assert.equal(f.page.data.quotePosts.length, 2);
  await f.page.refreshProfilePosts(); assert.equal(f.calls.at(-1).force, true); assert.equal(f.calls.at(-1).postType, 'quotes');
  f.page.selectContent(event('posts')); assert.equal(f.page.data.quotePosts[0]._id, quote._id);
  const template = fs.readFileSync(path.join(__dirname, '../miniprogram/pages/profile/index.wxml'), 'utf8');
  assert.match(template, /view wx:for="{{quotePosts}}" wx:key="_id" id="{{'profile-quotes-row-' \+ item\._id}}"/);
});

test('本人主页复用碎裂补位，动画期间延后更新列表，访客主页不启动动画', async () => {
  const f = fixture();
  f.page.onLoad();
  const next = { ...post, _id: 'p_' + 'b'.repeat(40) };
  f.page.showOwnPosts({ ...result, items: [post, next] });
  const neighbor = f.page.data.ownPosts[1];
  const canvas = controlRemovalCanvas(f.page, { width: 375, height: 150, top: 200, bottom: 350 });
  const removed = () => f.page.setData({ ownPosts: [neighbor] });
  const motion = f.page.prepareDeletedPost(post._id);
  await canvas.finishCapture();
  const starting = f.page.animateDeletedPost(motion, removed);
  await new Promise(resolve => setImmediate(resolve));
  canvas.renderFrame(30);
  assert.equal(await starting, true);
  assert.equal(f.page.data.postRemoval.target, 'profile-posts');
  f.page.showOwnPosts({ ...result, items: [next] });
  assert.equal(f.page.data.ownPosts[0]._id, post._id);
  canvas.renderFrame(1450);
  assert.equal(f.page.data.postRemoval.phase, 'reflow');
  canvas.renderFrame(2310);
  assert.equal(f.page.data.postRemoval.phase, 'pending');
  assert.equal(f.page.data.ownPosts[0]._id, post._id);
  assert.equal(f.page.confirmPostRemoval(motion), true);
  assert.equal(f.page.data.postRemoval, null);
  assert.equal(f.page.data.ownPosts[0], neighbor);
  f.page.data.isVisitor = true;
  assert.equal(f.page.prepareDeletedPost(next._id), undefined);
});

test('引用读取失败保留旧卡片，换账号及隐藏后的迟到结果不恢复旧记录', async () => {
  const quote = { ...post, quotePostId: 'source' }; let finish, attempts = 0;
  const f = fixture({ quoteCache: { items: [quote], hasMore: true, nextOffset: 20 }, quotes: async () => {
    if (++attempts === 1) throw new Error('网络失败');
    return new Promise(resolve => { finish = resolve; });
  } });
  f.page.onLoad(); await f.page.selectContent(event('reposts'));
  assert.equal(f.page.data.quotePosts.length, 1); assert.equal(f.page.data.quotesError, '网络失败');
  const pending = f.page.retryOwnQuotes(); f.page.onHide(); f.setUser({ ...user, _id: 'bob' });
  finish({ items: [quote], hasMore: false, nextOffset: 1 }); await pending;
  assert.equal(f.page.data.quotePosts.length, 0); assert.equal(f.page.data.quotesError, '');
});
