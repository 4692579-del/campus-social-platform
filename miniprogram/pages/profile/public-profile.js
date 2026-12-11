const { openTab } = require('../../shell/navigation');
const users = require('../../services/user');
const square = require('../../services/square');
const { campusSchool } = require('../../utils/campus');
const { describeUser } = require('../../utils/user-role');
const { describeInterests, MAX_INTEREST_COUNT } = require('../../utils/interests');

module.exports = { methods: {
  initializePublicProfile(accountId) {
    this.setData({ isVisitor: true, profileAccountId: accountId, profileUser: null, authChecking: !users.getCachedUser(),
      user: users.getCachedUser(), profileInterests: [], likeCount: '—', followingCount: '—', followerCount: '—' });
    this._publicViewerVersion = users.getSessionVersion();
    if (!/^[1-9][0-9]{7}$/.test(accountId || '')) { this.setData({ profileUnavailable: true, authChecking: false, error: '个人主页地址不正确' }); return; }
    const cached = users.getCachedPublicProfile(accountId);
    if (cached) this.applyPublicProfile(cached);
    this.prefillPublicContent();
  },
  cancelPublicReads() { this._publicRefresh = null; this.cancelScopedReads(); },
  applyPublicViewer(viewer, keepRefresh = false, checking = false) {
    const changed = (this.data.user && this.data.user._id) !== (viewer && viewer._id) ||
      this._publicViewerVersion !== users.getSessionVersion() || campusSchool(this.data.user) !== campusSchool(viewer);
    if (changed) {
      this._profileTabMenuMeasure = null;
      this.resetProfileUserMenu();
      this.clearQuoteOptions();
      this.closePostPopover(true);
      this.resetProfilePull();
      this.resetProfileVideos();
      this.closeUnfollowPrompt(true);
      this.resetScopedContent();
      if (!keepRefresh) this._publicRefresh = null;
      this.closeComments();
      this.setData({ profileUser: null, profileInterests: [], coverFileID: '', ownPosts: [], quotePosts: [], repostPosts: [], albumImages: [], pinnedPostId: '',
        repostsLoading: false, repostsMoreLoading: false, repostsHasMore: false, repostsOffset: 0, repostsError: '',
        replyScope: 'square', postScope: 'square',
        postsHasMore: false, quotesHasMore: false, albumHasMore: false, postsOffset: 0, quotesOffset: 0, albumOffset: 0, postCountText: '动态',
        likeCount: '—', followingCount: '—', followerCount: '—', profileFollowing: false, profileBlocked: false, followBusy: false, followError: '', loading: false, error: '', profileUnavailable: false, postsError: '', quotesError: '', albumError: '', mediaTab: 'album', mediaScope: 'square', repostTab: 'quotes', repostScope: 'square' },
      () => this.syncContentIndicator?.());
    }
    const useLoginPage = !viewer && !checking && this._visible !== false;
    this._publicViewerVersion = users.getSessionVersion();
    this.setData({ user: viewer, identity: describeUser(viewer), authChecking: Boolean(checking && !viewer) });
    this.setAuthBlocked(Boolean(checking && !viewer));
    if (useLoginPage) {
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      if (pages[pages.length - 1]?.route !== 'pages/login/index') wx.navigateTo({ url: '/pages/login/index?from=profile' });
    }
    if (viewer) {
      if (square.isBlocked?.(this.data.profileAccountId)) this.applyProfileBlock(true);
      const cached = users.getCachedPublicProfile(this.data.profileAccountId);
      if (cached) this.applyPublicProfile(cached);
      this.prefillPublicContent();
    }
  },
  applyPublicProfile(profile) {
    if (!profile || profile.accountId !== this.data.profileAccountId) return;
    const raw = profile.createdAt && profile.createdAt.$date || profile.createdAt;
    const date = raw ? new Date(new Date(raw).getTime() + 8 * 3600000) : null;
    const patch = { profileUser: profile, profileInterests: describeInterests(profile.interests).slice(0, MAX_INTEREST_COUNT),
      profileUnavailable: false, isVerified: Boolean(profile.isVerified),
      joinedText: profile.joinedMonth ? `${profile.joinedMonth} 加入` : date && Number.isFinite(date.getTime()) ? `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月 加入` : '',
      ...(this.contentScope() === 'campus' ? {} : { likeCount: Number.isSafeInteger(profile.receivedLikes) ? profile.receivedLikes : '—' }) };
    if (this.data.coverFileID !== (profile.coverFileID || '')) Object.assign(patch, { coverFileID: profile.coverFileID || '', coverFailed: false });
    if (this.contentScope() !== 'campus' && Number.isSafeInteger(profile.postCount)) patch.postCountText = `${profile.postCount} 条动态`;
    this.setData(patch);
    if (typeof profile.blocked === 'boolean') square.rememberBlock?.(profile.accountId, profile.blocked);
    this.applyProfileBlock(Boolean(profile.blocked || square.isBlocked?.(profile.accountId)));
    this.measureProfileNavigation(); this.refreshFollowPresentation();
  },
  applyProfileBlock(blocked) {
    if (blocked === Boolean(this.data.profileBlocked)) return;
    this.resetScopedContent();
    if (blocked) {
      this._profileTabMenuMeasure = null;
      if (this.data.quoteOptions) {
        this.clearQuoteOptions();
        this.syncNavigation();
      }
      if (['media', 'reposts', 'replies'].includes(this.data.postPopover?.kind)) this.closePostPopover(true);
      this.resetProfileVideos();
      this.closeComments();
      this.closeUnfollowPrompt(true);
      this.setData({ ownPosts: [], quotePosts: [], repostPosts: [], albumImages: [], pinnedPostId: '', profileFollowing: false,
        repostsLoading: false, repostsMoreLoading: false, repostsHasMore: false, repostsOffset: 0, repostsError: '',
        postsLoading: false, quotesLoading: false, albumLoading: false, postsMoreLoading: false,
        quotesMoreLoading: false, albumMoreLoading: false, postsHasMore: false, quotesHasMore: false,
        albumHasMore: false, postsOffset: 0, quotesOffset: 0, albumOffset: 0, postsError: '', quotesError: '',
        albumError: '' });
    }
    this.setData({ profileBlocked: blocked }, () => {
      if (['album', 'reposts', 'replies'].includes(this.data.selectedContent)) this.syncContentIndicator?.();
    });
  },
  prefillPublicContent() {
    if (!this.data.user || this.data.profileBlocked || square.isBlocked?.(this.data.profileAccountId)) return;
    for (const kind of ['posts', 'quotes', 'reposts', 'album']) {
      const cached = this.cachedProfileContent(kind);
      if (cached) this.showPublicContent(kind, cached);
    }
  },
  showPublicContent(kind, result) { if (kind === 'album') this.showAlbum(result); else this.showProfilePosts(result, kind); },
  refreshPublicProfile(force = false) {
    if (this._unloaded || this._visible === false || !/^[1-9][0-9]{7}$/.test(this.data.profileAccountId || '')) return;
    this.applyPublicViewer(users.getCachedUser(), false, true);
    if (this._publicRefresh) return this._publicRefresh.promise;
    const request = { view: this._viewVersion, session: users.getSessionVersion(), accountId: this.data.profileAccountId };
    this._publicRefresh = request;
    const current = () => this._publicRefresh === request && this.currentView(request.view) && request.session === users.getSessionVersion();
    this.setData({ loading: !this.data.profileUser, error: '' });
    request.promise = (async () => {
      try {
        const viewer = await users.restore({ force: false });
        if (!current()) {
          if (this._publicRefresh === request && this.currentView(request.view) && request.session !== users.getSessionVersion()) this.applyPublicViewer(users.getCachedUser());
          return;
        }
        this.applyPublicViewer(viewer, true);
        if (!viewer) return;
        if (viewer.accountId === request.accountId) {
          this.setData({ isVisitor: false, profileAccountId: '', profileUnavailable: false });
          this.syncContentIndicator?.();
          this.applyUser(viewer);
          return;
        }
        const profile = await users.getPublicProfile(request.accountId, { force: force !== false });
        if (!current()) return;
        this.applyPublicProfile(profile);
        if (this.contentScope() === 'campus') this.refreshScopedStats(force);
        if (this.data.profileBlocked) return;
        if (this._browsingSession !== request.session && typeof require.async === 'function') {
          require.async('../history/browsing-history.js').then(history => {
            if (request.session !== users.getSessionVersion() || users.getCachedUser()?._id !== viewer._id ||
                this._browsingSession === request.session) return;
            if (history.record(viewer._id, 'people', request.accountId, wx)) this._browsingSession = request.session;
          }).catch(() => { /* 记录失败不影响主页。 */ });
        }
        const tab = this.data.selectedContent;
        if (tab === 'album') {
          await this.loadProfileMedia(this.data.mediaTab === 'videos' ? force : force !== false);
          return;
        }
        if (tab === 'reposts') { await this.loadProfilePosts(this.data.repostTab, force !== false); return; }
        if (tab !== 'replies') await this.loadPublicContent(tab, force !== false);
      } catch (error) {
        if (!this._unloaded && this._visible !== false && this._publicRefresh === request) {
          if (request.session !== users.getSessionVersion()) { this.applyPublicViewer(users.getCachedUser()); return; }
          if (error.code === 'PROFILE_NOT_FOUND') this.markPublicUnavailable(error.message);
          if (!['SESSION_CHANGED', 'PROFILE_CHANGED'].includes(error.code)) this.setData({ error: error.message || '个人主页读取失败，请重试' });
        }
      } finally {
        if (this._publicRefresh === request) { this._publicRefresh = null; if (!this._unloaded && this._visible !== false) this.setData({ loading: false, authChecking: false }); }
      }
    })();
    return request.promise;
  },
  markPublicUnavailable(message) {
    this._profileTabMenuMeasure = null;
    this.resetProfileUserMenu();
    if (this.data.quoteOptions) {
      this.clearQuoteOptions();
      this.syncNavigation();
    }
    this.closePostPopover(true);
    this._publicRefresh = null;
    this.resetScopedContent();
    this.resetProfileVideos();
    if (typeof users.invalidatePublicProfile === 'function') users.invalidatePublicProfile(this.data.profileAccountId, { unavailable: true });
    if (typeof square.clearPublicAccount === 'function') square.clearPublicAccount(this.data.profileAccountId);
    this.setData({ profileUnavailable: true, profileUser: null, profileInterests: [], coverFileID: '', ownPosts: [], quotePosts: [], repostPosts: [], albumImages: [], pinnedPostId: '', isVerified: false, joinedText: '', loading: false,
      repostsLoading: false, repostsMoreLoading: false, repostsHasMore: false, repostsOffset: 0, repostsError: '',
      postsLoading: false, quotesLoading: false, albumLoading: false, postsMoreLoading: false, quotesMoreLoading: false, albumMoreLoading: false, error: message || '该用户暂不可查看' });
    this.closeComments();
  },
  publicProfileUnavailable(event) {
    if (!this.data.isVisitor) return;
    if (event.detail.code !== 'USER_BLOCKED') { this.markPublicUnavailable(event.detail.message); return; }
    this.markProfileBlocked();
  },
  markProfileBlocked() {
    const accountId = this.data.profileAccountId;
    users.invalidatePublicProfile?.(accountId);
    square.rememberBlock?.(accountId, true);
    this.applyProfileBlock(true);
  },
  loadPublicContent(kind, force = false, append = false) { return this.loadScopedFeed(kind, force, append); },
  backFromPublicProfile() {
    if (this._returningHome || this._unloaded) return;
    this._returningHome = true;
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [], previous = pages[pages.length - 2];
    if (previous && previous.route === 'pages/home/index' && typeof previous.prepareMenuReturn === 'function') previous.prepareMenuReturn();
    wx.navigateBack({ delta: 1, fail: () => openTab({ url: '/pages/home/index', fail: () => { this._returningHome = false; } }) });
  },
} };
