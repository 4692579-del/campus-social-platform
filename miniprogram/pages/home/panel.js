const userService = require('../../services/user');
const { campusSchool, campusSections, campusCategoryCenters } = require('../../utils/campus');
const { describeUser } = require('../../utils/user-role');
const { menuItems, utilityMenuItems, accountMenuRoutes } = require('../../utils/account-menu');
const square = require('../../services/square');
const { postPreview } = require('../../utils/post-view');
const postActions = require('../../utils/post-actions');
const homeRefresh = require('../../utils/home-refresh');
const { readTabLayout, patchState } = require('../../utils/tab-page-layout');
const homeScrollChrome = require('../../utils/home-scroll-chrome');
const { CLOSE_DURATION, popoverLayout } = require('../../utils/post-popover');
const postRemovalMotion = require('../../utils/post-removal-motion');
const publishQueue = require('../../services/publish-queue');
const stories = require('../../services/stories');
const media = require('../../services/post-images');
const DEFAULT_AVATAR = '/images/avatar.png';
const CUI_WELCOME_POST_ID = 'p_1efff1a54dbe48e2e8e6ceb309fc2f56bde1a7e6';
const HOME_TABS = [
  { key: 'square', label: '动态广场' },
  { key: 'campus', label: '校园圈' },
  { key: 'following', label: '关注' },
];
const FEED_FIELDS = {
  campus: { posts: 'campusPosts', loading: 'campusLoading', error: 'campusError', more: 'campusHasMore', position: 'campusCursor', appending: 'campusMoreLoading' },
  square: { posts: 'posts', loading: 'feedLoading', error: 'feedError', more: 'feedHasMore', position: 'feedOffset', appending: 'feedMoreLoading' },
  following: { posts: 'followingPosts', loading: 'followingLoading', error: 'followingError', more: 'followingHasMore', position: 'followingCursor', appending: 'followingMoreLoading' },
};

