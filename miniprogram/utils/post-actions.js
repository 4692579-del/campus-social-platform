const users = require('../services/user');
const square = require('../services/square');
const { postPreview, token } = require('./post-view');
const publishQueue = require('../services/publish-queue');
const { CLOSE_DURATION, SOURCE_RETURN_MS, popoverLayout, popoverSurface, circleMenuMotion } = require('./post-popover');
const { prepareMenuEdges } = require('./post-menu-motion');
const { showGlassModal } = require('./glass-dialog');
const { readGlassMaterial } = require('./dock-transparency');
const { reusablePostMedia } = require('./post-media');
const { currentStatus, statusChoices } = require('./campus-business');

const QUOTE_OPTIONS_CLOSE_MS = 220;

const reasons = [
  { key: 'spam', label: '垃圾广告' }, { key: 'illegal', label: '违法违规' },
  { key: 'sexual', label: '色情低俗' }, { key: 'abuse', label: '辱骂骚扰' }, { key: 'other', label: '其他问题' },
];
const postLists = ['posts', 'campusPosts', 'followingPosts', 'ownPosts', 'quotePosts', 'repostPosts', 'bookmarks'];
const postListOffsets = { posts: 'feedOffset', ownPosts: 'postsOffset', quotePosts: 'quotesOffset', repostPosts: 'repostsOffset' };
function snapshot() { const user = users.getCachedUser(); return { id: user && user._id, version: users.getSessionVersion() }; }
function current(page, account) {
  const user = users.getCachedUser();
  return !page._unloaded && page._visible !== false && user && user._id === account.id && users.getSessionVersion() === account.version;
}
function profileAccount(page, viewer) {
  if (!page) return '';
  const data = page.data || {};
  const route = String(page.route || page.__route__ || '').replace(/^\/+/, '').split('?')[0];
  // 页面状态也是身份依据，不依赖各运行环境是否暴露 route 字段。
  if (route !== 'pages/profile/index' && !(typeof data.isVisitor === 'boolean' && Object.prototype.hasOwnProperty.call(data, 'profileAccountId'))) return '';
  if (data.isVisitor === true) return data.profileAccountId || page.options && page.options.accountId || '';
  // 本人页在重新展示时跟随当前会话；旧会话的资料不能被当成另一个人的访客页复用。
  return viewer && viewer.accountId || '';
}
function findListed(page, id) {
  const active = page.activeFeedPosts?.().find(post => post._id === id);
  if (active) return active;
  for (const key of postLists) {
    const post = page.data[key]?.find(row => row._id === id);
    if (post) return post;
  }
}
function find(page, id) { return square.cachedPost(id) || findListed(page, id); }
function login(page) {
  if (users.getCachedUser()) return true;
  if (typeof page.requestLogin === 'function') page.requestLogin();
  else { page.applyUser(null); if (typeof page.openMenu === 'function') page.openMenu(); }
  return false;
}
function syncCommentsTabBar(page) {
  if (page.getShellDock && typeof page.syncNavigation === 'function') { page.syncNavigation(); return; }
  const bar = page.getShellDock ? page.getShellDock() : page.getTabBar?.();
  if (bar) bar.setData({ commentsOpen: Boolean(page.data.commentPostId) });
}
function sync(page, id, removed = false) {
  const latest = removed ? null : square.cachedPost(id), values = {};
  if (latest?.contentType === 'news') { paintReactions(page, id, latest); return; }
  for (const key of postLists) if (Array.isArray(page.data[key])) {
    const found = page.data[key].some(post => post._id === id);
    if (!found) continue;
    values[key] = removed ? page.data[key].filter(post => post._id !== id) : page.data[key].map(post => post._id === id && latest ? postPreview(latest) : post);
    const offset = postListOffsets[key];
    if (removed && offset) values[offset] = Math.max(0, (page.data[offset] || 0) - 1);
  }
  if (removed) {
    if (page.data.pinnedPostId === id) values.pinnedPostId = '';
    if (page.data.commentPostId === id) values.commentPostId = '';
  }
  page.setData(values);
  if (removed) syncCommentsTabBar(page);
  if (removed && typeof page.updatePostCount === 'function') page.updatePostCount();
}
function postEditedOnPage(page, post) {
  if (!post || post.contentType === 'news') return false;
  const nextContent = post.fullContent || post.content || '';
  const nextDecl = post.declaration || 'none';
  const nextEdited = post.editedAt ? JSON.stringify(post.editedAt) : '';
  const nextImages = JSON.stringify(post.images || []);
  const nextMedia = JSON.stringify(post.media || []);
  for (const key of postLists) if (Array.isArray(page.data[key])) {
    const row = page.data[key].find(item => item._id === post._id);
    if (!row) continue;
    if ((row.fullContent || row.content || '') !== nextContent || (row.declaration || 'none') !== nextDecl ||
        (row.editedAt ? JSON.stringify(row.editedAt) : '') !== nextEdited ||
        JSON.stringify(row.images || []) !== nextImages || JSON.stringify(row.media || []) !== nextMedia ||
        Boolean(row.repostUnavailable) !== Boolean(post.repostUnavailable) ||
        JSON.stringify(row.quote || null) !== JSON.stringify(post.quote || null)) return true;
  }
  return false;
}
function paintReactions(page, id, post) {
  if (!post) return;
  const values = {}, liked = Boolean(post.liked), count = Math.max(0, Number(post.likeCount) || 0);
  const bookmarkCount = Math.max(0, Number(post.bookmarkCount) || 0);
  for (const key of postLists) if (Array.isArray(page.data[key])) {
    const index = page.data[key].findIndex(row => row._id === id);
    if (index < 0) continue;
    const row = page.data[key][index];
    if (typeof post.liked === 'boolean' && Boolean(row.liked) !== liked) values[`${key}[${index}].liked`] = liked;
    if (Number.isSafeInteger(post.likeCount) && (Number(row.likeCount) || 0) !== count) values[`${key}[${index}].likeCount`] = count;
    if (typeof post.bookmarked === 'boolean' && Boolean(row.bookmarked) !== post.bookmarked) values[`${key}[${index}].bookmarked`] = post.bookmarked;
    if (Number.isSafeInteger(post.bookmarkCount) && (Number(row.bookmarkCount) || 0) !== bookmarkCount) values[`${key}[${index}].bookmarkCount`] = bookmarkCount;
    if (post.contentType === 'news' || post.scope === 'campus') {
      if (Number.isSafeInteger(post.replyCount) && row.replyCount !== post.replyCount) values[`${key}[${index}].replyCount`] = post.replyCount;
    }
    if (post.campusBusiness && post.campusBusiness.version >= (row.campusBusiness?.version ?? -1) &&
      JSON.stringify(row.campusBusiness) !== JSON.stringify(post.campusBusiness)) values[`${key}[${index}].campusBusiness`] = post.campusBusiness;
    if (post.poll && (post.poll.version >= (row.poll?.version ?? -1) || post.poll.ended && !row.poll?.ended || (post.poll.viewerChoice >= 0 && !(row.poll?.viewerChoice >= 0))) &&
      JSON.stringify(row.poll) !== JSON.stringify(post.poll)) values[`${key}[${index}].poll`] = post.poll;
    if (Number.isSafeInteger(post.quoteCount) && row.quoteCount !== post.quoteCount) values[`${key}[${index}].quoteCount`] = post.quoteCount;
    if (typeof post.quoted === 'boolean' && row.quoted !== post.quoted) values[`${key}[${index}].quoted`] = post.quoted;
    if (post.quote && JSON.stringify(row.quote) !== JSON.stringify(post.quote)) values[`${key}[${index}].quote`] = post.quote;
  }
  if (Object.keys(values).length) page.setData(values);
}

