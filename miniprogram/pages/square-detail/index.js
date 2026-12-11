function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const { patchDisplay } = require('../../utils/display-patch');
const { openTab } = require('../../shell/navigation');
const users = require('../../services/user');
const square = require('../../services/square');
const gate = require('../../utils/login-gate');
const postActions = require('../../utils/post-actions');
const { nav, postView } = require('../../utils/post-view');
const replySortOptions = [{ key: 'latest', label: '最新' }, { key: 'hot', label: '最热' }];

Page({
  ...gate,
  ...postActions,
  data: {
    unfollowTarget: null, unfollowClosing: false, unfollowBusy: false,
    followByAccount: {}, profileFollowing: false, followBusy: false, followError: '', detailFollowMotion: null,
    user: null, postId: '', isNews: false, posts: [], commentMounts: [], focusReplyId: '', loading: false, error: '', unavailable: false, composerOpen: false, quoteOptions: null,
    navTop: 28, navButtonHeight: 32, navHeight: 72,
    translatingNews: false, newsTranslation: null,
  },
  onLoad(options = {}) {
    nav(this);
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    const previousPage = pages[pages.length - 2];
    this._returnPage = previousPage?.activePanel?.() || previousPage;
    if (!/^[pn]_[a-f0-9]{40}$/.test(options.id || '')) {
      this.setData({ unavailable: true });
      return;
    }
    this.setData({ postId: options.id, isCampus: options.scope === 'campus', isNews: options.id.startsWith('n_'), focusReplyId: /^[rc]_[a-f0-9]{40}$/.test(options.replyId || '') ? options.replyId : '' });
    this.syncViewer();
  },
  onShow() {
    this._openingAuthor = false;
    this._visible = true;
    this.syncViewer();
    this.startPostUpdates();
    return this.loadPost();
  },
  onHide() {
    this._visible = false;
    this._translationRequest = null;
    this.stopPostUpdates();
    this._request = null;
    this._loadSequence = (this._loadSequence || 0) + 1;
    this.setData({ loading: false, translatingNews: false, detailFollowMotion: null });
  },
  onUnload() {
    this._unloaded = true;
    this._visible = false;
    this.stopPostUpdates();
    this.prepareReturn();
  },
  onResize() { this.closePostPopover(true); nav(this); },
  syncViewer() {
    const version = users.getSessionVersion();
    const changed = this._sessionVersion !== version;
    if (changed) {
      this.clearQuoteOptions();
      this.closePostPopover(true);
      this._translationRequest = null;
      this.closeUnfollowPrompt(true);
      this.setData({ composerOpen: false, composerQuote: null, composerQuoteOwnerId: '', composerMedia: null, composerEdit: null, composerEditOwnerId: '' });
      this._sessionVersion = version;
      this._request = null;
      this._loadSequence = (this._loadSequence || 0) + 1;
      // 换账号才重建评论区，避免旧账号的私有折叠状态或草稿被继续展示。
      this.setData({ user: users.getCachedUser(), followByAccount: {}, posts: [], commentMounts: [{ key: version }], error: '', loading: Boolean(this.data.postId),
        newsTranslation: null, translatingNews: false, detailFollowMotion: null });
    } else this.setData({ user: users.getCachedUser() });
    const cached = this.data.postId && square.cachedPost(this.data.postId);
    if (cached && (cached.scope === 'campus') === Boolean(this.data.isCampus)) this.showPost(cached);
    else if (this.data.posts.length && square.visiblePosts) {
      const visible = square.visiblePosts(this.data.posts);
      if (!visible.length) this.setData({ posts: [], unavailable: true });
      else if (visible[0] !== this.data.posts[0]) this.setData({ posts: visible });
    }
    return changed;
  },
  showPost(post) {
    this.hydrateFollowAuthors([post]);
    const changed = this.data.isNews && post.translationVersion !== this.data.posts[0]?.translationVersion;
    if (changed) this._translationRequest = null;
    patchDisplay(this, { posts: [postView({ ...post, content: post.fullContent || post.content }, { detail: true })], unavailable: false, loading: false,
      ...(changed ? { newsTranslation: null, translatingNews: false } : {}) });
  },
  async toggleNewsTranslation() {
    if (this._unloaded || this._visible === false || this.interactionBlocked() || this.data.translatingNews) return;
    const session = users.getSessionVersion();
    if (session !== this._sessionVersion) { this.syncViewer(); return this.loadPost(); }
    const post = this.data.posts[0];
    if (post?.contentType !== 'news' || !post.translationVersion) return;
    if (this.data.newsTranslation) { this.setData({ newsTranslation: null }); return; }
    if (!users.getCachedUser()) { this.requestLogin(); return; }
    const { _id: id, translationVersion: version } = post;
    const cached = square.cachedNewsTranslation(id, version);
    if (cached) { this.setData({ newsTranslation: cached }); return; }
    const request = this._translationRequest = {};
    const current = () => this._translationRequest === request && !this._unloaded && this._visible !== false &&
      users.getSessionVersion() === session && this.data.posts[0]?._id === id && this.data.posts[0].translationVersion === version;
    this.setData({ translatingNews: true });
    try {
      const translation = await square.translateNews(id, version);
      if (current()) this.setData({ newsTranslation: translation, translatingNews: false });
    } catch (error) {
      if (current()) {
        showAppToast({ title: error.message || '小萃翻译失败，请重试', icon: 'none' });
        if (error.code === 'NEWS_TRANSLATION_CHANGED') this.loadPost(true);
      }
    } finally {
      if (this._translationRequest === request) {
        this._translationRequest = null;
        if (!this._unloaded && this._visible !== false && this.data.translatingNews) this.setData({ translatingNews: false });
      }
    }
  },
  loadPost(force = false) {
    if (!this.data.postId || this._unloaded || this._visible === false) return Promise.resolve();
    if (this._request) return this._request;
    const sequence = this._loadSequence = (this._loadSequence || 0) + 1;
    const version = users.getSessionVersion();
    const current = () => !this._unloaded && this._visible !== false && sequence === this._loadSequence && version === users.getSessionVersion();
    this.setData({ loading: !this.data.posts.length, error: '' });
    const request = Promise.resolve().then(() => current() ? square.detail(this.data.postId, force, this.data.isCampus) : null).then(post => {
      if (!current()) return;
      if (!post || (post.scope === 'campus') !== Boolean(this.data.isCampus)) {
        this.setData({ posts: [], unavailable: true });
        return;
      }
      this.showPost(post);
      const ownerId = users.getCachedUser()?._id;
      if (post._id === this.data.postId && ownerId && this._browsingSession !== version && typeof require.async === 'function') {
        require.async('../history/browsing-history.js').then(history => {
          if (version === users.getSessionVersion() && users.getCachedUser()?._id === ownerId &&
              this._browsingSession !== version && history.record(ownerId, 'visited', post._id, wx, post.scope === 'campus' ? users.getCachedUser()?.schoolId : '')) {
            this._browsingSession = version;
          }
        }).catch(() => { /* 记录失败不影响详情。 */ });
      }
    }).catch(error => {
      if (!current()) {
        if (!this._unloaded && this._visible !== false && version !== users.getSessionVersion() && this.syncViewer()) this.loadPost();
        return;
      }
      if (['POST_NOT_FOUND', 'USER_BLOCKED', 'CAMPUS_SCHOOL_REQUIRED', 'CAMPUS_SCHOOL_CHANGED'].includes(error.code)) {
        this._translationRequest = null;
        this.setData({ posts: [], unavailable: true, newsTranslation: null, translatingNews: false });
      }
      else if (force || !this.data.posts.length) this.setData({ error: error.message || '动态读取失败，请重试' });
    }).finally(() => {
      if (current()) this.setData({ loading: false });
      if (this._request === request) this._request = null;
    });
    this._request = request;
    return request;
  },
  retry() { return this.loadPost(true); },
  followDetailAuthor() { return this.followPostAuthor({ detail: { id: this.data.postId } }); },
  persistFollowIntent(accountId, following) {
    this._detailFollowIntent = { accountId, following };
    try {
      // 服务层在发起保存时同步广播乐观状态。
      return postActions.persistFollowIntent.call(this, accountId, following);
    } finally {
      this._detailFollowIntent = null;
    }
  },
  localFollowMotionPatch({ accountId, following, pending }) {
    const intent = this._detailFollowIntent;
    if (!pending || intent?.accountId !== accountId || intent.following !== following ||
        this.data.posts[0]?.author?.accountId !== accountId || this._sessionVersion !== users.getSessionVersion()) return;
    const sequence = Math.abs(this.data.detailFollowMotion?.token || 0) + 1;
    return { detailFollowMotion: { accountId, token: following ? sequence : -sequence } };
  },
  interactionBlocked() { return this.data.composerOpen || Boolean(this.data.unfollowTarget || this.data.quoteOptions); },
  closeComposer() { this.setData({ composerOpen: false, composerQuote: null, composerQuoteOwnerId: '', composerMedia: null, composerEdit: null, composerEditOwnerId: '' }); square.consumePublication(); },
  requestLogin() { this.syncViewer(); gate.requestLogin.call(this); },
  onLoggedIn() { this.syncViewer(); return this.loadPost(); },
  applyUser() { this.syncViewer(); return this.loadPost(); },
  commentLogin() { this.requestLogin(); },
  async openReplySortMenu(event) {
    if (this._unloaded || this._visible === false || this.interactionBlocked() || this.data.postPopover) return;
    const { trigger, anchor, sort } = event.detail;
    const version = users.getSessionVersion(), id = this.data.postId;
    const choice = await this.openPostPopover(anchor, replySortOptions, '回复排序', {
      kind: 'reply-sort', centered: true, selectedKey: sort, safeTop: this.data.navHeight,
      placement: { center: trigger.left + trigger.width / 2, bottom: trigger.bottom,
        originY: anchor.top + anchor.height / 2, widthScale: 2 / 3, constrainToViewport: true },
    });
    if (choice && !this._unloaded && this._visible !== false && !this.interactionBlocked() &&
        version === users.getSessionVersion() && this.data.postId === id) {
      return this.selectComponent('#detail-comments')?.selectReplySort(choice);
    }
  },
  onCommentsClose() { if (this.syncViewer()) return this.loadPost(); },
  focusComments() {
    if (this.interactionBlocked()) return;
    const comments = this.selectComponent('#detail-comments');
    if (comments) comments.focusComposer();
  },
  prepareReturn() {
    if (this._returnPrepared) return;
    this._returnPrepared = true;
    if (this._returnPage && typeof this._returnPage.prepareMenuReturn === 'function') this._returnPage.prepareMenuReturn();
  },
  back() {
    if (this._returning) return;
    this._returning = true;
    this.prepareReturn();
    const leave = () => wx.navigateBack({ fail: () => openTab({ url: this.data.isNews ? '/pages/search/index' : '/pages/home/index', fail: () => { this._returning = false; } }) });
    if (typeof wx.nextTick === 'function') wx.nextTick(leave);
    else leave();
  },
});