require('../../shell/panel')(0, {
  ...accountMenuRoutes(wx, userService),
  ...postActions,
  ...postRemovalMotion,
  ...homeRefresh,
  ...homeScrollChrome.methods,
  data: {
    followByAccount: {}, profileFollowing: false, followBusy: false, followError: '',
    ...homeScrollChrome.data,
    user: null, identity: describeUser(null), avatarFailed: false,
    homeAvatarSource: DEFAULT_AVATAR, homeAvatarReady: true,
    loading: false, error: '', accountHint: '未登录', menuOpen: false, composerOpen: false,
    authChecking: false, menuInstant: false, homeActive: false,
    navTop: 28, navButtonHeight: 32, navHeight: 72, membershipOpen: false,
    brandRefreshPhase: 'idle', nativeRefreshing: false, refreshThreshold: 72,
    brandBouncing: false, topTargets: { square: '', campus: '', following: '' },
    menuLikeCount: '—', followerCount: '—', followingCount: '—', menuItems, utilityMenuItems,
    activeTab: 'square', activeTabIndex: 0, authorMenu: null, followPreviews: {}, defaultFollowPreview: { followed: false }, followingPreview: { followed: true, phase: 'followed' }, unfollowTarget: null, unfollowClosing: false, unfollowBusy: false, commentPostId: '',
    authorMenuExpanded: false, postRemoval: null, enteringPostId: '', quoteOptions: null,
    storyGroups: [], storyViewerMode: '', storyInitialAuthorId: '', storyComposeImage: null,
    storyPublishPulse: 0, storyTargetRect: null,
    posts: [], cuiWelcomePostId: CUI_WELCOME_POST_ID, feedLoading: true, feedError: '', feedHasMore: false, feedOffset: 0, feedMoreLoading: false, pullRefreshing: false, skeletons: [1, 2, 3],
    followingPosts: [], followingLoading: false, followingError: '', followingHasMore: false, followingCursor: '', followingMoreLoading: false,
    campusSchoolId: '', campusCategory: '', campusStrip: null, campusPosts: [], campusLoading: false, campusError: '', campusHasMore: false,
    campusCursor: '', campusMoreLoading: false, campusCategories: [{ key: '', label: '全部' }, ...campusSections],
    tabs: HOME_TABS,
  },
  onLoad() {
    const { windowWidth, ...layout } = readTabLayout(wx);
    this._homeWidth = windowWidth;
    patchState(this, layout);
    this.configureHomeChrome();
    const cached = userService.getCachedUser();
    if (cached) this.applyUser(cached);
    const feed = square.cachedFeed();
    if (feed) this.showFeed(feed);
  },
  onShow() {
    if (!this._unsubPublishQueue) {
      this._unsubPublishQueue = publishQueue.onPublished(detail => {
        if (this._unloaded) return;
        if (detail?.type === 'profile' && detail.user) { this.applyUser(detail.user); return; }
        if (detail?.type === 'post') {
          if (detail.scope === 'campus') {
            if (this._visible !== false && this.data.shellActive !== false) this.showCampusPublication();
            return;
          }
          if (square.consumePublication()) this.setHomeTab('square');
          if (!detail.edited && detail.postId) {
            clearTimeout(this._enterPostTimer);
            this.setData({ enteringPostId: detail.postId });
            const cached = square.cachedFeed();
            if (cached) this.showFeed(cached, 'square');
            this._enterPostTimer = setTimeout(() => {
              this._enterPostTimer = null;
              if (!this._unloaded && this.data.enteringPostId === detail.postId) this.setData({ enteringPostId: '' });
            }, 640);
          }
          if (this.isPostFeed()) this.loadFeed(false);
        }
      });
    }
    this._openingAuthor = false;
    this.resetHomeChrome(this._visible === false);
    this._openingPost = false;
    this._visible = true;
    this.startPostUpdates(false);
    this._viewVersion = (this._viewVersion || 0) + 1;
    const viewer = userService.getCachedUser();
    const menuOpen = this.canRestoreMenu(viewer);
    this._menuNavigating = null;
    patchState(this, { menuInstant: true, homeActive: true, menuOpen });
    // 返回前同步当前账号，侧栏延续离开时的画面。
    const account = this.refreshUser(false, viewer);
    if (square.consumePublication()) this.setHomeTab('square');
    this.showCampusPublication();
    this.syncNavigation();
    if (this.isPostFeed()) this.loadFeed(false);
    if (!this._unsubStories) {
      this._unsubStories = stories.onChange(groups => {
        const user = userService.getCachedUser();
        if (!this._unloaded && user && user._id === this.data.user?._id) {
          this.setData({ storyGroups: Array.isArray(groups) ? groups : [] });
        }
      });
    }
    const storiesVersion = this._viewVersion;
    const loadStories = () => {
      if (this.currentView(storiesVersion)) this.loadStories(false);
    };
    if (!this.deferPanelTask?.('stories', loadStories)) loadStories();
    return account;
  },
  onHide() {
    this.cancelCampusCategoryCenter();
    this._unsubPublishQueue?.();
    this._unsubPublishQueue = null;
    this._unsubStories?.();
    this._unsubStories = null;
    this.finishPostRemoval();
    this.closeMembership();
    this.settleFollowAnimations();
    this.closeUnfollow(true);
    this.stopBrandBounce();
    const bar = typeof this.getShellDock === 'function' && this.getShellDock();
    if (bar) patchState(bar, { composerOpen: false });
    this.stopPostUpdates();
    this.closeAuthorMenu();
    if (this.data.commentPostId && !this.commentsUsingNativeMedia()) this.closeComments();
    if (this.data.storyViewerMode && !this._pickingStoryImage) {
      patchState(this, { storyViewerMode: '', storyInitialAuthorId: '', storyComposeImage: null });
    }
    this.stopHomeRefresh();
    this._visible = false;
    this._refreshing = false;
    this._feedRequests = {};
    this._viewVersion = (this._viewVersion || 0) + 1;
    if (!this._menuNavigating) this.closeMenu();
    this._openAfterRestore = false;
    patchState(this, { homeActive: false, loading: false, authChecking: false,
      feedLoading: false, feedMoreLoading: false, followingLoading: false, followingMoreLoading: false });
    this.setAuthBlocked(false);
  },
  onUnload() {
    if (this._unsubPublishQueue) { this._unsubPublishQueue(); this._unsubPublishQueue = null; }
    if (this._unsubStories) { this._unsubStories(); this._unsubStories = null; }
    this.finishPostRemoval();
    this.closeMembership();
    this.resetFollowAnimations();
    this.stopBrandBounce();
    const bar = typeof this.getShellDock === 'function' && this.getShellDock();
    if (bar) bar.setData({ composerOpen: false });
    this.stopPostUpdates();
    this.closeAuthorMenu();
    this.closeComments();
    this.stopHomeRefresh();
    this._unloaded = true;
    this._visible = false;
    this._viewVersion = (this._viewVersion || 0) + 1;
    this.setMenuTabBarOpen(false);
    this.setAuthBlocked(false);
  },
  onReady() { this.syncNavigation(); },
  openComments(event) { this.closeAuthorMenu(); this.revealHomeChrome(); this.stopHomeRefresh(); postActions.openComments.call(this, event); },
  backToFeedTop() {
    if (this._unloaded || this._visible === false || this.interactionBlocked() || this.data.menuOpen || this.data.commentPostId || this.data.brandRefreshPhase !== 'idle') return;
    this.revealHomeChrome();
    const tab = this.data.activeTab, key = `topTargets.${tab}`;
    const sequence = this._brandScrollSequence = (this._brandScrollSequence || 0) + 1;
    if (!this.data.brandBouncing) {
      this.setData({ brandBouncing: true });
      this._brandBounceTimer = setTimeout(() => this.finishBrandBounce(), 400);
    }
    // 清除再设置原生滚动锚点，手动下滑后再次点击也可回顶，不重建动态或图片。
    this.setData({ [key]: '' }, () => {
      const scroll = () => {
        if (this._unloaded || this._visible === false || sequence !== this._brandScrollSequence || this.data.activeTab !== tab ||
          this.interactionBlocked() || this.data.menuOpen || this.data.commentPostId) return;
        this.setData({ [key]: `home-${tab}-top` });
      };
      if (typeof wx.nextTick === 'function') wx.nextTick(scroll); else scroll();
    });
  },
  finishBrandBounce() {
    if (this._brandBounceTimer) { clearTimeout(this._brandBounceTimer); this._brandBounceTimer = null; }
    if (!this._unloaded && this.data.brandBouncing) this.setData({ brandBouncing: false });
  },
  stopBrandBounce() {
    this._brandScrollSequence = (this._brandScrollSequence || 0) + 1;
    this.finishBrandBounce();
  },
  onResize(event) {
    this.cancelCampusCategoryCenter();
    this._campusCenters = null;
    this.closeAuthorMenu();
    this.closePostPopover(true);
    this._homeWidth = event.size.windowWidth || this._homeWidth || 375;
    if (this.data.activeTab === 'campus') this.measureCampusCategories(this.data.campusStrip?.selected);
    this.configureHomeChrome();
    this.resetHomeChrome();
  },
  setHomeTab(key) {
    if (key === this.data.activeTab) return;
    const activeTabIndex = HOME_TABS.findIndex(tab => tab.key === key);
    if (activeTabIndex < 0) return;
    this.cancelCampusCategoryCenter();
    if (this.data.quoteOptions) {
      this.clearQuoteOptions();
      this.syncNavigation();
    }
    this.setData({ activeTab: key, activeTabIndex }, () => {
      if (key === 'campus' && !this._campusCenters) this.measureCampusCategories(this.data.campusStrip?.selected);
    });
  },
  syncNavigation(preparingReturn = false) {
    const bar = typeof this.getShellDock === 'function' && this.getShellDock();
    if (!bar || this._unloaded || (this._visible === false && !preparingReturn)) return;
    const values = {
      menuOpen: this.data.menuOpen, menuInstant: this.data.menuInstant, authBlocked: this.interactionBlocked(),
      commentsOpen: Boolean(this.data.commentPostId), composerOpen: Boolean(this.data.composerOpen || this.data.storyViewerMode),
      sheetCoversDock: this.sheetCoversDock(),
    };
    const compact = Boolean(this.data.chromeCompact && !values.menuOpen && !values.commentsOpen &&
      (!values.authBlocked || this.data.quoteOptions));
    if (typeof bar.syncFromPage === 'function' && !preparingReturn) bar.syncFromPage(0, { ...values, compact });
    else if (typeof bar.syncFromPage === 'function') patchState(bar, { ...values, compact });
    else patchState(bar, bar._switching ? values : { ...values, selected: 0, compact });
  },
  setMenuTabBarOpen(open) {
    const tabBar = typeof this.getShellDock === 'function' && this.getShellDock();
    if (tabBar) patchState(tabBar, { menuOpen: open, menuInstant: this.data.menuInstant });
  },
  interactionBlocked() { return Boolean(this.data.authChecking || this.data.composerOpen || this.data.unfollowTarget || this.data.membershipOpen || this.data.storyViewerMode || this.data.quoteOptions); },
  sheetCoversDock() {
    const { commentPostId, composerOpen, quoteOptions, authChecking, menuOpen, unfollowTarget, membershipOpen, storyViewerMode } = this.data;
    return !this._unloaded && this._visible !== false && Boolean((commentPostId || composerOpen || quoteOptions) &&
      !authChecking && !menuOpen && !unfollowTarget && !membershipOpen && !storyViewerMode);
  },
  setAuthBlocked(blocked) {
    const bar = typeof this.getShellDock === 'function' && this.getShellDock();
    if (bar) patchState(bar, { authBlocked: Boolean(blocked), sheetCoversDock: this.sheetCoversDock(),
      composerOpen: Boolean((this.data.composerOpen || this.data.storyViewerMode) && this._visible !== false && !this._unloaded) });
  },
  currentView(version) {
    return !this._unloaded && this._visible !== false && version === (this._viewVersion || 0);
  },
  async refreshUser(force = true, cached = userService.getCachedUser()) {
    if (this._refreshing || this.data.loading) return;
    this._refreshing = true;
    const version = this._viewVersion || 0;
    if (cached) this.applyUser(cached);
    else if (this.data.user) this.applyUser(null);
    patchState(this, { loading: !cached, error: '', accountHint: cached ? '' : '正在读取账号' });
    try {
      const user = await userService.restore({ force: force !== false });
      if (this.currentView(version) && (!cached || user !== cached || this._feedOwner !== this.followSessionKey())) this.applyUser(user);
    } catch (error) {
      if (this.currentView(version) && (!cached || !userService.getCachedUser())) this.applyUser(null, error.message || '账号信息读取失败');
    } finally {
      if (this.currentView(version)) {
        this._refreshing = false;
        patchState(this, { loading: false });
        if (this._openAfterRestore) { this._openAfterRestore = false; this.openMenu(); }
      }
    }
  },
  applyUser(user, error = '') {
    const previousId = this.data.user && this.data.user._id;
    const followOwner = this.followSessionKey();
    const feedOwnerChanged = this._feedOwner !== followOwner || previousId !== (user && user._id);
    this._feedOwner = followOwner;
    if (this._followPreviewOwner && this._followPreviewOwner !== followOwner) this.resetFollowAnimations();
    this._followPreviewOwner = followOwner;
    if (feedOwnerChanged) { this._feedViews = null; this.finishPostRemoval(); this.closeAuthorMenu(); this.closePostPopover(true); this.clearQuoteOptions(); }
    const accountChanged = Boolean(previousId && previousId !== (user && user._id));
    const schoolId = campusSchool(user), campusChanged = schoolId !== this.data.campusSchoolId || feedOwnerChanged;
    if (campusChanged) {
      this._campusCenters = null;
      this.cancelCampusCategoryCenter();
      if (this._feedRequests) delete this._feedRequests.campus;
    }
    if (campusChanged && this.data.campusSchoolId) this.closeComments();
    const avatarChanged = previousId !== (user && user._id) ||
      (this.data.user && this.data.user.avatarFileID || '') !== (user && user.avatarFileID || '');
    const avatarSource = user && user.avatarFileID || DEFAULT_AVATAR;
    if (previousId !== (user && user._id)) this.stopHomeRefresh();
    if (accountChanged) { this.closeComments(); this._followAction = null; }
    const profile = user && square.cachedFollowProfile?.(user.accountId);
    const identity = describeUser(user);
    patchState(this, { user, ...(Object.keys(identity).some(key => this.data.identity?.[key] !== identity[key]) ? { identity } : {}), error,
      ...(avatarChanged ? { homeAvatarSource: avatarSource, homeAvatarReady: avatarSource === DEFAULT_AVATAR, avatarFailed: false } : {}),
      ...(accountChanged ? { menuOpen: false, composerOpen: false, composerMedia: null } : {}),
      ...(campusChanged ? { campusSchoolId: schoolId, campusCategory: '', campusStrip: null, campusPosts: [], campusLoading: false,
        campusError: '', campusHasMore: false, campusCursor: '', campusMoreLoading: false,
        ...(this.data.campusSchoolId ? { composerOpen: false, composerMedia: null } : {}) } : {}),
      ...(feedOwnerChanged ? { storyGroups: user ? stories.cached() || [] : [], storyViewerMode: '', storyInitialAuthorId: '', storyComposeImage: null } : {}),
      ...(feedOwnerChanged ? { followingPosts: [], followingLoading: false, followingError: '', followingHasMore: false, followingCursor: '', followingMoreLoading: false } : {}),
      authChecking: false,
      accountHint: error ? '账号信息暂不可用' : '未登录', menuLikeCount: user ? (square.cachedOwnStats() || {}).receivedLikes ?? '—' : '—',
      followerCount: profile?.followerCount ?? '—', followingCount: profile?.followingCount ?? '—',
      ...(accountChanged ? { followByAccount: {}, unfollowBusy: false } : {}) });
    if (campusChanged && schoolId && this.data.activeTab === 'campus') this.measureCampusCategories(false);
    this.refreshFollowPresentation();
    if (accountChanged) this.setMenuTabBarOpen(false);
    this.setAuthBlocked(this.interactionBlocked());
    if (feedOwnerChanged && this._visible === true) {
      this._feedRequests = {};
      const feed = square.cachedFeed();
      patchState(this, { feedLoading: !feed && this.data.activeTab === 'square', feedMoreLoading: false });
      if (feed) this.showFeed(feed, 'square');
      else if (this.data.posts.length) this.setData({ posts: [] });
      if (this.isPostFeed()) this.loadFeed(false);
      this.loadStories(true);
    } else if (campusChanged && this._visible && this.data.activeTab === 'campus') this.loadFeed(true);
  },
  onHomeAvatarLoad(event) {
    if (event && event.currentTarget && event.currentTarget.dataset.source !== this.data.homeAvatarSource) return;
    if (!this.data.homeAvatarReady) this.setData({ homeAvatarReady: true });
  },
  onAvatarError(event) {
    if (event && event.currentTarget && event.currentTarget.dataset.source !== this.data.homeAvatarSource) return;
    if (this.data.homeAvatarSource !== DEFAULT_AVATAR) this.setData({ avatarFailed: true, homeAvatarSource: DEFAULT_AVATAR, homeAvatarReady: true });
  },
  openMenu() {
    if (this._unloaded || this._visible === false || this.data.menuOpen || this.data.composerOpen) return;
    this.revealHomeChrome();
    this.closeAuthorMenu();
    if (this.data.loading) {
      this._openAfterRestore = true;
      this.setData({ authChecking: true });
      this.setAuthBlocked(true);
      return;
    }
    this.setData({ authChecking: false });
    if (!this.data.user) {
      this.setAuthBlocked(false);
      wx.navigateTo({ url: '/pages/login/index' });
      return;
    }
    this.setAuthBlocked(false);
    this.stopHomeRefresh();
    this.setData({ menuOpen: true, menuInstant: false });
    this.setMenuTabBarOpen(true);
    this.refreshMenuStats();
  },
  refreshMenuStats() {
    const user = userService.getCachedUser(), version = userService.getSessionVersion();
    if (!user) return;
    const cached = square.cachedOwnStats();
    if (cached) this.setData({ menuLikeCount: cached.receivedLikes });
    square.getOwnStats().then(stats => {
      if (this._unloaded || this._visible === false || userService.getSessionVersion() !== version ||
          !this.data.user || this.data.user._id !== user._id) return;
      if (this.data.menuLikeCount !== stats.receivedLikes) this.setData({ menuLikeCount: stats.receivedLikes });
    }).catch(() => { /* 保留真实缓存；首次失败显示破折号，不伪造零获赞。 */ });
  },
  closeMenu() {
    if (!this.data.menuOpen || this._menuNavigating) return;
    this.setData({ menuOpen: false, menuInstant: false });
    this.setMenuTabBarOpen(false);
  },
  stopMenuEvent() {},
  onLoginPageSuccess(user) {
    if (this._unloaded) return;
    this.applyUser(user);
    this.setData({ loading: false, authChecking: false, error: '' });
    this.setAuthBlocked(false);
  },
  onLoginPageCancel() {
    if (this._unloaded) return;
    this._openAfterRestore = false;
    this.setData({ loading: false, authChecking: false, error: '' });
    this.setAuthBlocked(false);
  },
  prepareMenuReturn() {
    if (this._unloaded || !this._menuNavigating) return;
    const cached = userService.getCachedUser();
    patchState(this, { menuOpen: this.canRestoreMenu(cached), menuInstant: true });
    if (cached !== this.data.user) this.applyUser(cached);
    this.syncNavigation(true);
  },
  selectTab(event) {
    if (this._unloaded || this._visible === false || this.data.menuOpen || this.data.commentPostId || this.interactionBlocked()) return;
    const key = event?.detail?.key ?? event?.currentTarget?.dataset?.key;
    if (key === this.data.activeTab || !HOME_TABS.some(tab => tab.key === key)) return;
    this.closeAuthorMenu();
    this.resetHomeChrome();
    this.stopHomeRefresh();
    this.setHomeTab(key);
    if (this.isPostFeed()) return this.loadFeed(false);
  },
  isPostFeed() { return Boolean(FEED_FIELDS[this.data.activeTab]); },
  canRefreshFeed() {
    return !this._postRemoval && (this.data.activeTab === 'campus' && Boolean(this.data.campusSchoolId) || this.data.activeTab === 'square' || (this.data.activeTab === 'following' && Boolean(userService.getCachedUser())));
  },
  activeFeedPosts() { return this.data[FEED_FIELDS[this.data.activeTab]?.posts] || []; },
  onFollowingChanged(event) {
    if (this._feedRequests) delete this._feedRequests.following;
    const cached = square.cachedFollowingFeed();
    if (cached) this.showFeed(cached, 'following');
    patchState(this, { followingMoreLoading: false });
    if (this.data.activeTab === 'following' && !event.pending) this.loadFeed(true);
    if (!event.pending) this.loadStories(true);
  },
  closeAuthorMenu() {
    this._authorMenuTicket = (this._authorMenuTicket || 0) + 1;
    this._authorMenuSession = null;
    clearTimeout(this._authorMenuTimer);
    this._authorMenuTimer = null;
    if (!this._unloaded && this.data.authorMenu) this.setData({ authorMenu: null, authorMenuExpanded: false });
  },
  dismissAuthorMenu(afterClose) {
    const session = this._authorMenuSession;
    if (!session || !this.data.authorMenu) return;
    const ticket = ++this._authorMenuTicket;
    this._authorMenuSession = null;
    clearTimeout(this._authorMenuTimer);
    this.setData({ authorMenuExpanded: false, 'authorMenu.interrupted': Date.now() - session.startedAt < 240 }, () => {
      if (ticket !== this._authorMenuTicket) return;
      this._authorMenuTimer = setTimeout(() => {
        if (ticket !== this._authorMenuTicket) return;
        this.closeAuthorMenu();
        const user = userService.getCachedUser();
        if (typeof afterClose === 'function' && !this._unloaded && this._visible !== false && !this.interactionBlocked() &&
            session.version === userService.getSessionVersion() && session.account === (user && user._id)) afterClose();
      }, CLOSE_DURATION);
    });
  },
  openAuthorMenu(event) {
    if (this._unloaded || this._visible === false || this.interactionBlocked() || this.data.menuOpen || this.data.commentPostId || !this.isPostFeed()) return;
    const tab = this.data.activeTab, id = event.detail.id, post = this.activeFeedPosts().find(row => row._id === id);
    if (!post || !/^p_[a-f0-9]{40}$/.test(id)) return;
    const viewer = userService.getCachedUser();
    if (viewer && (viewer.accountId && post.author && post.author.accountId ? viewer.accountId === post.author.accountId : post.isOwn)) { this.closeAuthorMenu(); return; }
    if (this.data.authorMenu?.id === id && this._authorMenuSession) { this.dismissAuthorMenu(); return; }
    this.closeAuthorMenu();
    this.stopHomeRefresh();
    const ticket = this._authorMenuTicket, version = userService.getSessionVersion();
    const user = userService.getCachedUser(), account = user && user._id;
    const card = typeof this.selectComponent === 'function' && this.selectComponent((tab === 'following' ? '#home-following-post-' : '#home-post-') + id);
    if (!card || typeof card.getAvatarRect !== 'function') return;
    card.getAvatarRect(rect => {
      const currentUser = userService.getCachedUser();
      if (this._unloaded || this._visible === false || ticket !== this._authorMenuTicket || version !== userService.getSessionVersion() ||
          account !== (currentUser && currentUser._id) || this.interactionBlocked() || this.data.menuOpen || this.data.commentPostId || this.data.activeTab !== tab || !this.activeFeedPosts().some(row => row._id === id)) return;
      if (!rect || !Number.isFinite(rect.left) || !Number.isFinite(rect.bottom)) return;
      const isOwn = Boolean(currentUser && (currentUser.accountId && post.author && post.author.accountId ? currentUser.accountId === post.author.accountId : post.isOwn));
      if (isOwn) return;
      const layout = popoverLayout(wx, rect, 2, { windowWidth: this._homeWidth, safeTop: this.data.chromeSafeTop, origin: 'avatar' });
      this._authorMenuSession = { version, account, startedAt: Date.now() };
      const state = square.cachedFollowState?.(post.author.accountId);
      this.setData({ authorMenu: { ...layout, id, isOwn, following: state ? state.following : tab === 'following' }, authorMenuExpanded: true });
      this.hydrateFollowAuthors([post]);
    });
  },
  async selectAuthorAction(event) {
    const menu = this.data.authorMenu, session = this._authorMenuSession, action = event.currentTarget.dataset.action;
    if (!menu || !session) return;
    const user = userService.getCachedUser();
    const post = this.activeFeedPosts().find(row => row._id === menu.id);
    if (this._unloaded || this._visible === false || this.interactionBlocked() ||
        session.version !== userService.getSessionVersion() || session.account !== (user && user._id) ||
        !post || !['follow', 'profile'].includes(action) || menu.isOwn) { this.closeAuthorMenu(); return; }
    if (action === 'profile') { this.dismissAuthorMenu(() => this.viewAuthorProfile({ detail: { author: post.author } })); return; }
    if (!user) { this.dismissAuthorMenu(() => this.openMenu()); return; }
    const state = square.cachedFollowState(post.author.accountId);
    if (state ? state.following : menu.following) {
      this.dismissAuthorMenu(() => {
        this._unfollowSession = this.followSessionKey();
        this.setData({ unfollowTarget: { key: this.followAuthorKey(post), accountId: post.author.accountId, id: post._id, nickname: post.author.nickname || '该用户', avatar: post.author.avatarFileID || '' }, unfollowClosing: false });
        this.syncNavigation();
      });
      return;
    }
    this.dismissAuthorMenu();
    const request = this.persistFollowIntent(post.author.accountId, true);
    this.playFollowAnimation(post);
    return request;
  },
  followSessionKey() { const user = userService.getCachedUser(); return `${user ? user._id : 'guest'}:${userService.getSessionVersion()}`; },
  postRemovalTarget(id) {
    if (['square', 'campus'].includes(this.data.activeTab) && this.activeFeedPosts().some(post => post._id === id)) return 'home';
  },
  restorePostRemovalFeed(motion) {
    const tab = square.isCampusPost?.(motion?.id) ? 'campus' : 'square';
    const cached = tab === 'campus' ? square.cachedCampus(this.data.campusCategory) : square.cachedFeed();
    if (cached) this.showFeed(cached, tab);
  },
  followAuthorKey(post) { return post.author && post.author.accountId ? 'account:' + post.author.accountId : 'post:' + post._id; },
  refreshFollowPreviews(states, rows, changes) {
    if (this._unloaded) return;
    const patch = changes || {};
    const list = rows || [...this.data.posts, ...this.data.followingPosts, ...this.data.campusPosts];
    if (!states) states = square.followSnapshot?.(list.map(post => post.author?.accountId)).states;
    for (const post of list) {
      const record = this._followPreviewState && this._followPreviewState.get(this.followAuthorKey(post));
      const state = states ? states.get(post.author?.accountId) : square.cachedFollowState?.(post.author?.accountId);
      if (record && state && !state.following) { if (record.timer) clearTimeout(record.timer); this._followPreviewState.delete(this.followAuthorKey(post)); }
      const next = { followed: Boolean(state && state.following), phase: state && state.following ? record ? record.phase : 'followed' : 'idle' };
      const old = this.data.followPreviews[post._id];
      if ((!old && state) || old && (old.followed !== next.followed || old.phase !== next.phase)) patch[`followPreviews.${post._id}`] = next;
    }
    if (!changes && Object.keys(patch).length) this.setData(patch);
  },
  playFollowAnimation(post) {
    const owner = this.followSessionKey();
    if (this._followPreviewOwner && this._followPreviewOwner !== owner) this.resetFollowAnimations();
    this._followPreviewOwner = owner;
    const key = this.followAuthorKey(post), states = this._followPreviewState || (this._followPreviewState = new Map());
    if (this._unloaded || this._visible === false) return;
    if (states.get(key)?.timer) clearTimeout(states.get(key).timer);
    const record = { phase: 'following', timer: null }; states.set(key, record);
    this.refreshFollowPreviews();
    // CSS完成加号/勾及圆钮两阶段动画；只在云端确认后播放并在结束后落定动画状态，不逐帧写页面。
    record.timer = setTimeout(() => {
      if (this._unloaded || this._visible === false || owner !== this.followSessionKey() || this._followPreviewState !== states || states.get(key) !== record) return;
      record.timer = null; record.phase = 'followed'; this.refreshFollowPreviews();
    }, 1250);
  },
  settleFollowAnimations() {
    if (!this._followPreviewState) return;
    for (const record of this._followPreviewState.values()) { if (record.timer) clearTimeout(record.timer); record.timer = null; record.phase = 'followed'; }
    this.refreshFollowPreviews();
  },
  resetFollowAnimations() {
    if (this._followPreviewState) for (const record of this._followPreviewState.values()) if (record.timer) clearTimeout(record.timer);
    this._followPreviewState = new Map(); this._followPreviewOwner = null;
    this.closeUnfollow(true);
    if (!this._unloaded && Object.keys(this.data.followPreviews).length) this.setData({ followPreviews: {} });
  },
  closeUnfollow(immediate = false) {
    const ticket = this._unfollowCloseVersion = (this._unfollowCloseVersion || 0) + 1;
    if (this._unfollowCloseTimer) { clearTimeout(this._unfollowCloseTimer); this._unfollowCloseTimer = null; }
    if (!this.data.unfollowTarget || this._unloaded) return;
    const target = this.data.unfollowTarget;
    const finish = () => {
      if (this._unloaded || ticket !== this._unfollowCloseVersion || this.data.unfollowTarget !== target) return;
      this._unfollowCloseTimer = null;
      this._unfollowSession = null;
      this.setData({ unfollowTarget: null, unfollowClosing: false }); this.syncNavigation();
    };
    if (immediate) { finish(); return; }
    this.setData({ unfollowClosing: true }); this._unfollowCloseTimer = setTimeout(finish, 404);
  },
  cancelUnfollow() { if (!this.data.unfollowClosing) this.closeUnfollow(); },
  confirmUnfollow() {
    const target = this.data.unfollowTarget, owner = this.followSessionKey();
    if (!target || this.data.unfollowClosing || this._unloaded || this._visible === false) return;
    if (this._unfollowSession !== owner) { this.resetFollowAnimations(); return; }
    const request = this.persistFollowIntent(target.accountId, false);
    const record = this._followPreviewState && this._followPreviewState.get(target.key);
    if (record?.timer) clearTimeout(record.timer);
    if (this._followPreviewState) this._followPreviewState.delete(target.key);
    this.refreshFollowPreviews(); this.closeUnfollow();
    return request;
  },
  showFeed(result, tab = 'square') {
    if (this._postRemoval && tab !== 'following' && (tab === 'campus') === Boolean(square.isCampusPost?.(this._postRemoval.id))) {
      this._postRemoval.feedUpdated = true;
      return;
    }
    const fields = FEED_FIELDS[tab];
    const current = this.data[fields.posts];
    const views = this._feedViews ||= {};
    const prior = views[tab];
    const minute = Math.floor(Date.now() / 60000);
    const position = tab === 'square' ? result.nextOffset : result.nextCursor;
    if (!this.data[fields.loading] && prior && prior.minute === minute && prior.source === result.items && current.length === prior.rows.length &&
        this.data[fields.more] === result.hasMore && this.data[fields.position] === position) {
      this.hydrateFollowAuthors(prior.rows);
      return;
    }
    const visible = square.visiblePosts?.(result.items) || result.items;
    const values = {};
    if (visible.length < current.length || current.some((post, index) => post._id !== visible[index]._id)) {
      // 刷新、删除或重新排序时重新对齐列表。
      values[fields.posts] = visible.map(postPreview);
    } else {
      visible.forEach((row, index) => {
        if (prior && prior.minute === minute && prior.rows[index] === row && current[index]?._id === row._id) return;
        const next = postPreview(row), previous = current[index], path = `${fields.posts}[${index}]`;
        if (!previous || Object.keys(previous).some(key => !Object.prototype.hasOwnProperty.call(next, key))) {
          values[path] = next;
          return;
        }
        for (const [key, value] of Object.entries(next)) {
          const old = previous[key];
          if (old === value) continue;
          if (value && typeof value === 'object' && JSON.stringify(old) === JSON.stringify(value)) continue;
          values[`${path}.${key}`] = value;
        }
      });
    }
    views[tab] = { minute, source: result.items, rows: visible };
    // 首批列表和占位状态同次提交，空结果也能直接进入正确的空态。
    if (this.data[fields.loading]) values[fields.loading] = false;
    if (this.data[fields.more] !== result.hasMore) values[fields.more] = result.hasMore;
    if (this.data[fields.position] !== position) values[fields.position] = position;
    if (Object.keys(values).length) this.setData(values);
    this.hydrateFollowAuthors(visible);
  },
  loadFeed(force = false, append = false, switchingCategory = false) {
    const tab = this.data.activeTab, fields = FEED_FIELDS[tab];
    if (!fields || this._unloaded || this._visible === false) return;
    const following = tab === 'following', campus = tab === 'campus';
    const category = this.data.campusCategory, schoolId = this.data.campusSchoolId;
    if (campus && (!schoolId || schoolId !== campusSchool(userService.getCachedUser()))) return;
    if (following && !userService.getCachedUser()) return;
    const requests = this._feedRequests || (this._feedRequests = {});
    if (requests[tab]) {
      const pending = requests[tab];
      if (force && pending.append) {
        const version = this._viewVersion || 0, session = this.followSessionKey();
        return pending.promise.then(() => {
          if (this.currentView(version) && this.data.activeTab === tab && session === this.followSessionKey()) return this.loadFeed(true);
        });
      }
      return pending.promise;
    }
    if (tab === 'square' && force && !append) this.loadStories(true);
    const request = { append };
    requests[tab] = request;
    const version = this._viewVersion || 0, session = this.followSessionKey();
    const ownsRequest = () => this.currentView(version) && this._feedRequests?.[tab] === request;
    const current = () => ownsRequest() && session === this.followSessionKey() && (!campus || schoolId === campusSchool(userService.getCachedUser()) && category === this.data.campusCategory);
    const cached = campus ? square.cachedCampus(category) : following ? square.cachedFollowingFeed() : square.cachedFeed();
    if (cached && (!append || !this.data[fields.posts].length)) this.showFeed(cached, tab);
    const reset = campus && switchingCategory && !cached;
    patchState(this, { ...(reset ? { campusPosts: [], campusHasMore: false, campusCursor: '' } : {}),
      [fields.loading]: !cached && (reset || !this.data[fields.posts].length), [fields.appending]: append, [fields.error]: '' });
    if (!force && !append && cached && (campus ? square.isCampusFresh?.(category) : square.isFeedFresh?.(tab))) {
      delete requests[tab];
      return Promise.resolve();
    }
    request.promise = (async () => {
      try {
        const position = this.data[fields.position];
        const options = { force, ...(!force && !append && this._chromePositions?.[tab] > 1 ? { reading: true } : {}) };
        const result = campus ? await square.listCampus({ category, ...options, cursor: append ? position : '' }) :
          following ? await square.listFollowing({ ...options, cursor: append ? position : '' }) :
            await square.list({ ...options, offset: append ? position : 0 });
        if (current() && (result !== cached || force || append)) this.showFeed(result, tab);
      } catch (error) {
        if (current() && campus && ['CAMPUS_SCHOOL_REQUIRED', 'CAMPUS_SCHOOL_CHANGED'].includes(error.code)) {
          this.setData({ campusPosts: [], campusHasMore: false, campusCursor: '' });
          this.closeComments();
          this.refreshUser(true);
        }
        if (current() && (force || append || !this.data[fields.posts].length) && !['SESSION_CHANGED', 'BLOCK_CHANGED'].includes(error.code)) patchState(this, { [fields.loading]: false, [fields.appending]: false, [fields.error]: error.message || '动态读取失败，请稍后重试' });
      } finally {
        if (current()) patchState(this, { [fields.loading]: false, [fields.appending]: false });
        else if (ownsRequest()) this.applyUser(userService.getCachedUser());
        if (requests[tab] === request) delete requests[tab];
      }
    })();
    return request.promise;
  },
  retryFeed() { return this.loadFeed(true); },
  loadMoreFeed(event) {
    const tab = this.data.activeTab, source = event?.currentTarget?.dataset?.feed, fields = FEED_FIELDS[tab];
    if (fields && (!source || source === tab) && !this._postRemoval && !this.data.menuOpen && !this.data.authorMenu && !this.data.commentPostId && !this.interactionBlocked() && !this.data.pullRefreshing && this.data[fields.more]) return this.loadFeed(false, true);
  },
  openComposer(event) {
    if (this.interactionBlocked() || this.data.menuOpen || this.data.commentPostId) return;
    if (!this.data.user) { this.revealHomeChrome(); this.openMenu(); return; }
    this.closeAuthorMenu();
    this.stopHomeRefresh();
    const initial = event?.quotePost || event?.editPost;
    const campus = initial ? initial.scope === 'campus' : event?.mediaImport ? event.mediaImport.campus === true : this.data.activeTab === 'campus';
    if (campus && !this.data.campusSchoolId) return;
    this.setData({ composerOpen: true, composerCampus: campus, composerCategory: initial?.campusSection || event?.mediaImport?.category || this.data.campusCategory, composerQuote: event && event.quotePost || null, composerQuoteOwnerId: this.data.user._id,
      composerMedia: event?.mediaImport || null, composerEdit: event && event.editPost || null, composerEditOwnerId: event && event.editPost ? this.data.user._id : '' });
    this.revealHomeChrome();
    this.syncNavigation();
  },
  closeComposer(event) {
    this.setData({ composerOpen: false, composerQuote: null, composerQuoteOwnerId: '', composerMedia: null, composerEdit: null, composerEditOwnerId: '' });
    const user = userService.getCachedUser();
    if ((user && user._id) !== (this.data.user && this.data.user._id)) this.applyUser(user);
    if (event.detail.published && !event.detail.edited) {
      square.consumePublication();
      this.setHomeTab('square');
      const cached = square.cachedFeed();
      if (cached) this.showFeed(cached);
      this.loadFeed(false);
    }
    this.syncNavigation();
  },
  campusEntry(event) {
    if (!this.data.campusSchoolId || this.data.activeTab !== 'campus') return;
    const title = event.currentTarget.dataset.label;
    getApp().showGlassToast({ title: title + '暂未开放' });
  },
  selectCampusCategory(event) {
    const category = event.currentTarget.dataset.key;
    if (!this.data.campusSchoolId || this.data.activeTab !== 'campus' || this.interactionBlocked() ||
      !this.data.campusCategories.some(item => item.key === category)) return;
    const changed = category !== this.data.campusCategory;
    this.cancelCampusCategoryCenter();
    const patch = {};
    if (changed) {
      this.stopHomeRefresh();
      this.finishPostRemoval();
      if (this._feedRequests) delete this._feedRequests.campus;
      patch.campusCategory = category;
    }
    if (this._campusCenters) patch.campusStrip = this.campusStripTarget(category);
    if (changed || patch.campusStrip) this.setData(patch);
    if (!this._campusCenters) this.measureCampusCategories(true);
    if (changed) return this.loadFeed(false, false, true);
  },
  campusStripTarget(category) {
    const centers = this._campusCenters;
    // A repeated tap after dragging must also start a new transition.
    return { left: centers.get(category), min: centers.get(''), max: centers.get(this.data.campusCategories[this.data.campusCategories.length - 1].key),
      selected: true, id: (this.data.campusStrip?.id || 0) + 1 };
  },
  cancelCampusCategoryCenter() { this._campusCategoryCenter = null; },
  measureCampusCategories(center) {
    if (!this.data.campusSchoolId || this.data.activeTab !== 'campus' || !this.createSelectorQuery) return;
    const request = this._campusCategoryCenter = {};
    const version = this._viewVersion || 0, session = this.followSessionKey();
    const query = this.createSelectorQuery();
    query.select('.campus-category-scroll').boundingClientRect();
    query.select('.campus-categories').boundingClientRect();
    query.selectAll('.campus-category').boundingClientRect();
    query.exec(([viewport, strip, buttons] = []) => {
      if (request !== this._campusCategoryCenter || !this.currentView(version) || this.data.activeTab !== 'campus' ||
        session !== this.followSessionKey()) return;
      this._campusCenters = campusCategoryCenters(this.data.campusCategories, viewport, strip, buttons, 2);
      if (!this._campusCenters) return;
      const target = this.campusStripTarget(this.data.campusCategory);
      if (!center) { target.left = 0; target.selected = false; }
      this.setData({ campusStrip: target });
    });
  },
  showCampusPublication() {
    const post = square.consumeCampusPublication?.();
    if (!post || !this.data.campusSchoolId || this.data.campusSchoolId !== campusSchool(userService.getCachedUser())) return;
    this.stopHomeRefresh();
    if (this._feedRequests) delete this._feedRequests.campus;
    this.setHomeTab('campus');
    const category = this.data.campusCategory && this.data.campusCategory === post.campusSection ? post.campusSection : '';
    if (category !== this.data.campusCategory) this.setData({ campusCategory: category, campusPosts: [], campusHasMore: false, campusCursor: '' });
    const cached = square.cachedCampus(category);
    if (cached) this.showFeed(cached, 'campus');
    else this.showFeed({ items: [post], nextCursor: '', hasMore: false }, 'campus');
    clearTimeout(this._enterPostTimer);
    this.setData({ enteringPostId: post._id });
    this._enterPostTimer = setTimeout(() => {
      if (!this._unloaded && this.data.enteringPostId === post._id) this.setData({ enteringPostId: '' });
    }, 640);
    return this.loadFeed(true);
  },
  loadStories(force = false) {
    if (this._unloaded || this._visible === false) return;
    const user = userService.getCachedUser();
    if (!user) {
      if (this.data.storyGroups.length || this.data.storyViewerMode) this.closeStoryViewer();
      return;
    }
    if (user._id !== this.data.user?._id) return;
    const isForce = force === true;
    const version = this._viewVersion || 0;
    const session = this.followSessionKey();
    const cached = stories.cached();
    if (cached && JSON.stringify(cached) !== JSON.stringify(this.data.storyGroups)) this.setData({ storyGroups: cached });
    return stories.list(isForce).then(groups => {
      if (!this.currentView(version) || session !== this.followSessionKey()) return;
      if (Array.isArray(groups) && JSON.stringify(groups) !== JSON.stringify(this.data.storyGroups)) this.setData({ storyGroups: groups });
    }).catch(() => { /* 保留已有时刻缓存，不打断首页浏览。 */ });
  },
  async createStory() {
    if (this._unloaded || this._visible === false || this.data.menuOpen || this.data.commentPostId) return;
    if (this.interactionBlocked() && this.data.storyViewerMode !== 'compose') return;
    this.revealHomeChrome();
    const user = userService.getCachedUser();
    if (!user) { this.openMenu(); return; }
    if (user._id !== this.data.user?._id) return;
    const session = this.followSessionKey();
    this.closeAuthorMenu();
    this.stopHomeRefresh();
    this.measureStoryTarget();
    this._pickingStoryImage = true;
    try {
      const chosen = await media.chooseImages(1, true);
      if (this._unloaded || session !== this.followSessionKey() || !chosen?.length) return;
      this.setData({
        storyViewerMode: 'compose',
        storyInitialAuthorId: '',
        storyComposeImage: chosen[0],
      });
      this.syncNavigation();
    } catch (err) {
      const msg = err && err.errMsg ? String(err.errMsg) : '';
      if (session === this.followSessionKey() && !msg.includes('cancel')) {
        getApp().showGlassToast({ title: err && err.message ? err.message : '选择时刻素材失败，请重试' });
      }
    } finally {
      this._pickingStoryImage = false;
    }
  },
  openStoryViewer(event) {
    if (this._unloaded || this._visible === false || this.interactionBlocked() || this.data.menuOpen || this.data.commentPostId) return;
    const user = userService.getCachedUser();
    if (!user) { this.openMenu(); return; }
    const authorId = event && event.detail && event.detail.authorId || '';
    if (user._id !== this.data.user?._id || !authorId || !this.data.storyGroups.some(group => group.authorId === authorId)) return;
    this.revealHomeChrome();
    this.closeAuthorMenu();
    this.stopHomeRefresh();
    this.setData({
      storyViewerMode: 'view',
      storyInitialAuthorId: authorId,
      storyComposeImage: null,
    });
    this.syncNavigation();
  },
  closeStoryViewer() {
    const cached = userService.getCachedUser() ? stories.cached() : [];
    this.setData({
      storyViewerMode: '',
      storyInitialAuthorId: '',
      storyComposeImage: null,
      ...(cached ? { storyGroups: cached } : {}),
    });
    this.syncNavigation();
  },
  measureStoryTarget() {
    const tray = typeof this.selectComponent === 'function' && this.selectComponent('#home-story-tray');
    if (!tray || typeof tray.getOwnAvatarRect !== 'function') return;
    tray.getOwnAvatarRect(rect => {
      if (this._unloaded || !rect || !rect.width) return;
      this.setData({
        storyTargetRect: {
          cx: rect.left + rect.width / 2,
          cy: rect.top + rect.height / 2,
          size: rect.width,
        },
      });
    });
  },
  onStoryPublished() {
    const cached = stories.cached();
    if (cached) this.setData({ storyGroups: cached });
  },
  onStoryPublishLanded() {
    this.setData({ storyPublishPulse: (this.data.storyPublishPulse || 0) + 1 });
  },
  onStoryDeleted() {
    const cached = stories.cached();
    if (cached) this.setData({ storyGroups: cached });
  },
  onStoryAuthorTap(event) {
    const accountId = event && event.detail && event.detail.accountId;
    if (!accountId) return;
    this.closeStoryViewer();
    wx.navigateTo({ url: `/pages/profile/index?accountId=${encodeURIComponent(accountId)}` });
  },
});