module.exports = {
  refreshFollowPresentation(force = false) {
    if (typeof square.getFollowProfile !== 'function' || this._unloaded || this._visible === false) return;
    const viewer = users.getCachedUser(), account = snapshot();
    if (this._unfollowPrompt && (!current(this, this._unfollowPrompt.account))) this.closeUnfollowPrompt(true);
    if (!viewer) { this.setData({ profileFollowing: false, followingCount: '—', followerCount: '—' }); return; }
    const target = this.data.isVisitor ? this.data.profileAccountId : viewer.accountId;
    const apply = value => {
      if (!value || !current(this, account) || this.data.isVisitor && this.data.profileUnavailable) return;
      const patch = { followingCount: value.followingCount, followerCount: value.followerCount };
      if (this.data.isVisitor) { patch.followError = ''; patch.profileFollowing = Boolean(square.cachedFollowState(target)?.following); }
      const changed = Object.fromEntries(Object.entries(patch).filter(([key, value]) => this.data[key] !== value));
      if (Object.keys(changed).length) this.setData(changed);
    };
    apply(square.cachedFollowProfile(target));
    return square.getFollowProfile(target, { force }).then(apply).catch(error => {
      if (current(this, account) && this.data.isVisitor && error.code !== 'FOLLOW_PENDING') this.setData({ followError: error.message || '关注状态暂不可用' });
    });
  },
  hydrateFollowAuthors(rows) {
    if (typeof square.getFollowStates !== 'function') return;
    const account = snapshot(), ids = [...new Set((rows || []).map(post => post.author && post.author.accountId).filter(Boolean))];
    if (!account.id || !ids.length) return;
    const paint = () => {
      const snapshot = square.followSnapshot?.(ids);
      const patch = {};
      for (const id of ids) {
        const state = snapshot ? snapshot.states.get(id) : square.cachedFollowState(id);
        const old = this.data.followByAccount?.[id];
        if (state && (!old || old.following !== state.following || old.version !== state.version || !!old.pending !== !!state.pending)) {
          patch[`followByAccount.${id}`] = state;
        }
      }
      this.refreshFollowPreviews?.(snapshot?.states, rows, patch);
      if (this.data.authorMenu) { const post = findListed(this, this.data.authorMenu.id), state = post && square.cachedFollowState(post.author.accountId); if (state && this.data.authorMenu.following !== state.following) patch['authorMenu.following'] = state.following; }
      if (Object.keys(patch).length) this.setData(patch);
      return !snapshot || snapshot.stale;
    };
    if (paint()) return square.getFollowStates(ids).then(() => {
      if (current(this, account)) paint();
    }).catch(() => { /* 不把未知状态伪造成已关注。 */ });
  },
  paintFollowPresentation(accountId) {
    const state = square.cachedFollowState(accountId) || { accountId, following: false, version: 0 }, patch = {};
    if (this.data.followByAccount) patch[`followByAccount.${accountId}`] = state;
    if (this.data.isVisitor && this.data.profileAccountId === accountId) Object.assign(patch, { profileFollowing: state.following, followError: '' });
    const viewer = users.getCachedUser(), profileId = this.data.isVisitor ? this.data.profileAccountId : viewer && viewer.accountId;
    const stats = typeof square.cachedFollowProfile === 'function' && square.cachedFollowProfile(profileId);
    if (stats) Object.assign(patch, { followingCount: stats.followingCount, followerCount: stats.followerCount });
    if (Object.keys(patch).length) this.setData(patch);
    if (typeof this.refreshFollowPreviews === 'function') this.refreshFollowPreviews();
  },
  async persistFollowIntent(accountId, following) {
    const account = snapshot(), ticket = {}, intents = this._followIntents || (this._followIntents = new Map());
    intents.set(accountId, ticket);
    try {
      const request = square.setFollow(accountId, following);
      this.paintFollowPresentation(accountId);
      const result = await request;
      if (intents.get(accountId) === ticket && current(this, account)) this.paintFollowPresentation(accountId);
      return result;
    } catch (error) {
      if (intents.get(accountId) === ticket && current(this, account) && error.code !== 'SESSION_CHANGED') {
        this.paintFollowPresentation(accountId);
        getApp().showGlassToast({ title: error.message || '关注操作保存失败，请重试' });
      }
      return null;
    } finally { if (intents.get(accountId) === ticket) intents.delete(accountId); }
  },
  onFollowConfirmed(event) {
    if (this._unloaded || this._visible === false || !users.getCachedUser()) return;
    if (this.data.followByAccount) this.setData({
      [`followByAccount.${event.accountId}`]: event,
      ...this.localFollowMotionPatch?.(event),
    });
    if (typeof this.refreshFollowPreviews === 'function') this.refreshFollowPreviews();
    if (this.data.authorMenu) {
      const post = findListed(this, this.data.authorMenu.id);
      if (post?.author?.accountId === event.accountId) this.setData({ 'authorMenu.following': event.following });
    }
    this.refreshFollowPresentation();
    if (typeof this.onFollowingChanged === 'function') this.onFollowingChanged(event);
  },
  requestUnfollowConfirmation(author) {
    if (!author || !/^[1-9][0-9]{7}$/.test(author.accountId || '') || !current(this, snapshot())) return Promise.resolve(false);
    this.closeUnfollowPrompt(true);
    const prompt = { account: snapshot(), accountId: author.accountId, timer: null, resolve: null };
    prompt.promise = new Promise(resolve => { prompt.resolve = resolve; });
    this._unfollowPrompt = prompt;
    this.setData({ unfollowTarget: { accountId: author.accountId, nickname: author.nickname || '该用户', avatar: author.avatarFileID || '' }, unfollowClosing: false, unfollowBusy: false });
    if (typeof this.syncNavigation === 'function') this.syncNavigation();
    return prompt.promise;
  },
  closeUnfollowPrompt(immediate = false, confirmed = false) {
    const prompt = this._unfollowPrompt;
    if (!prompt) return;
    if (prompt.timer) { clearTimeout(prompt.timer); prompt.timer = null; }
    if (prompt.resolve) { prompt.resolve(confirmed); prompt.resolve = null; }
    const finish = () => {
      if (this._unfollowPrompt !== prompt) return;
      this._unfollowPrompt = null;
      if (!this._unloaded) {
        this.setData({ unfollowTarget: null, unfollowClosing: false, unfollowBusy: false, ...(this.data.followBusy ? { followBusy: false } : {}) });
        if (typeof this.syncNavigation === 'function') this.syncNavigation();
      }
    };
    if (immediate || this._unloaded) { finish(); return; }
    this.setData({ unfollowClosing: true }); prompt.timer = setTimeout(finish, 404);
  },
  cancelUnfollowPrompt() { if (!this.data.unfollowBusy && !this.data.unfollowClosing) this.closeUnfollowPrompt(); },
  confirmUnfollowPrompt() {
    const prompt = this._unfollowPrompt;
    if (!prompt || this.data.unfollowClosing) return;
    if (!current(this, prompt.account)) { this.closeUnfollowPrompt(true); return; }
    const request = this.persistFollowIntent(prompt.accountId, false);
    this.closeUnfollowPrompt(false, true);
    return request;
  },
  toggleProfileFollow() {
    if (!this.data.isVisitor || this.data.profileUnavailable || this.data.profileBlocked || !this.data.profileUser || this.interactionBlocked() || !login(this)) return;
    const id = this.data.profileAccountId, state = square.cachedFollowState(id);
    if (state ? state.following : this.data.profileFollowing) return this.requestUnfollowConfirmation(this.data.profileUser);
    return this.persistFollowIntent(id, true);
  },
  openProfileMessage() {
    if (this._unloaded || this._visible === false || !this.data.isVisitor) return;
    const id = this.data.profileAccountId;
    if (!/^[1-9]\d{7}$/.test(id)) return;
    if (!users.getCachedUser()) return wx.navigateTo({ url: "/pages/login/index" });
    // Show the known public name at once and start the first read during the page transition.
    const chat = require('../services/chat');
    const peer = this.data.profileUser;
    if (peer && peer.accountId === id) chat.hintPeer({ ...peer, verified: !!this.data.isVerified });
    wx.navigateTo({ url: "/pages/chat/index?accountId="+id });
    chat.prefetch(id);
  },
  followPostAuthor(event) {
    if (this._unloaded || this._visible === false || this.interactionBlocked && this.interactionBlocked() || !login(this)) return;
    const post = find(this, event.detail.id), id = post && post.author.accountId;
    if (!id || id === users.getCachedUser().accountId) return;
    const state = square.cachedFollowState(id) || this.data.followByAccount && this.data.followByAccount[id];
    if (state && state.following) return this.requestUnfollowConfirmation(post.author);
    return this.persistFollowIntent(id, true);
  },
  viewAuthorProfile(event) {
    if (this._openingAuthor || this._unloaded || this._visible === false || this.interactionBlocked && this.interactionBlocked()) return;
    const author = event && event.detail && event.detail.author, accountId = author && author.accountId;
    if (!/^[1-9][0-9]{7}$/.test(accountId || '')) { getApp().showGlassToast({ title: '该账号暂不支持查看个人主页' }); return; }
    const viewer = users.getCachedUser(), own = viewer && viewer.accountId === accountId;
    if (profileAccount(this, viewer) === accountId) return;
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    const sourceIndex = pages.indexOf(this), top = sourceIndex >= 0 ? sourceIndex : pages.length - 1;
    if (top >= 0 && profileAccount(pages[top], viewer) === accountId) return;
    let targetIndex = -1;
    for (let index = top - 1; index >= 0; index--) {
      if (profileAccount(pages[index], viewer) === accountId) { targetIndex = index; break; }
    }
    const navigation = { account: snapshot() };
    this._authorNavigation = navigation;
    this._openingAuthor = true;
    const fail = () => {
      if (this._authorNavigation !== navigation) return;
      this._authorNavigation = null;
      this._openingAuthor = false;
      const user = users.getCachedUser();
      if (!this._unloaded && this._visible !== false && navigation.account.version === users.getSessionVersion() && navigation.account.id === (user && user._id))
        getApp().showGlassToast({ title: '个人主页打开失败，请重试' });
    };
    if (targetIndex >= 0) {
      // 原生回到已有实例，保留目标页的标签、滚动位置和图片节点，不新增相同账号的主页。
      wx.navigateBack({ delta: top - targetIndex, fail });
      return;
    }
    if (typeof users.seedPublicProfile === 'function') users.seedPublicProfile(author);
    wx.navigateTo({ url: '/pages/profile/index' + (own ? '' : '?accountId=' + encodeURIComponent(accountId)), fail });
  },
  quotePost(event) {
    const { menuOpen, postsMenuOpen, authorMenu, postPopover, commentPostId, quoteOptions } = this.data;
    if (this._unloaded || this._visible === false || menuOpen || postsMenuOpen || authorMenu || postPopover || commentPostId || quoteOptions || this.interactionBlocked?.()) return;
    const id = event?.detail?.id;
    if (!id) return;
    const post = typeof this.activeFeedPosts === 'function' ? this.activeFeedPosts().find(row => row._id === id) : findListed(this, id);
    if (!post || post.contentType === 'news') return;
    this.stopBrandBounce?.();
    this.stopHomeRefresh?.();
    this.resetProfilePull?.();
    try { wx.hideKeyboard?.({ fail() {} }); } catch (_) { /* 桌面或旧客户端仍可打开面板。 */ }
    const menu = this._openingQuoteMenu = { postId: id, sessionVersion: users.getSessionVersion(), glassStyle: readGlassMaterial(wx),
      canUseMedia: reusablePostMedia(post).length > 0, closing: false };
    this.setData({ quoteOptions: menu }, () => {
      if (!this._unloaded && this._openingQuoteMenu === menu && this.data.quoteOptions && !this.data.quoteOptions.closing) this.setData({ 'quoteOptions.entered': true });
    });
    this.syncNavigation?.();
  },
  selectQuoteOption() {
    const options = this.data.quoteOptions;
    if (!options || options.closing || this._unloaded || this._visible === false) return;
    this.clearQuoteOptions();
    const sameSession = options.sessionVersion === users.getSessionVersion();
    const post = sameSession && find(this, options.postId);
    if (!post || post.contentType === 'news' || square.visiblePosts?.([post]).length === 0 || this.interactionBlocked?.() || !login(this)) {
      this.syncNavigation?.();
      return;
    }
    if (typeof this.openComposer === 'function') this.openComposer({ quotePost: post });
    else if (typeof this.publishPost === 'function') this.publishPost({ quotePost: post });
    else this.setData({ composerOpen: true, composerQuote: post, composerQuoteOwnerId: users.getCachedUser()._id, composerMedia: null });
  },
  selectMediaOption() {
    const options = this.data.quoteOptions;
    if (!options?.canUseMedia || options.closing || this._unloaded || this._visible === false) return;
    this.clearQuoteOptions();
    const post = options.sessionVersion === users.getSessionVersion() && find(this, options.postId);
    const items = reusablePostMedia(post);
    if (!items.length || square.visiblePosts?.([post]).length === 0 || this.interactionBlocked?.() || !login(this)) {
      this.syncNavigation?.();
      return;
    }
    const mediaImport = { ...(post.scope === 'campus' ? { campus: true, category: post.campusSection } : {}), ownerId: users.getCachedUser()._id, sessionVersion: options.sessionVersion, items };
    if (typeof this.openComposer === 'function') this.openComposer({ mediaImport });
    else if (typeof this.publishPost === 'function') this.publishPost({ mediaImport });
    else this.setData({ composerOpen: true, composerMedia: mediaImport, composerQuote: null, composerQuoteOwnerId: '', composerEdit: null, composerEditOwnerId: '' });
  },
  selectRepostOption() {
    const options = this.data.quoteOptions;
    if (!options || options.closing || this._unloaded || this._visible === false) return;
    this.clearQuoteOptions();
    this.syncNavigation?.();
    if (options.sessionVersion !== users.getSessionVersion() || this.interactionBlocked?.() || !login(this)) return;
    const post = find(this, options.postId), user = users.getCachedUser();
    if (!post) return;
    const destination = post.scope === 'campus' ? { schoolId: user.schoolId, category: post.campusSection } : undefined;
    const job = publishQueue.enqueuePostPublish({ userId: user._id, sessionVersion: options.sessionVersion,
      requestId: token(), content: '', repostPostId: options.postId, ...(destination ? { destination } : {}) });
    if (!job) getApp().showGlassToast({ title: '有内容正在发布，请稍后再试' });
  },
  closeQuoteOptions() {
    if (!this.data.quoteOptions || this.data.quoteOptions.closing) return;
    this.setData({ 'quoteOptions.closing': true });
    this._quoteOptionsTimer = setTimeout(() => {
      this.clearQuoteOptions();
      this.syncNavigation?.();
    }, QUOTE_OPTIONS_CLOSE_MS);
  },
  clearQuoteOptions() {
    clearTimeout(this._quoteOptionsTimer);
    this._quoteOptionsTimer = null;
    this._openingQuoteMenu = null;
    if (!this._unloaded && this.data.quoteOptions) this.setData({ quoteOptions: null });
  },
  openPost(event) {
    if (this._openingPost || this._unloaded || this._visible === false || this.data.menuOpen || this.data.postsMenuOpen || this.interactionBlocked && this.interactionBlocked()) return;
    const id = event.detail.id;
    if (!/^[pn]_[a-f0-9]{40}$/.test(id || '')) return;
    this._openingPost = true;
    wx.navigateTo({ url: `/pages/square-detail/index?id=${encodeURIComponent(id)}${square.isCampusPost?.(id) || findListed(this, id)?.scope === 'campus' ? '&scope=campus' : ''}`, fail: () => {
      this._openingPost = false;
      if (!this._unloaded && this._visible !== false) getApp().showGlassToast({ title: '动态打开失败，请重试' });
    } });
  },
  startPostUpdates(refreshProfile = true) {
    this.stopPostUpdates();
    this._cancelMenuEdges = prepareMenuEdges(wx, this);
    if (typeof square.subscribeFollow === 'function') this._stopFollowUpdates = square.subscribeFollow(event => this.onFollowConfirmed(event));
    if (refreshProfile) this.refreshFollowPresentation();
    if (typeof square.subscribePost !== 'function') return;
    this._stopPostUpdates = square.subscribePost(post => {
      if (!current(this, snapshot()) || !this.data.user || this.data.user._id !== users.getCachedUser()._id) return;
      if (postEditedOnPage(this, post)) sync(this, post._id);
      else paintReactions(this, post._id, post);
    });
    if (typeof square.subscribeAI === 'function') this._stopAIUpdates = square.subscribeAI(result => {
      if (!current(this, snapshot()) || !this.data.user || this.data.user._id !== users.getCachedUser()._id || !result.post || !Number.isSafeInteger(result.post.replyCount)) return;
      const values = {};
      for (const key of postLists) if (Array.isArray(this.data[key])) {
        const index = this.data[key].findIndex(row => row._id === result.postId);
        if (index >= 0) values[`${key}[${index}].replyCount`] = result.post.replyCount;
      }
      if (Object.keys(values).length) this.setData(values);
    });
  },
  stopPostUpdates() {
    this._cancelMenuEdges?.();
    this._cancelMenuEdges = null;
    this.clearQuoteOptions();
    this.closePostPopover(true);
    this.closeUnfollowPrompt(true);
    if (this._stopFollowUpdates) this._stopFollowUpdates();
    this._stopFollowUpdates = null;
    if (this._stopPostUpdates) this._stopPostUpdates();
    if (this._stopAIUpdates) this._stopAIUpdates();
    this._stopPostUpdates = null;
    this._stopAIUpdates = null;
  },
  async reactPost(event) {
    if (this._unloaded || this._visible === false || this.data.menuOpen || this.data.postsMenuOpen || this.interactionBlocked && this.interactionBlocked()) return;
    const { id, kind } = event.detail;
    if (!['like', 'bookmark'].includes(kind) || !login(this)) return;
    const account = snapshot();
    if (!this.data.user || this.data.user._id !== account.id) return;
    const post = findListed(this, id);
    if (!post) return;
    const isLike = kind === 'like', field = isLike ? 'liked' : 'bookmarked';
    const clickKey = isLike ? '_likeClicks' : '_bookmarkClicks';
    const clicks = this[clickKey] = this[clickKey] || new Map();
    let operation = clicks.get(id);
    if (!operation || operation.account.id !== account.id || operation.account.version !== account.version) {
      operation = { account, original: { ...post, bookmarkCount: Math.max(0, Number(post.bookmarkCount) || 0) }, sequence: 0 };
      clicks.set(id, operation);
    }
    const sequence = ++operation.sequence, active = !Boolean(post[field]), sourcePost = { ...post };
    paintReactions(this, id, isLike
      ? { liked: active, likeCount: Math.max(0, (Number(post.likeCount) || 0) + (active ? 1 : -1)) }
      : { bookmarked: active, bookmarkCount: Math.max(0, (Number(post.bookmarkCount) || 0) + (active ? 1 : -1)) });
    const latest = () => clicks.get(id) === operation && operation.sequence === sequence;
    try {
      const confirmed = await square.react(id, kind, active, sourcePost);
      if (latest() && current(this, account)) paintReactions(this, id, square.cachedPost(id) || confirmed);
    } catch (error) {
      if (!latest() || error.code === 'SESSION_CHANGED') return;
      if (current(this, account)) {
        paintReactions(this, id, square.cachedPost(id) || operation.original);
        getApp().showGlassToast({ title: error.message || (isLike ? '点赞保存失败，请重试' : '书签保存失败，请重试') });
      } else if (!this._unloaded && this._visible !== false && !users.getCachedUser() && this.data.user && this.data.user._id === account.id) {
        paintReactions(this, id, operation.original);
        this.applyUser(null);
        getApp().showGlassToast({ title: error.message || '请重新登录' });
      }
    } finally { if (latest()) clicks.delete(id); }
  },
  openComments(event) {
    if (this._unloaded || this._visible === false || this.data.menuOpen || this.data.postsMenuOpen || this.interactionBlocked && this.interactionBlocked()) return;
    if (event.detail.id) { this.setData({ commentPostId: event.detail.id }); syncCommentsTabBar(this); }
  },
  closeComments() { if (this.data.commentPostId) this.setData({ commentPostId: '' }); syncCommentsTabBar(this); },
  commentsUsingNativeMedia() {
    const panel = typeof this.selectComponent === 'function' && this.selectComponent('#active-comments');
    return Boolean(panel && typeof panel.isNativeMediaActive === 'function' && panel.isNativeMediaActive());
  },
  commentLogin() { if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard(); this.closeComments(); login(this); },
  commentChanged(event) { sync(this, event.detail.id); },
  swallowPostPopover() {},
  onPostPopoverDismiss(event) {
    if (event.currentTarget.dataset.kind === 'author') this.dismissAuthorMenu();
    else this.closePostPopover();
  },
  onPostPopoverSelect(event) {
    const { kind, action } = event.currentTarget.dataset;
    if (kind === 'author') return this.selectAuthorAction(event);
    const menu = this.data.postPopover;
    if (!menu || menu.closing) return;
    const option = menu.options.find(item => item.key === action);
    if (option?.opensSecondary && menu.secondaryOptions?.length) {
      if (!menu.secondaryOpen) {
        const surface = popoverSurface(wx, { ...menu, width: menu.expandedWidth }, this._postPopover.anchor);
        this.setData({ 'postPopover.secondaryOpen': true, 'postPopover.selectedKey': action,
          'postPopover.material': surface.material, 'postPopover.motion': surface.motion });
      }
      return;
    }
    const onPrimarySelect = this._postPopover?.onPrimarySelect;
    if (option && onPrimarySelect) {
      if (menu.selectedKey !== action) {
        onPrimarySelect(action);
        this.setData({ 'postPopover.selectedKey': action });
      }
      return;
    }
    if (option || (menu.secondaryOpen && menu.secondaryOptions.some(item => item.key === action))) {
      this.closePostPopover(false, action);
    }
  },
  openPostPopover(anchor, options, label, { kind = 'post', sourceId = '', centered = false, selectedKey = '',
    secondaryOptions, secondarySelectedKey = '', secondaryOpen = false, onPrimarySelect, ...layoutOptions } = {}) {
    if (this._postPopover) return Promise.resolve('');
    const layout = popoverLayout(wx, anchor, Math.max(options.length, secondaryOptions?.length || 0), {
      ...layoutOptions, expandRight: Boolean(secondaryOptions?.length), secondaryOpen,
    });
    return new Promise(resolve => {
      const pending = this._postPopover = { resolve, closing: false, onPrimarySelect, anchor };
      this.setData({ postPopover: { ...layout, options, label, kind, sourceId, centered, selectedKey, closing: false,
        ...(secondaryOptions?.length ? { secondaryOptions, secondarySelectedKey, secondaryOpen } : {}),
      } }, () => {
        if (layout.motion && this._postPopover === pending) pending.startedAt = Date.now();
      });
    });
  },
  closePostPopover(immediate = false, choice = '') {
    const pending = this._postPopover;
    if (!pending || (pending.closing && !immediate)) return;
    const finish = action => {
      if (this._postPopover !== pending) return;
      clearTimeout(pending.timer);
      this._postPopover = null;
      if (!this._unloaded) this.setData({ postPopover: null });
      pending.resolve(action);
    };
    if (immediate) { finish(''); return; }
    pending.closing = true;
    const menu = this.data.postPopover;
    const duration = menu?.motion && !menu.circle ? SOURCE_RETURN_MS : CLOSE_DURATION;
    const elapsed = pending.startedAt == null ? 0 : Date.now() - pending.startedAt;
    const patch = { 'postPopover.closing': true };
    if (menu?.motion && elapsed < (menu.circle ? 300 : 240)) patch['postPopover.interrupted'] = true;
    if (menu?.circle) patch['postPopover.motion'] = circleMenuMotion(menu, elapsed);
    this.setData(patch, () => {
      if (this._postPopover === pending) pending.timer = setTimeout(() => finish(choice), duration);
    });
  },
  async managePost(event) {
    if (this._postMenuBusy || this._postRemoval || this._unloaded || this._visible === false || !login(this)) return;
    const id = event.detail.id, post = find(this, id), user = users.getCachedUser();
    const anchor = event.detail.anchor;
    if (!post || !anchor || !Number.isFinite(anchor.left) || !Number.isFinite(anchor.bottom) ||
        this.data.menuOpen || this.interactionBlocked?.() || this.data.authorMenu) return;
    if (typeof this.stopHomeRefresh === 'function') this.stopHomeRefresh();
    const own = user.accountId && post.author && post.author.accountId ? post.author.accountId === user.accountId :
      post.isOwn === true && this.data.user && this.data.user._id === user._id;
    const canManageBusiness = own && post.scope === 'campus' && statusChoices(post.campusBusiness).length > 0;
    const account = snapshot();
    this._postMenuBusy = true;
    try {
      const pinContext = () => own && this.route === 'pages/profile/index' && this.data.selectedContent === 'posts' && this.data.postScope === (post.scope === 'campus' ? 'campus' : 'square') &&
        event.detail.profilePosts === true && !post.quotePostId && !post.repostPostId && (this.data.ownPosts || []).some(row => row._id === id);
      const pinnedId = square.cachedProfilePin?.(post.scope)?.pinnedPostId ?? this.data.pinnedPostId ?? '';
      const canManagePin = pinContext() && (!pinnedId || pinnedId === id);
      const choices = own ? [
        ...(!post.repostPostId ? [{ key: 'edit', label: '编辑动态', icon: 'pen-square' }] : []),
        ...(post.campusBusinessSetupRequired ? [{ key: 'campus-setup', label: '补充业务信息', icon: 'pen-square' }] : []),
        ...(canManageBusiness ? [{ key: 'campus-status', label: '更改状态', icon: 'change-status' }] : []),
        { key: 'analytics', label: '查看数据分析', icon: 'post-analytics' },
        { key: 'delete', label: '删除动态', icon: 'trash-red', danger: true },
      ] : [
        { key: 'less', label: '减少推荐', icon: 'post-less' },
        { key: 'report', label: '举报动态', icon: 'alert-circle' },
      ];
      if (canManagePin) choices.push({ key: 'pin', label: pinnedId === id ? '取消置顶' : '置顶', icon: 'pin' });
      // menu-two.svg: first stroke at y=8/24 with a non-scaling 1.5px stroke.
      const iconHeight = anchor.height || anchor.bottom - anchor.top;
      const labelTop = anchor.top + iconHeight * 8 / 24 - 0.75;
      const menuOptions = { kind: 'post-actions', sourceId: id, placement: { labelTop } };
      const choice = await this.openPostPopover(anchor, choices, '动态操作', menuOptions);
      if (!current(this, account)) return;
      if (choice === 'campus-status' && canManageBusiness && findListed(this, id)) {
        const business = find(this, id)?.campusBusiness;
        const options = statusChoices(business);
        if (!options.length) return;
        const currentKey = currentStatus(business).key;
        const selectedKey = options.some(option => option.key === currentKey) ? currentKey : options[1].key;
        const status = await this.openPostPopover(anchor, options, '更改状态', { ...menuOptions, selectedKey });
        if (!current(this, account) || !findListed(this, id) || status === selectedKey || !options.some(option => option.key === status)) return;
        const saved = await square.setCampusBusinessStatus(id, status, business.version);
        if (current(this, account)) {
          paintReactions(this, id, { scope: 'campus', campusBusiness: saved });
          getApp().showGlassToast({ title: '状态已更新' });
        }
        return;
      }
      if ((choice === 'edit' || choice === 'campus-setup' && post.campusBusinessSetupRequired) && own) {
        if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
        const editPost = choice === 'campus-setup' ? { ...post, campusBusinessSetupRequested: true } : post;
        if (typeof this.openComposer === 'function') this.openComposer({ editPost });
        else if (typeof this.publishPost === 'function') this.publishPost({ editPost });
        else this.setData({ composerOpen: true, composerEdit: editPost, composerEditOwnerId: user._id, composerMedia: null });
        return;
      }
      if (choice === 'pin' && canManagePin) {
        if (!pinContext()) return;
        await square.setProfilePin(id, pinnedId !== id);
        if (!current(this, account)) return;
        const saved = post.scope === 'campus' ? square.cachedPublicContent('', 'posts', 'campus') : square.cachedOwnFeed('posts');
        if (saved && typeof this.showOwnPosts === 'function') this.showOwnPosts(saved);
        getApp().showGlassToast({ title: pinnedId === id ? '已取消置顶' : '已置顶' });
        return;
      }
      if (choice === 'delete' && own) {
        const confirm = await showGlassModal(this, { title: '删除动态', content: '确定删除这条动态吗？删除后将不再展示。', confirmText: '删除', confirmColor: '#d84a4a' });
        if (!confirm.confirm || !current(this, account)) return;
        const motion = this.postRemovalTarget?.(id) ? this.prepareDeletedPost(id) : null;
        const remove = () => {
          const latest = snapshot();
          if (this._unloaded || latest.id !== account.id || latest.version !== account.version) return;
          sync(this, id, true);
        };
        try {
          const animated = motion && await this.animateDeletedPost(motion, remove);
          if (!animated && motion && this._postRemoval === motion) this.finishPostRemoval();
          if (!current(this, account)) return;
          await square.deletePost(id);
          if (!animated || !this.confirmPostRemoval(motion)) remove();
        } finally {
          if (motion && this._postRemoval === motion && !motion.confirmed) this.finishPostRemoval();
        }
      } else if (choice === 'report' && !own) {
        const selection = await this.openPostPopover(anchor, reasons, '举报原因', menuOptions);
        const reason = reasons.find(option => option.key === selection);
        if (!current(this, account) || !reason) return;
        const confirm = await showGlassModal(this, { title: '举报动态', content: `举报原因：${reason.label}。提交后将交由管理员处理。`, confirmText: '提交举报', confirmColor: '#0088FF' });
        if (!confirm.confirm || !current(this, account)) return;
        const result = await square.reportPost(id, reason.key);
        if (current(this, account)) getApp().showGlassToast({ title: result?.alreadyReported ? '你已举报过这条动态' : '举报已提交' });
      }
    } catch (error) {
      if (current(this, account) && !/cancel/.test(error.errMsg || '')) getApp().showGlassToast({ title: error.message || '操作失败，请重试' });
      if (current(this, account) && ['PIN_EXISTS', 'PIN_CHANGED'].includes(error.code) && typeof this.loadOwnPosts === 'function') await this.loadOwnPosts(true);
    } finally { this._postMenuBusy = false; }
  },
};
