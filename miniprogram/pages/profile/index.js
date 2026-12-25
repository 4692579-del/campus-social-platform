const { patchDisplay } = require('../../utils/display-patch');
const { openTab } = require('../../shell/navigation');
const userService = require('../../services/user');
const { describeUser } = require('../../utils/user-role');
const { describeInterests, profileInterestIds, MAX_INTEREST_COUNT } = require('../../utils/interests');
const { menuItems, utilityMenuItems } = require('../../utils/account-menu');
const square = require('../../services/square');
const { postPreview, postView } = require('../../utils/post-view');
const postActions = require('../../utils/post-actions');
const postRemovalMotion = require('../../utils/post-removal-motion');
const { labelIndicator } = require('../../utils/label-indicator');
const { showGlassModal } = require('../../utils/glass-dialog');
const publishQueue = require('../../services/publish-queue');
const drafts = require('../../services/post-drafts');
const { campusSchool } = require('../../utils/campus');
const { columnsFor, coverHeight, pressMotionStyle, pressPeakDelay } = require('../../utils/history-card');
const { videoSurfaceStyle } = require('../../utils/post-image-layout');
const postImages = require('../../services/post-images');
const publicProfile = require('./public-profile');
const { navigationLayout, defaultGeometry, navigationState, navigationOpacity, pullState } = require('./profile-navigation');
const { CYCLE, REFILL, clamp } = require('../../utils/cui-refresh-drawing');
const PROFILE_PULL_MOTION_MS = 220;
const PROFILE_NAV_FADE_MS = 192;
const PROFILE_NAV_FRAME_MS = 16;
const PROFILE_POST_ROWS = { posts: 'ownPosts', quotes: 'quotePosts', reposts: 'repostPosts' };
const PROFILE_TAB_EDGE_INSET = 16;
const PROFILE_TAB_ICON_SIZE = 44;
const PROFILE_ACTION_TEXT_SIZE = 28;
const PROFILE_TAB_LABEL_GAP = 12;
const PROFILE_TAB_ARROW_SPACE = 30;
const PROFILE_TAB_LABEL_WIDTH = 2 * PROFILE_ACTION_TEXT_SIZE;
const profileTabStyle = [
  `--profile-tab-edge-inset: ${PROFILE_TAB_EDGE_INSET}rpx`,
  `--profile-tab-icon-size: ${PROFILE_TAB_ICON_SIZE}rpx`,
  `--profile-action-text-size: ${PROFILE_ACTION_TEXT_SIZE}rpx`,
  `--profile-tab-text-width: ${PROFILE_TAB_LABEL_WIDTH}rpx`,
  `--profile-tab-label-gap: ${PROFILE_TAB_LABEL_GAP}rpx`,
  `--profile-tab-arrow-space: ${PROFILE_TAB_ARROW_SPACE}rpx`,
].join(';');

const userReportReasons = [
  { key: 'spam', label: '垃圾广告' },
  { key: 'illegal', label: '违法违规' },
  { key: 'sexual', label: '色情低俗' },
  { key: 'abuse', label: '辱骂骚扰' },
  { key: 'other', label: '其他问题' },
];
const profileScopeOptions = [
  { key: 'square', label: '动态广场' }, { key: 'campus', label: '校园圈' },
];
const profileScopeFields = { posts: 'postScope', replies: 'replyScope', reposts: 'repostScope', album: 'mediaScope', drafts: 'draftScope' };
const profileScopeKinds = { posts: ['posts'], replies: [], reposts: ['quotes', 'reposts'], album: ['album', 'videos'], drafts: ['drafts'] };
const profileScopedRows = { ...PROFILE_POST_ROWS, album: 'albumImages', videos: 'videos', drafts: 'draftColumns' };
const profileTabMenus = {
  reposts: { tab: 'reposts', label: '切换引用或转发', field: 'repostTab', select: 'selectRepostTab',
    options: [
    { key: 'quotes', label: '引用' }, { key: 'reposts', label: '转发' },
  ] },
  media: { tab: 'album', label: '切换相册或视频', field: 'mediaTab', select: 'selectMediaTab',
    options: [
    { key: 'album', label: '相册' }, { key: 'videos', label: '视频' },
  ] },
};
const profileContentTabs = [
  { key: 'posts', label: '动态', icon: 'posts', empty: '还没有发布动态' },
  { key: 'replies', label: '回复', iconSource: '/images/profile-tabs/replies', iconExtension: 'svg', empty: '还没有回复' },
  { key: 'reposts', label: '引用', iconSource: '/images/profile-tabs/quotes', iconExtension: 'svg', empty: '还没有发布引用', menuKind: 'reposts', menuLabel: profileTabMenus.reposts.label },
  { key: 'album', label: '相册', iconSource: '/images/interface/album', iconExtension: 'svg', empty: '还没有上传照片', menuKind: 'media', menuLabel: profileTabMenus.media.label },
];
const ownContentTabs = [...profileContentTabs,
  { key: 'drafts', label: '草稿', iconSource: '/images/profile-tabs/drafts', iconExtension: 'svg', empty: '还没有保存的草稿' },
];

function wxCall(name, options) {
  return new Promise((resolve, reject) => wx[name]({ ...options, success: resolve, fail: reject }));
}

Page({
  ...postActions,
  ...postRemovalMotion,
  ...publicProfile.methods,
  data: {
    unfollowTarget: null, unfollowClosing: false, unfollowBusy: false,
    profileFollowing: false, followBusy: false, followError: '',
    isVisitor: false, profileUser: null, profileAccountId: '', profileUnavailable: false, profileBlocked: false, user: null, loading: false, error: '', identity: describeUser(null),
    coverBusy: false, coverRetry: false, coverFailed: false, coverFileID: '',
    joinedText: '', profileInterests: [], isVerified: false, certificationAction: '去认证',
    navTop: 28, navButtonHeight: 32, navHeight: 72, searchLeft: 68, moreLeft: 124, navTitleInset: 116,
    coverHeight: 202, navCoverOffset: 0, navBlurOpacity: 0, navShadeOpacity: 0, navTitleOpacity: 0, navActionsOpacity: 1, postCountText: '动态',
    coverArtHeight: 250, pullMax: 48, pullThreshold: 30,
    profilePullOffset: 0, pullDragging: false, profileRefreshing: false, profileRefreshPhase: 'idle',
    menuOpen: false, confirmingLogout: false, composerOpen: false, quoteOptions: null,
    authChecking: true,
    menuItems, utilityMenuItems,
    likeCount: '—', followingCount: '—', followerCount: '—', selectedContent: 'posts', contentIndex: 0,
    ...labelIndicator({}, 0, 0, profileContentTabs.length, PROFILE_TAB_ICON_SIZE + PROFILE_TAB_LABEL_GAP + PROFILE_TAB_LABEL_WIDTH),
    contentTabs: profileContentTabs,
    profileScopeOptions, profileScopeViews: { square: {}, campus: {} }, profileCampusDenied: false, profilePanelScrollFloor: 0,
    profileTabStyle,
    emptyText: '还没有发布动态', commentPostId: '', historyCommentPostId: '', historyReplyId: '', historyReplyInput: false,
    postPopover: null, replyScope: 'square', repostTab: 'quotes', repostScope: 'square', mediaTab: 'album', mediaScope: 'square', postScope: 'square', postRemoval: null, enteringPostId: '', pinnedPostId: '', ownPosts: [], postsLoading: false, postsMoreLoading: false,
    draftScope: 'square', draftColumns: [], draftError: '', draftPressId: '', draftPressStyle: pressMotionStyle, composerDraftId: '', composerDraftOwnerId: '',
    postsError: '', postsHasMore: false, postsOffset: 0,
    quotePosts: [], quotesLoading: false, quotesMoreLoading: false, quotesError: '', quotesHasMore: false, quotesOffset: 0,
    repostPosts: [], repostsLoading: false, repostsMoreLoading: false, repostsError: '', repostsHasMore: false, repostsOffset: 0,
    albumImages: [], albumLoading: false, albumMoreLoading: false, albumHasMore: false, albumOffset: 0, albumError: '',
    videos: [], videosLoading: false, videosMoreLoading: false, videosHasMore: false, videosCursor: '', videosError: '', videoPlayback: null,
  },
  profileScopeFieldsFor(kind) {
    if (kind === 'drafts') return { draftColumns: [], draftError: '' };
    return { [profileScopedRows[kind]]: [], [kind + 'Loading']: false, [kind + 'MoreLoading']: false,
      [kind + 'HasMore']: false, [kind + 'Error']: '', ...(kind === 'videos' ? { videosCursor: '' } : { [kind + 'Offset']: 0 }),
      ...(kind === 'posts' ? { pinnedPostId: '' } : {}) };
  },
  scopeContentData(kind, scope) {
    const active = kind === 'drafts' ? this.data.draftScope : this.contentScope(kind);
    return scope === active ? this.data : this.data.profileScopeViews[scope];
  },
  patchScopeContent(kind, scope, patch) {
    if (this.scopeContentData(kind, scope) === this.data) patchDisplay(this, patch);
    else this.setData(Object.fromEntries(Object.entries(patch).map(([key, value]) => [`profileScopeViews.${scope}.${key}`, value])));
  },
  clearDeniedCampusContent(kind, scope, error) {
    if (scope !== 'campus' || !['CAMPUS_SCHOOL_REQUIRED', 'CAMPUS_SCHOOL_CHANGED'].includes(error.code)) return;
    this.stopProfileVideo();
    this._profilePostViews = {};
    const patch = { profileCampusDenied: true, 'profileScopeViews.campus': {} };
    for (const type of Object.keys(profileScopedRows)) {
      if (type !== kind) this._profileScopeReads?.delete(`${type}:campus`);
      this._profileScopeReady?.delete(`${type}:campus`);
      if (this.scopeContentData(type, scope) === this.data) Object.assign(patch, this.profileScopeFieldsFor(type));
    }
    this._campusStatsReady = false;
    if (this._profileScopeStats) delete this._profileScopeStats.campus;
    if (this.contentScope() === scope) Object.assign(patch, { likeCount: '—', postCountText: '动态' });
    this.setData(patch);
  },
  contentScope(kind = this.data.selectedContent) {
    if (kind === 'drafts') return 'square';
    const scope = kind === 'posts' ? this.data.postScope : kind === 'replies' ? this.data.replyScope :
      ['album', 'videos'].includes(kind) ? this.data.mediaScope : this.data.repostScope;
    return scope === 'campus' ? 'campus' : 'square';
  },
  cachedProfileContent(kind, scope = this.contentScope(kind)) {
    const accountId = this.data.isVisitor ? this.data.profileAccountId : '';
    if (scope === 'campus') return this.data.profileCampusDenied ? null : square.cachedPublicContent(accountId, kind, scope);
    if (this.data.isVisitor) return square.cachedPublicContent(accountId, kind);
    return kind === 'album' ? square.cachedAlbum() : square.cachedOwnFeed(kind);
  },
  cancelScopedReads() {
    const requests = this._profileScopeReads;
    this._profileScopeReads = new Map();
    for (const { kind, scope } of requests?.values() || []) {
      this.patchScopeContent(kind, scope, { [kind + 'Loading']: false, [kind + 'MoreLoading']: false });
    }
  },
  resetScopedContent() {
    this.cancelScopedReads();
    this._profilePostViews = {};
    this._profileScopeReady = new Set();
    this._profileScopeStats = {};
    this._campusStatsReady = false;
    this._statsScope = null;
    this.setData({ profileScopeViews: { square: {}, campus: {} }, profileCampusDenied: false, profilePanelScrollFloor: 0 });
  },
  refreshScopedStats(force = false, reuse = false) {
    const scope = this.contentScope(), user = userService.getCachedUser();
    if (scope !== this._statsScope) {
      if (this._statsScope) {
        this._profileScopeStats ||= {};
        this._profileScopeStats[this._statsScope] = { likeCount: this.data.likeCount, postCountText: this.data.postCountText };
      }
      if (this._statsScope || scope === 'campus') patchDisplay(this, this._profileScopeStats?.[scope] || { likeCount: '—', postCountText: '动态' });
      this._statsScope = scope;
    }
    if (scope !== 'campus') {
      if (this.data.isVisitor) {
        const profile = this.data.profileUser;
        if (profile) patchDisplay(this, { likeCount: profile.receivedLikes ?? '—', postCountText: Number.isSafeInteger(profile.postCount) ? profile.postCount + ' 条动态' : '动态' });
        return;
      }
      if (this.data.postScope === 'square') this.updatePostCount(this.cachedProfileContent('posts'));
      if (!reuse) return this.refreshOwnLikes(force);
      const stats = square.cachedOwnStats?.();
      if (stats) patchDisplay(this, { likeCount: stats.receivedLikes });
      return;
    }
    const id = this.data.isVisitor ? this.data.profileAccountId : user?.accountId;
    if (reuse && this._campusStatsReady || !campusSchool(user) || !id || !square.getCampusProfileStats || this.data.profileBlocked || this.data.profileCampusDenied) return;
    const version = userService.getSessionVersion(), view = this._viewVersion || 0;
    return square.getCampusProfileStats(id, force).then(stats => {
      if (this.currentView(view) && version === userService.getSessionVersion() && !this.data.profileBlocked && !this.data.profileUnavailable && !this.data.profileCampusDenied &&
        campusSchool(userService.getCachedUser()) === campusSchool(user)) {
        const patch = { likeCount: stats.receivedLikes, postCountText: Number.isSafeInteger(stats.postCount) ? stats.postCount + ' 条动态' : '动态' };
        this._campusStatsReady = true;
        this._profileScopeStats ||= {};
        this._profileScopeStats.campus = patch;
        if (this.contentScope() === scope) patchDisplay(this, patch);
      }
    }).catch(() => {});
  },
  onLoad(options = {}) {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    this._menuSource = [...pages.slice(0, -1)].reverse().map(page => page.activePanel?.() || page).find(page => typeof page.prepareMenuReturn === 'function');
    this.updateNavigationLayout();
    this._unsubPublishQueue = publishQueue.onPublished(detail => {
      if (this._unloaded) return;
      if (detail?.type === 'profile' && detail.user && !this.data.isVisitor) {
        this.applyUser(detail.user);
        return;
      }
      if (detail?.type === 'post' && !this.data.isVisitor) {
        this.refreshScopedStats();
        if (this.data.selectedContent === 'drafts') this.loadDrafts();
        if (!detail.edited && detail.postId) {
          clearTimeout(this._enterPostTimer);
          this.setData({ enteringPostId: detail.postId });
          this._enterPostTimer = setTimeout(() => {
            this._enterPostTimer = null;
            if (!this._unloaded && this.data.enteringPostId === detail.postId) this.setData({ enteringPostId: '' });
          }, 640);
        }
        const cached = this.cachedProfileContent('posts');
        if (cached) this.showOwnPosts(cached);
        const quotes = this.cachedProfileContent('quotes');
        if (quotes) this.showOwnQuotes(quotes);
        const reposts = this.cachedProfileContent('reposts');
        if (reposts) this.showProfilePosts(reposts, 'reposts');
        if (this.data.selectedContent === 'reposts') this.loadProfilePosts(this.data.repostTab);
        else this.loadOwnPosts(false);
        if (!detail.reposted) {
          const album = this.cachedProfileContent('album');
          if (album) this.showAlbum(album);
          if (this.data.selectedContent === 'album') this.loadProfileMedia();
        }
      }
    });
    const cached = userService.getCachedUser();
    if (options.accountId !== undefined && (!cached || cached.accountId !== options.accountId)) {
      this.initializePublicProfile(options.accountId);
      this.syncContentIndicator();
      return;
    }
    if (cached) this.applyUser(cached);
  },
  onUnload() {
    this.clearDraftPress();
    if (this._unsubPublishQueue) { this._unsubPublishQueue(); this._unsubPublishQueue = null; }
    this.finishPostRemoval();
    this._profileTabMenuMeasure = null;
    this.resetProfileUserMenu();
    if (this.data.isVisitor) this.cancelPublicReads();
    else this.cancelScopedReads();
    this.stopProfileVideo();
    this.stopOwnLikesUpdates();
    this._visible = false;
    const bar = typeof this.getTabBar === 'function' && this.getTabBar();
    if (bar) bar.setData({ composerOpen: false });
    this.stopPostUpdates();
    // switchTab removes the profile instead of returning to its menu source.
    if (this._openingSearch) this._menuSource?.abandonMenuReturn?.();
    else this.prepareMenuSourceReturn();
    this._menuSource = null;
    this.resetProfilePull();
    this.clearProfileScrollSync();
    this.clearNavigationFrame();
    this._navMeasurementVersion = (this._navMeasurementVersion || 0) + 1;
    this.closeComments();
    this.setMenuTabBarOpen(false);
    this.setAuthBlocked(false);
    this._visible = false;
    this._viewVersion = (this._viewVersion || 0) + 1;
    this._unloaded = true;
    this._accountVersion = (this._accountVersion || 0) + 1;
  },
  onHide() {
    this.clearDraftPress();
    this.finishPostRemoval();
    this._profileTabMenuMeasure = null;
    this.resetProfileUserMenu();
    if (this.data.isVisitor) this.cancelPublicReads();
    else this.cancelScopedReads();
    this.stopProfileVideo();
    this.stopOwnLikesUpdates();
    const bar = typeof this.getTabBar === 'function' && this.getTabBar();
    if (bar) bar.setData({ composerOpen: false });
    this.stopPostUpdates();
    this.resetProfilePull();
    this.clearProfileScrollSync();
    this.clearNavigationFrame();
    this._navVisibility = null;
    this._navVisibilityAt = null;
    this._navMeasurementVersion = (this._navMeasurementVersion || 0) + 1;
    if (!this.commentsUsingNativeMedia()) this.closeComments();
    this._visible = false;
    this._refreshing = false;
    this._viewVersion = (this._viewVersion || 0) + 1;
    this.closeMenu();
    this._logoutVersion = (this._logoutVersion || 0) + 1;
    this.setData({ confirmingLogout: false, loading: false, authChecking: false, videosLoading: false, videosMoreLoading: false });
    this.setAuthBlocked(false);
  },
  onShow() {
    this._openingSearch = false;
    this._openingAccountAbout = false;
    this._openingMedalWall = false;
    this._openingInterests = false;
    this._openingAuthor = false;
    this._openingPost = false;
    this._visible = true;
    this.startPostUpdates();
    this._viewVersion = (this._viewVersion || 0) + 1;
    this.stopOwnLikesUpdates();
    this._stopOwnLikes = square.subscribeOwnStats?.(scope => {
      if (!scope || scope === this.contentScope()) this.refreshScopedStats();
    });
    this.syncNavigation();
    this.updateNavigationScroll();
    this.measureProfileNavigation();
    this.syncContentIndicator();
    this.scheduleProfileScrollSync();
    return this.refresh(false);
  },
  onReady() { this.syncNavigation(); this.measureProfileNavigation(); },
  onResize() { this.finishPostRemoval(); this._profileTabMenuMeasure = null; this.closePostPopover(true); this.updateNavigationLayout(); this.measureProfileNavigation(); },
  contentIndicatorState(index = this.data.contentIndex, tabs = this.data.contentTabs) {
    const tab = tabs[index];
    const hasDropdownTrigger = tab.menuKind && !this.data.profileBlocked;
    // 与标签展开后的文字槽和可见箭头等宽，不读取过渡中的中间尺寸。
    const count = tabs.length;
    const compact = count === ownContentTabs.length;
    const arrowWidth = hasDropdownTrigger ? (compact ? PROFILE_TAB_ARROW_SPACE : 42) : 0;
    const extra = PROFILE_TAB_LABEL_GAP + PROFILE_TAB_LABEL_WIDTH + arrowWidth;
    // 额外宽度等于选中的文字和箭头占用的空间，旁边的图标保持相近的间距。
    const offset = compact ? (count - 2 * index - 1) * (PROFILE_TAB_EDGE_INSET + extra / 2) / count :
      hasDropdownTrigger ? -3 : 0;
    return labelIndicator(this, index, this.data.contentIndex, count, PROFILE_TAB_ICON_SIZE + extra, offset);
  },
  syncContentIndicator() {
    if (this._unloaded || this._visible === false) return;
    const patch = this.contentIndicatorState();
    if (this.data.labelIndicatorStyle !== patch.labelIndicatorStyle) this.setData(patch);
  },
  updateNavigationLayout() {
    let info = {}, capsule;
    try { info = wx.getWindowInfo(); capsule = wx.getMenuButtonBoundingClientRect(); } catch (error) { /* 保守适配旧客户端。 */ }
    this._profileViewportHeight = info.windowHeight;
    const layout = navigationLayout(info, capsule);
    this._navGeometry = defaultGeometry(layout, info.windowWidth || info.screenWidth || 375);
    this.setData({ ...layout, navMeasuredHeight: layout.coverHeight });
    this.updateNavigationScroll();
  },
  measureProfileNavigation() {
    const version = this._navMeasurementVersion = (this._navMeasurementVersion || 0) + 1;
    const measure = () => {
      if (this._unloaded || this._visible === false || version !== this._navMeasurementVersion) return;
      const query = typeof this.createSelectorQuery === 'function' ? this.createSelectorQuery() :
        typeof wx.createSelectorQuery === 'function' ? wx.createSelectorQuery().in(this) : null;
      if (!query) return;
      query.select('.profile-cover').boundingClientRect();
      query.select('.profile-heading').boundingClientRect();
      query.select('.profile-scroll').scrollOffset();
      query.select('.profile-white').boundingClientRect();
      query.select('.profile-panels-viewport').boundingClientRect();
      query.select('.profile-scroll-end').boundingClientRect();
      query.exec(result => {
        if (this._unloaded || this._visible === false || version !== this._navMeasurementVersion) return;
        const [cover, heading, viewport, white, panels, end] = result;
        if (!cover || !heading || !cover.height || !heading.height) return;
        const top = viewport ? viewport.scrollTop : this._profileScrollTop || 0;
        if (Number.isFinite(panels?.top)) this._profilePanelTop = panels.top + top;
        if (Number.isFinite(end?.height)) this._profilePanelEndInset = end.height;
        const overlap = (cover.height - this.data.navHeight) * 32 / 260;
        const offset = white ? white.top + top - (cover.height - overlap) : 0;
        if (this.data.navMeasuredHeight !== cover.height) this.setData({ navMeasuredHeight: cover.height });
        this._navGeometry = { coverHeight: cover.height, headingTop: heading.top + top - offset, headingBottom: heading.bottom + top - offset };
        this.updateNavigationScroll();
      });
    };
    if (typeof wx.nextTick === 'function') wx.nextTick(measure);
    else measure();
  },
  onProfileScroll(event) {
    if (this._unloaded || this._visible === false) return;
    this._profileScrollRevision = (this._profileScrollRevision || 0) + 1;
    this._scrollStableReads = 0;
    this._navScrollSerial = event.detail.serial;
    this.setProfileScrollPosition(event.detail.scrollTop);
    this.scheduleProfileScrollSync();
  },
  setProfileScrollPosition(value) {
    const previous = this._profileScrollTop || 0;
    this._profileScrollTop = Math.max(0, Number(value) || 0);
    const gesture = this._pullGesture;
    if (gesture && gesture.active && this._profileScrollTop > 1) this.cancelProfilePull();
    // 回顶前的手指位移用于滚动，不能算入到顶后的下拉距离。
    if (gesture && !gesture.active && (previous > 1 || this._profileScrollTop > 1)) {
      gesture.y = gesture.lastY;
    }
    const elapsed = Date.now() - (this._navFrameAt || 0);
    // 回到顶部立即清掉叠加层，不等尾帧，避免回滚结束后仍留下一帧接缝。
    if (this._profileScrollTop <= 1 || elapsed >= PROFILE_NAV_FRAME_MS || typeof setTimeout !== 'function') {
      this.clearNavigationFrame();
      this.updateNavigationScroll();
    } else this.queueNavigationFrame(PROFILE_NAV_FRAME_MS - elapsed);
  },
  scheduleProfileScrollSync() {
    if (this._unloaded || this._visible === false || typeof setTimeout !== 'function') return;
    if (this._scrollSyncTimer) clearTimeout(this._scrollSyncTimer);
    // 惯性停止后读取容器真实位置，不能假定一定收到最后一次 scrollTop=0。
    this._scrollSyncTimer = setTimeout(() => { this._scrollSyncTimer = null; this.syncProfileScrollPosition(); }, 80);
  },
  clearProfileScrollSync() {
    if (this._scrollSyncTimer && typeof clearTimeout === 'function') clearTimeout(this._scrollSyncTimer);
    this._scrollSyncTimer = null;
    this._scrollRead = null;
    this._scrollStableReads = 0;
  },
  syncProfileScrollPosition() {
    if (this._scrollRead || this._unloaded || this._visible === false) return;
    const query = typeof this.createSelectorQuery === 'function' ? this.createSelectorQuery() :
      typeof wx.createSelectorQuery === 'function' ? wx.createSelectorQuery().in(this) : null;
    if (!query) return;
    const request = this._scrollRead = { revision: this._profileScrollRevision || 0 };
    query.select('.profile-scroll').scrollOffset();
    query.select('.profile-scroll').boundingClientRect();
    query.select('.profile-cover').boundingClientRect();
    query.exec(result => {
      if (this._scrollRead !== request) return;
      this._scrollRead = null;
      if (this._unloaded || this._visible === false || request.revision !== (this._profileScrollRevision || 0)) return;
      const [offset, viewport, cover] = result || [];
      // 封面未参与下拉位移，可用其实际坐标交叉校准原生容器的位置。
      const visualTop = viewport && cover && Number.isFinite(viewport.top) && Number.isFinite(cover.top) ? viewport.top - cover.top : null;
      const top = visualTop === null ? offset && offset.scrollTop : visualTop;
      if (!Number.isFinite(top)) return;
      this._scrollStableReads = Math.abs(Math.max(0, top) - (this._profileScrollTop || 0)) <= .5 ? (this._scrollStableReads || 0) + 1 : 0;
      if (this._navScrollSerial && !this._scrollStableReads) {
        this.setData({ navSample: { id: (this.data.navSample?.id || 0) + 1, serial: this._navScrollSerial, top } });
      }
      this.setProfileScrollPosition(top);
      // 若原生惯性仍在继续但没有派发新事件，继续核对，直到顶部或位置稳定。
      if (top > 1 && this._scrollStableReads < (this._navScrollSerial ? 1 : 2)) this.scheduleProfileScrollSync();
      else this.trimProfilePanelScrollFloor();
    });
  },
  onProfileScrollUpper() { this.syncProfileScrollPosition(); this.scheduleProfileScrollSync(); },
  clearNavigationFrame() {
    if (this._navFrame && typeof clearTimeout === 'function') clearTimeout(this._navFrame);
    this._navFrame = null;
  },
  queueNavigationFrame(delay = PROFILE_NAV_FRAME_MS) {
    if (!this._navFrame && typeof setTimeout === 'function') {
      this._navFrame = setTimeout(() => { this._navFrame = null; this.updateNavigationScroll(); }, delay);
    }
  },
  updateNavigationScroll() {
    if (!this._navGeometry || this._unloaded || this._visible === false) return;
    const now = this._navFrameAt = Date.now();
    const { visibilityTarget, ...background } = navigationState(this._profileScrollTop, this.data.navHeight, this._navGeometry);
    const state = this._navScrollSerial ? {} : background;
    if (this._navScrollSerial && this._navVisibility === visibilityTarget && this._navVisibilityAt == null) return;
    const current = this._navVisibility ?? visibilityTarget;
    const elapsed = Math.min(PROFILE_NAV_FRAME_MS * 2, Math.max(0, now - (this._navVisibilityAt ?? now - PROFILE_NAV_FRAME_MS)));
    // 快速跨过两个区间时，先交接到两者都透明的一帧。
    const limit = current * visibilityTarget < 0 ? 0 : visibilityTarget;
    const distance = limit - current;
    const step = elapsed / PROFILE_NAV_FADE_MS;
    const next = typeof setTimeout !== 'function' ? visibilityTarget :
      Math.abs(distance) <= step ? limit : current + Math.sign(distance) * step;
    this._navVisibility = next;
    const fading = next !== visibilityTarget;
    this._navVisibilityAt = fading ? now : null;
    Object.assign(state, navigationOpacity(next));
    const changed = Object.fromEntries(Object.entries(state).filter(([key, value]) => this.data[key] !== value));
    if (Object.keys(changed).length) this.setData(changed);
    if (fading) this.queueNavigationFrame();
  },
  startProfilePull(event) {
    this._pullGesture = null;
    if (this._unloaded || this._visible === false || this.interactionBlocked() || this.data.commentPostId || this.data.postPopover || this.data.profileRefreshing) return;
    const touch = event.touches && event.touches[0];
    if (touch && event.touches.length === 1) {
      this._pullGesture = { x: touch.clientX, y: touch.clientY, lastY: touch.clientY, active: false };
      this.syncProfileScrollPosition();
    }
  },
  moveProfilePull(event) {
    const gesture = this._pullGesture, touch = event.touches && event.touches[0];
    if (!gesture || !touch) return;
    if (event.touches.length !== 1) { this.cancelProfilePull(); return; }
    gesture.lastY = touch.clientY;
    const dx = touch.clientX - gesture.x, dy = touch.clientY - gesture.y;
    if (!gesture.active) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) || dy < -8) { this._pullGesture = null; return; }
      if (dy < 8) return;
      if ((this._profileScrollTop || 0) > 1) {
        gesture.y = touch.clientY;
        if (!this._scrollSyncTimer) this.scheduleProfileScrollSync();
        return;
      }
      gesture.active = true;
      this.clearProfileReturn();
    }
    this._pullDistance = dy;
    const elapsed = Date.now() - (this._pullFrameAt || 0);
    if (elapsed >= 16 || typeof setTimeout !== 'function') { this.clearPullFrame(); this.paintProfilePull(); }
    else if (!this._pullFrame) this._pullFrame = setTimeout(() => { this._pullFrame = null; this.paintProfilePull(); }, 16 - elapsed);
  },
  clearPullFrame() {
    if (this._pullFrame && typeof clearTimeout === 'function') clearTimeout(this._pullFrame);
    this._pullFrame = null;
  },
  paintProfilePull() {
    if (!this._pullGesture || !this._pullGesture.active || this._unloaded || this._visible === false) return;
    this._pullFrameAt = Date.now();
    const state = pullState(this._pullDistance, this.data.pullMax);
    const changed = Object.fromEntries(Object.entries(state).filter(([key, value]) => this.data[key] !== value));
    if (this.data.profileRefreshPhase !== 'pulling') changed.profileRefreshPhase = 'pulling';
    if (!this.data.pullDragging) changed.pullDragging = true;
    if (!Object.keys(changed).length) return;
    this.setData(changed);
    this.paintProfileCui({ phase: 'pulling', progress: clamp(state.profilePullOffset / this.data.pullThreshold), clipBottom: state.profilePullOffset });
  },
  finishProfilePull() {
    const active = this._pullGesture && this._pullGesture.active;
    this.clearPullFrame();
    this.scheduleProfileScrollSync();
    if (!active) { this._pullGesture = null; return; }
    const state = pullState(this._pullDistance, this.data.pullMax);
    this._pullGesture = null;
    if (state.profilePullOffset >= this.data.pullThreshold && this.data.user && !this.interactionBlocked()) return this.refreshProfilePosts();
    this.returnProfileCui();
  },
  cancelProfilePull() {
    this._pullGesture = null; this.clearPullFrame();
    if (!this.data.profileRefreshing) this.returnProfileCui();
    this.scheduleProfileScrollSync();
  },
  paintProfileCui(state) {
    this._profileCuiVisual = state;
    const component = typeof this.selectComponent === 'function' && this.selectComponent('#profile-cui');
    if (component && typeof component.setState === 'function') component.setState(state);
  },
  onProfileCuiReady() { this.paintProfileCui(this._profileCuiVisual || { phase: 'idle' }); },
  clearProfileReturn() {
    if (this._profileReturnTimer) clearTimeout(this._profileReturnTimer);
    this._profileReturnTimer = null;
  },
  returnProfileCui() {
    if (this.data.profileRefreshPhase !== 'pulling') {
      if (this.data.pullDragging) this.resetProfilePull();
      return;
    }
    this.clearProfileReturn();
    const visual = this._profileCuiVisual || {}, duration = Math.max(160, Math.round((visual.progress || 0) * 440));
    this.paintProfileCui({ phase: 'returning', progress: visual.progress, duration, startedAt: Date.now(),
      reveal: { from: this.data.profilePullOffset, to: 0, duration: PROFILE_PULL_MOTION_MS } });
    this.setData({ profilePullOffset: 0, pullDragging: false, profileRefreshPhase: 'returning' });
    this._profileReturnTimer = setTimeout(() => {
      this._profileReturnTimer = null;
      if (this._unloaded || this._visible === false || this.data.profileRefreshPhase !== 'returning') return;
      this.setData({ profileRefreshPhase: 'idle' }); this.paintProfileCui({ phase: 'idle' });
    }, Math.max(duration, PROFILE_PULL_MOTION_MS));
  },
  resetProfilePull() {
    const request = this._profilePullRequest;
    this._profilePullRequest = null;
    if (request) for (const timer of request.timers) clearTimeout(timer);
    this.clearProfileReturn(); this._pullGesture = null; this.clearPullFrame();
    this.setData({ profilePullOffset: 0, pullDragging: false, profileRefreshing: false, profileRefreshPhase: 'idle' });
    this.paintProfileCui({ phase: 'idle' });
  },
  profileRefreshCurrent(request) {
    return this._profilePullRequest === request && !this._unloaded && this._visible !== false &&
      this.data.user && this.data.user._id === request.account && this.data.selectedContent === request.tab &&
      (typeof userService.getSessionVersion !== 'function' || userService.getSessionVersion() === request.session) &&
      this.data.profileAccountId === request.target && !this.interactionBlocked() && !this.data.commentPostId && !this.data.postPopover;
  },
  scheduleProfileRefresh(request, delay, action) {
    const timer = setTimeout(() => {
      request.timers.delete(timer);
      if (this.profileRefreshCurrent(request)) action();
      else if (this._profilePullRequest === request) this.resetProfilePull();
    }, delay);
    request.timers.add(timer);
  },
  completeProfileRefresh(request) {
    if (!this.profileRefreshCurrent(request) || request.startedAt === null || request.finishing) return;
    request.finishing = true;
    const elapsed = Math.max(0, Date.now() - request.startedAt);
    const finishAt = Math.max(CYCLE, Math.ceil(elapsed / CYCLE) * CYCLE);
    this.scheduleProfileRefresh(request, Math.max(0, finishAt - elapsed), () => {
      this.setData({ profileRefreshPhase: 'refill' });
      this.paintProfileCui({ phase: 'refill', duration: REFILL, startedAt: Date.now() });
      this.scheduleProfileRefresh(request, REFILL, () => {
        this.paintProfileCui({ phase: 'closing', progress: 0, startedAt: Date.now(),
          reveal: { from: this.data.profilePullOffset, to: 0, duration: PROFILE_PULL_MOTION_MS } });
        this.setData({ profilePullOffset: 0, profileRefreshPhase: 'closing' }, () => {
          if (this._profilePullRequest === request) this.scheduleProfileRefresh(request, PROFILE_PULL_MOTION_MS, () => this.resetProfilePull());
        });
      });
    });
  },
  async refreshProfilePosts() {
    if (this.data.profileRefreshing || this.interactionBlocked() || !this.data.user || this._unloaded || this._visible === false) return;
    this.clearProfileReturn();
    const request = this._profilePullRequest = { account: this.data.user._id, session: typeof userService.getSessionVersion === 'function' ? userService.getSessionVersion() : 0,
      target: this.data.profileAccountId, tab: this.data.selectedContent, timers: new Set(), startedAt: null, done: false };
    const { profilePullOffset, pullMax } = this.data;
    this.paintProfileCui({ phase: 'settling', progress: 1, clipBottom: profilePullOffset });
    this.setData({ profilePullOffset: pullMax, pullDragging: false, profileRefreshing: true, profileRefreshPhase: 'settling' }, () => {
      if (this._profilePullRequest !== request) return;
      this.paintProfileCui({ phase: 'settling', progress: 1, startedAt: Date.now(),
        reveal: { from: profilePullOffset, to: pullMax, duration: PROFILE_PULL_MOTION_MS } });
      // 资料卡停在展开位置，等 Cui 字标完全露出后再播放起伏。
      this.scheduleProfileRefresh(request, PROFILE_PULL_MOTION_MS, () => {
        request.startedAt = Date.now();
        this.setData({ profileRefreshPhase: 'loading' });
        this.paintProfileCui({ phase: 'loading', startedAt: request.startedAt });
        if (request.done) this.completeProfileRefresh(request);
      });
    });
    this.refreshScopedStats(true);
    try {
      const { selectedContent, repostTab } = this.data;
      if (selectedContent === 'replies') {
        if (this.data.replyScope !== 'campus' || campusSchool(userService.getCachedUser())) await this.profileReplyList()?.load(true);
      }
      else if (selectedContent === 'album') await this.loadProfileMedia(true);
      else if (selectedContent === 'reposts') await this.loadProfilePosts(repostTab, true);
      else if (selectedContent === 'drafts') this.loadDrafts();
      else await this.loadOwnPosts(true);
    }
    finally {
      request.done = true;
      if (this._profilePullRequest === request) {
        if (this.profileRefreshCurrent(request)) this.completeProfileRefresh(request);
        else this.resetProfilePull();
      }
    }
  },
  syncNavigation() {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) this.getTabBar().setData({
      selected: 3, menuOpen: this.data.menuOpen, authBlocked: this.interactionBlocked(), commentsOpen: Boolean(this.data.commentPostId), composerOpen: Boolean(this.data.composerOpen),
    });
  },
  setMenuTabBarOpen(open) {
    const tabBar = typeof this.getTabBar === 'function' && this.getTabBar();
    if (tabBar) tabBar.setData({ menuOpen: open });
  },
  setAuthBlocked(blocked) {
    const tabBar = typeof this.getTabBar === 'function' && this.getTabBar();
    if (tabBar) tabBar.setData({ authBlocked: Boolean(blocked), composerOpen: Boolean(this.data.composerOpen && this._visible !== false && !this._unloaded) });
  },
  interactionBlocked() { return Boolean(this.data.authChecking || this.data.composerOpen || this.data.unfollowTarget || this.data.quoteOptions); },
  currentView(version) {
    return !this._unloaded && this._visible !== false && version === (this._viewVersion || 0);
  },
  stopOwnLikesUpdates() {
    this._stopOwnLikes?.();
    this._stopOwnLikes = null;
  },
  refreshOwnLikes(force = false) {
    const id = this.data.user?._id;
    if (this.data.isVisitor || !id || this._visible !== true || this._unloaded || userService.getCachedUser()?._id !== id || !square.getOwnStats) return;
    const view = this._viewVersion || 0, session = userService.getSessionVersion?.();
    return square.getOwnStats({ force }).then(stats => {
      if (this.currentView(view) && !this.data.isVisitor && this.contentScope() !== 'campus' && this.data.user?._id === id && userService.getCachedUser()?._id === id &&
          userService.getSessionVersion?.() === session && this.data.likeCount !== stats.receivedLikes) {
        this.setData({ likeCount: stats.receivedLikes });
      }
    }).catch(() => { /* 保留当前会话已有的统计。 */ });
  },
  async refresh(force = true) {
    if (this.data.isVisitor) return this.refreshPublicProfile(force);
    if (this._refreshing || this.data.loading || this.data.coverBusy) return;
    this._refreshing = true;
    const version = this._viewVersion || 0;
    const cached = userService.getCachedUser();
    if (cached) this.applyUser(cached);
    else if (this.data.user) this.applyUser(null);
    this.setData({ loading: !cached, authChecking: !cached, error: '' });
    this.setAuthBlocked(this.interactionBlocked());
    try {
      const user = await userService.restore({ force: force !== false });
      if (this.currentView(version)) this.applyUser(user);
    }
    catch (error) {
      if (this.currentView(version)) {
        if (!cached || !userService.getCachedUser()) this.applyUser(null);
        if (force !== false || !cached || !userService.getCachedUser()) this.setData({ error: error.message || '登录状态读取失败，请重试' });
      }
    }
    finally { if (this.currentView(version)) { this._refreshing = false; this.setData({ loading: false }); } }
  },
  applyUser(user) {
    if (this.data.isVisitor) return this.applyPublicViewer(user);
    const version = userService.getSessionVersion?.();
    const changedSession = this._profileViewerVersion !== undefined && this._profileViewerVersion !== version;
    this._profileViewerVersion = version;
    if (changedSession || (this.data.user && this.data.user._id) !== (user && user._id) || campusSchool(this.data.user) !== campusSchool(user)) {
      this.clearDraftPress();
        this._profileTabMenuMeasure = null;
      this.clearQuoteOptions();
      this.closePostPopover(true);
      this.closeUnfollowPrompt(true);
      this.resetProfilePull();
      this.closeComments();
      this.closeMenu();
      this._accountVersion = (this._accountVersion || 0) + 1;
      this._pendingCover = null;
      this.resetScopedContent();
      this._draftCoverSizes = null;
      this.resetProfileVideos();
      this.setData({ albumImages: [], albumLoading: false, albumMoreLoading: false, albumHasMore: false, albumOffset: 0, albumError: '', mediaTab: 'album', mediaScope: 'square' });
      this.setData({ quotePosts: [], quotesLoading: false, quotesMoreLoading: false, quotesError: '', quotesHasMore: false, quotesOffset: 0, repostTab: 'quotes', repostScope: 'square' });
      this.setData({ repostPosts: [], repostsLoading: false, repostsMoreLoading: false, repostsError: '', repostsHasMore: false, repostsOffset: 0 });
      this.setData({ pinnedPostId: '', ownPosts: [], postCountText: '动态', postsError: '', postsHasMore: false, postsOffset: 0, postsLoading: false, postsMoreLoading: false, composerOpen: false });
      this.setData({ replyScope: 'square', draftScope: 'square', draftColumns: [], draftError: '', composerDraftId: '', composerDraftOwnerId: '', composerMedia: null,
        postScope: 'square' });
    }
    if (user && this._pendingCover && user.coverFileID === this._pendingCover.fileID) this._pendingCover = null;
    const isVerified = Boolean(user && user.role === 'student' && user.certificationStatus === 'approved' && user.schoolId);
    const raw = user && user.createdAt;
    const date = raw ? new Date(raw && typeof raw === 'object' && '$date' in raw ? raw.$date : raw) : null;
    const joinedText = user?.joinedMonth ? `${user.joinedMonth} 加入` :
      date && !Number.isNaN(date.getTime()) ? `${date.getFullYear()}年${date.getMonth() + 1}月 加入` : '';
    const likeCount = user && userService.getCachedUser()?._id === user._id ? square.cachedOwnStats?.()?.receivedLikes ?? '—' : '—';
    const useLoginPage = !user && this._visible !== false;
    const tabs = user ? ownContentTabs : profileContentTabs;
    const tabIndex = !user && this.data.selectedContent === 'drafts' ? 0 : this.data.contentIndex;
    this.setData({
      user, profileUser: user, identity: describeUser(user), isVerified, joinedText, authChecking: false,
      ...(tabs.length !== this.data.contentTabs.length ? { contentTabs: tabs, contentIndex: tabIndex,
        selectedContent: tabs[tabIndex].key, emptyText: tabs[tabIndex].empty, ...this.contentIndicatorState(tabIndex, tabs) } : {}),
      profileInterests: describeInterests(profileInterestIds(user)).slice(0, MAX_INTEREST_COUNT),
      coverFileID: user ? user.coverFileID || '' : '', coverFailed: false, coverRetry: Boolean(this._pendingCover),
      ...(this.data.likeCount !== likeCount ? { likeCount } : {}),
      followingCount: user && square.cachedFollowProfile ? square.cachedFollowProfile(user.accountId)?.followingCount ?? '—' : '—', followerCount: user && square.cachedFollowProfile ? square.cachedFollowProfile(user.accountId)?.followerCount ?? '—' : '—',
      certificationAction: user && user.certificationStatus === 'pending' ? '查看审核' :
        user && user.certificationStatus === 'rejected' ? '重新认证' : '去认证',
    });
    this.setAuthBlocked(false);
    if (useLoginPage) {
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      if (pages[pages.length - 1]?.route !== 'pages/login/index') wx.navigateTo({ url: '/pages/login/index?from=profile' });
    }
    this.measureProfileNavigation();
    this.refreshFollowPresentation();
    if (user) {
      this.refreshScopedStats();
      const cachedPosts = this.cachedProfileContent('posts');
      if (cachedPosts) this.showOwnPosts(cachedPosts);
      const cachedQuotes = this.cachedProfileContent('quotes');
      if (cachedQuotes) this.showOwnQuotes(cachedQuotes);
      const cachedReposts = this.cachedProfileContent('reposts');
      if (cachedReposts) this.showProfilePosts(cachedReposts, 'reposts');
      if (this._visible === true && this.data.selectedContent === 'reposts') this.loadProfilePosts(this.data.repostTab);
      if (this._visible === true && this.data.selectedContent === 'posts') this.loadOwnPosts();
      if (this.data.selectedContent === 'drafts') this.loadDrafts();
      if (this._visible === true && this.data.selectedContent === 'album') this.loadProfileMedia();
    }
  },
  async chooseCover() {
    if (this.data.isVisitor) return;
    if (this.interactionBlocked() || this.data.loading) return;
    if (!this.data.user) { getApp().showGlassToast({ title: '请先登录后设置封面' }); return; }
    const userId = this.data.user._id;
    const version = this._accountVersion;
    const coverOp = (this._coverOpVersion = (this._coverOpVersion || 0) + 1);
    const current = () => !this._unloaded && this._accountVersion === version && this._coverOpVersion === coverOp && this.data.user && this.data.user._id === userId;
    const prevCover = this.data.coverFileID || '';
    this.setData({ error: '' });
    try {
      let fileID = this._pendingCover && this._pendingCover.fileID;
      let localPath = '';
      if (!fileID) {
        const chosen = await wxCall('chooseMedia', { count: 1, mediaType: ['image'], sourceType: ['album'], sizeType: ['compressed'] });
        if (!current()) return;
        let path = chosen.tempFiles[0].tempFilePath;
        let info = await wxCall('getImageInfo', { src: path });
        if (!['jpg', 'jpeg', 'png', 'webp'].includes(info.type.toLowerCase())) throw new Error('请选择 JPG、PNG 或 WebP 封面图片');
        try {
          path = (await wxCall('compressImage', { src: path, quality: 80, compressedWidth: Math.min(info.width, 1600) })).tempFilePath;
          info = await wxCall('getImageInfo', { src: path });
        } catch (error) { /* 无法压缩时检查原图大小。 */ }
        const file = await new Promise((resolve, reject) => wx.getFileSystemManager().getFileInfo({ filePath: path, success: resolve, fail: reject }));
        if (!Number.isFinite(file.size) || file.size <= 0) throw new Error('封面图片读取失败，请重新选择');
        if (file.size > 5 * 1024 * 1024) throw new Error('封面不能超过 5MB，请裁剪或压缩后再试');
        if (!current()) return;
        localPath = path;
        // 立刻展示本地新封面，后台上传并保存。
        this.setData({ coverFileID: localPath, coverFailed: false, coverRetry: false });
        const filename = `cover-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${info.type.toLowerCase()}`;
        fileID = (await wx.cloud.uploadFile({ cloudPath: `avatars/${userId}/${filename}`, filePath: path })).fileID;
        if (!current()) return;
        this._pendingCover = { fileID };
      }
      const user = await userService.updateCover(fileID);
      if (!current()) return;
      if (!user || user.coverFileID !== fileID) throw new Error('封面保存未确认，请重试');
      this._pendingCover = null;
      this.applyUser(user);
    } catch (error) {
      if (current() && !/cancel/.test(error.errMsg || '')) {
        this.setData({
          coverFileID: prevCover,
          coverFailed: false,
          error: error.code === 'INVALID_ACTION' ? '封面服务尚未更新，请先部署 userService 云函数' : error.message || '封面保存失败，已恢复',
          coverRetry: Boolean(this._pendingCover),
        });
        getApp().showGlassToast({ title: error.message || '封面保存失败，已恢复' });
      }
    }
  },
  onCoverError() { this.setData({ coverFailed: true }); },
  openMenu() {
    if (this.data.isVisitor || !this.data.user) return;
    if (this.interactionBlocked() || this._unloaded || this.data.menuOpen) return;
    this.clearDraftPress();
    this.resetProfilePull();
    this.stopProfileVideo();
    this._profileTabMenuMeasure = null;
    this.closePostPopover(true);
    this.setData({ menuOpen: true });
    this.setMenuTabBarOpen(true);
    this.setMenuNavigationColor(true);
  },
  closeMenu() {
    if (!this.data.menuOpen) return;
    this.setData({ menuOpen: false });
    this.setMenuTabBarOpen(false);
    this.setMenuNavigationColor(false);
  },
  setMenuNavigationColor(open) {
    if (typeof wx.setNavigationBarColor === 'function') wx.setNavigationBarColor({
      frontColor: open ? '#000000' : '#ffffff', backgroundColor: '#ffffff', fail() {},
    });
  },
  prepareMenuSourceReturn() {
    if (this.data.isVisitor) return false;
    if (this._menuSourcePrepared) return true;
    if (!this._menuSource || this._menuSource._unloaded) return false;
    this._menuSource.prepareMenuReturn();
    this._menuSourcePrepared = true;
    return true;
  },
  backToHome() {
    if (this._openingSearch) return;
    if (this.data.isVisitor) return this.backFromPublicProfile();
    if (this._returningHome || this._unloaded) return;
    this._returningHome = true;
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
    const sourceIndex = this._menuSource ? pages.indexOf(this._menuSource.shell || this._menuSource) : -1;
    const prepared = this.prepareMenuSourceReturn();
    const fallbackUrl = this._menuSource?.route === 'pages/search/index' ? '/pages/search/index' : '/pages/home/index';
    const fallback = () => {
      if (this._unloaded) return;
      openTab({ url: fallbackUrl, fail: () => {
        this._returningHome = false;
        if (!this._unloaded) getApp().showGlassToast({ title: fallbackUrl === '/pages/search/index' ? '返回搜索页失败，请重试' : '返回首页失败，请重试' });
      } });
    };
    const navigate = () => {
      if (this._unloaded) return;
      const delta = sourceIndex >= 0 ? pages.length - 1 - sourceIndex : 1;
      if (delta > 0 && pages.length > delta) wx.navigateBack({ delta, fail: fallback });
      else fallback();
    };
    // 先恢复被个人主页覆盖的来源页及底栏，再执行原生返回。
    if (prepared && typeof wx.nextTick === 'function') wx.nextTick(navigate);
    else navigate();
  },
  openSearch() {
    if (!this.data.navActionsOpacity || this.interactionBlocked() || this._openingSearch || this._returningHome || this._unloaded || this._visible === false) return;
    const id = this.data.isVisitor ? this.data.profileAccountId : this.data.user && this.data.user.accountId;
    if (this.data.isVisitor && !/^[1-9][0-9]{7}$/.test(id || '')) return;
    const ticket = typeof userService.stageProfileSearch === 'function' ? userService.stageProfileSearch(id, this.contentScope() === 'campus' ? 'campus' : undefined) : null;
    this._openingSearch = true;
    openTab({ url: '/pages/search/index', fail: () => {
      if (typeof userService.cancelSearchEntry === 'function') userService.cancelSearchEntry(ticket);
      this._openingSearch = false;
      if (!this._unloaded && this._visible !== false) getApp().showGlassToast({ title: '搜索页打开失败，请重试' });
    } });
  },
  selectMenuItem(event) {
    if (this.interactionBlocked()) return;
    const item = [...this.data.menuItems, ...this.data.utilityMenuItems].find(entry => entry.key === event.currentTarget.dataset.key);
    if (item && item.key === 'xiaocui') { wx.navigateTo({ url: '/pages/xiaocui-about/index' }); return; }
    if (item && item.key === 'certification') {
      if (!this.data.user) { getApp().showGlassToast({ title: '请先登录后进行认证' }); return; }
      if (this.data.identity.isAdmin) { getApp().showGlassToast({ title: '管理员账号无需学生认证' }); return; }
      this.closeMenu();
      this.openCertification();
      return;
    }
    if (item) getApp().showGlassToast({ title: `${item.label}功能将在后续开放` });
  },
  selectContent(event) {
    if (this.interactionBlocked()) return;
    const tab = this.data.contentTabs.find(item => item.key === event.currentTarget.dataset.key);
    if (!tab || (tab.key === 'drafts' && (this.data.isVisitor || !this.data.user))) return;
    if (this.data.selectedContent === tab.key) {
      if (tab.menuKind) return this.openProfileTabMenu(tab.menuKind);
      return;
    }
    this.clearDraftPress();
    this.resetProfilePull();
    this.stopProfileVideo();
    const contentIndex = this.data.contentTabs.indexOf(tab);
    this._profileTabMenuMeasure = null;
    if (profileTabMenus[this.data.postPopover?.kind]) this.closePostPopover(true);
    this.setData({ selectedContent: tab.key, contentIndex, ...this.contentIndicatorState(contentIndex), emptyText: tab.empty,
      profilePanelScrollFloor: this.profilePanelScrollFloor() },
      () => this.scheduleProfileScrollSync());
    if (this.data.profileBlocked) return;
    this.refreshScopedStats();
    if (tab.key === 'posts') this.loadOwnPosts();
    if (tab.key === 'drafts') return this.loadDrafts();
    if (tab.key === 'reposts') return this.loadProfilePosts(this.data.repostTab);
    if (tab.key === 'album') return this.loadProfileMedia();
  },
  toggleProfileDropdown(event) {
    return this.openProfileTabMenu(event.currentTarget.dataset.kind);
  },
  async openProfileTabMenu(kind) {
    const menu = profileTabMenus[kind];
    if (!menu || typeof this.createSelectorQuery !== 'function') return;
    const view = this._viewVersion || 0, session = userService.getSessionVersion();
    const current = () => this.currentView(view) && userService.getSessionVersion() === session &&
      this.data.selectedContent === menu.tab && !this.interactionBlocked() && !this.data.menuOpen &&
      !this.data.commentPostId && !this.data.profileBlocked && !this.data.profileUnavailable;
    if (!current() || this._postMenuBusy || this._profileUserMenu) return;
    if (this.data.postPopover?.kind === kind) { this.closePostPopover(); return; }
    if (this.data.postPopover || this._profileTabMenuMeasure) return;
    this.clearDraftPress();
    const ticket = this._profileTabMenuMeasure = {};
    this.resetProfilePull();
    this.stopProfileVideo();
    const selector = `.content-tab-${menu.tab}`;
    const [anchor, indicator, icon, label] = await new Promise(resolve => {
      const query = this.createSelectorQuery();
      query.select(selector + ' .tab-dropdown-chevron').boundingClientRect();
      query.select('.content-tab-indicator').boundingClientRect();
      query.select(selector + ' .content-tab-icon').boundingClientRect();
      query.select(selector + ' .content-tab-label').boundingClientRect();
      query.exec(result => resolve(result || []));
    });
    if (this._profileTabMenuMeasure !== ticket) return;
    this._profileTabMenuMeasure = null;
    if (!current() || this.data.postPopover || !anchor?.width || !Number.isFinite(indicator?.bottom)) return;
    const parts = [anchor, icon, label].filter(part => part?.width > 0);
    const center = (Math.min(...parts.map(part => part.left)) + Math.max(...parts.map(part => part.left + part.width))) / 2;
    const choice = await this.openPostPopover(anchor, menu.options, menu.label, {
      kind, centered: true, selectedKey: this.data[menu.field],
      placement: { center, bottom: indicator.bottom, originY: (anchor.top + anchor.bottom) / 2, widthScale: 2 / 3 },
    });
    if (!choice || !current() || choice === this.data[menu.field]) return;
    return this[menu.select](choice);
  },
  selectProfileScope(event) {
    const { tab, scope } = event.currentTarget.dataset;
    const field = profileScopeFields[tab];
    const user = userService.getCachedUser();
    if (!field || tab !== this.data.selectedContent || (scope !== 'square' && scope !== 'campus') ||
      scope === this.data[field] || !user || user._id !== this.data.user?._id ||
      this._unloaded || this._visible === false || this.interactionBlocked() || this.data.menuOpen ||
      this.data.commentPostId || this.data.postPopover || this.data.profileBlocked || this.data.profileUnavailable ||
      (tab === 'drafts' && this.data.isVisitor)) return;
    this.clearDraftPress();
    this.resetProfilePull();
    this.stopProfileVideo();
    const previous = this.data[field];
    const patch = { [field]: scope };
    for (const kind of profileScopeKinds[tab]) {
      const defaults = this.profileScopeFieldsFor(kind);
      for (const [key, initial] of Object.entries(defaults)) {
        patch[`profileScopeViews.${previous}.${key}`] = this.data[key];
        patch[key] = this.data.profileScopeViews[scope][key] ?? initial;
      }
    }
    patch.profilePanelScrollFloor = this.profilePanelScrollFloor();
    this.setData(patch, () => this.scheduleProfileScrollSync());
    if (tab !== 'drafts') this.refreshScopedStats(false, true);
    if (scope === 'campus' && (!campusSchool(user) || this.data.profileCampusDenied)) return;
    if (tab === 'posts') return this.loadOwnPosts(false, false, true);
    if (tab === 'reposts') return this.loadProfilePosts(this.data.repostTab, false, false, true);
    if (tab === 'album') return this.loadProfileMedia(false, false, true);
    if (tab === 'drafts') return this.loadScopedDrafts(true);
  },
  profilePanelScrollFloor() {
    const top = this._profileScrollTop || 0;
    const height = this._profileViewportHeight || 0;
    if (top <= 1 || !height) return 0;
    // 保留当前视口所需的内容区高度，防止原生 scroll-view 在换到短列表时夹紧位置。
    return Math.max(0, Math.ceil(top + height - (this._profilePanelTop || 0) - (this._profilePanelEndInset || 0)));
  },
  trimProfilePanelScrollFloor() {
    const retained = this.data.profilePanelScrollFloor;
    if (!retained) return;
    const current = this.profilePanelScrollFloor();
    if (current < retained) this.setData({ profilePanelScrollFloor: current });
  },
  profileReplyList() {
    return this.selectComponent?.(this.data.replyScope === 'campus' ? '#profile-replies-campus' : '#profile-replies');
  },
  onProfileReplyScopeDenied(event) { this.clearDeniedCampusContent('replies', 'campus', event.detail); },
  selectRepostTab(repostTab) {
    this.setData({ repostTab, profilePanelScrollFloor: this.profilePanelScrollFloor() });
    return this.loadProfilePosts(repostTab);
  },
  selectMediaTab(mediaTab) {
    if (this.interactionBlocked() || this._unloaded || this._visible === false || !['album', 'videos'].includes(mediaTab)) return;
    this.resetProfilePull();
    const contentIndex = this.data.contentTabs.findIndex(tab => tab.key === 'album');
    this.setData({ mediaTab, selectedContent: 'album', contentIndex,
      ...this.contentIndicatorState(contentIndex), emptyText: this.data.contentTabs[contentIndex].empty,
      profilePanelScrollFloor: this.profilePanelScrollFloor() });
    return this.loadProfileMedia();
  },
  openComments(event) {
    this.resetProfilePull();
    this.setData({ historyCommentPostId: '', historyReplyId: '', historyReplyInput: false });
    return postActions.openComments.call(this, event);
  },
  openHistoryPost(event) {
    if (this.data.replyScope === 'campus' && !campusSchool(userService.getCachedUser()) || this._openingPost || this._unloaded || this._visible === false || this.interactionBlocked()) return;
    const { id, replyId } = event.detail;
    if (!/^p_[a-f0-9]{40}$/.test(id || '') || !/^[rc]_[a-f0-9]{40}$/.test(replyId || '')) return;
    this._openingPost = true;
    wx.navigateTo({ url: `/pages/square-detail/index?id=${id}&replyId=${replyId}${this.data.replyScope === 'campus' ? '&scope=campus' : ''}`, fail: () => {
      this._openingPost = false;
      if (!this._unloaded && this._visible !== false) getApp().showGlassToast({ title: '动态打开失败，请重试' });
    } });
  },
  replyToHistory(event) {
    if (this.data.replyScope === 'campus' && !campusSchool(userService.getCachedUser()) || this.interactionBlocked() || !this.data.user || this._visible === false) return;
    const { id, replyId } = event.detail;
    if (!/^p_[a-f0-9]{40}$/.test(id || '') || !/^[rc]_[a-f0-9]{40}$/.test(replyId || '')) return;
    this.resetProfilePull();
    this.setData({ historyCommentPostId: id, historyReplyId: replyId, historyReplyInput: true, commentPostId: id });
    this.syncNavigation();
  },
  closeHistoryComments() {
    this.closeComments();
    this.setData({ historyCommentPostId: '', historyReplyId: '', historyReplyInput: false });
  },
  loadDrafts() { return this.loadScopedDrafts(); },
  loadScopedDrafts(reuse = false) {
    const user = userService.getCachedUser();
    if (this.data.isVisitor || !user || user._id !== this.data.user?._id) return;
    const scope = this.data.draftScope, schoolId = scope === 'campus' ? campusSchool(user) : '';
    const ready = this._profileScopeReady ||= new Set();
    if (scope === 'campus' && (!schoolId || this.data.profileCampusDenied)) { this.setData({ draftColumns: [], draftError: '' }); return; }
    if (reuse && ready.has(`drafts:${scope}`)) return;
    try {
      const author = { nickname: user.nickname, avatarFileID: user.avatarFileID, accountId: user.accountId,
        officialVerified: user.officialVerified === true };
      const rows = drafts.list(user._id, schoolId).map(draft => ({
        _id: draft.id, author, content: draft.content,
        title: !draft.content.trim() && draft.quotePostId ? '引用动态' : '',
        media: draft.images.slice(0, 1).map(image => ({ ...image, type: image.type === 'mp4' ? 'video' : 'image', poster: image.poster?.fileID })),
      }));
      const draftColumns = rows.length ? columnsFor(rows, this.data.draftColumns, fileID => this._draftCoverSizes?.get(fileID)) : [];
      patchDisplay(this, { draftColumns, draftError: '' });
    } catch (_) {
      this.setData({ draftError: '草稿读取失败，请重试' });
    }
    ready.add(`drafts:${scope}`);
  },
  sizeCover(event) {
    const { id, src } = event.currentTarget.dataset;
    const { width, height } = event.detail;
    if (this.data.isVisitor || userService.getCachedUser()?._id !== this.data.user?._id || !src || !width || !height) return;
    const column = this.data.draftColumns.findIndex(group => group.cards.some(card => card._id === id && card.cover === src));
    if (column < 0) return;
    const index = this.data.draftColumns[column].cards.findIndex(card => card._id === id);
    const card = this.data.draftColumns[column].cards[index];
    const size = { width, height };
    this._draftCoverSizes = this._draftCoverSizes || new Map();
    this._draftCoverSizes.set(src, size);
    const next = coverHeight(size, card.video, src);
    if (next !== card.height) this.setData({ [`draftColumns[${column}].cards[${index}].height`]: next });
  },
  currentDraftOwner() {
    if (this._unloaded || this._visible === false || this.interactionBlocked() || this.data.menuOpen || this.data.postPopover ||
      this.data.commentPostId || this.data.isVisitor || this.data.selectedContent !== 'drafts') return '';
    const user = userService.getCachedUser();
    if (this.data.draftScope === 'campus' && (!campusSchool(user) || this.data.profileCampusDenied)) return '';
    return user && user._id === this.data.user?._id ? user._id : '';
  },
  startDraftPress(event) {
    if (event.touches?.length === 1 && !this._draftOpen && this.currentDraftOwner()) {
      this._draftTouch = { id: event.currentTarget.dataset.id, at: Date.now() };
    }
  },
  cancelDraftTouch() { this._draftTouch = null; },
  clearDraftPress() {
    this.cancelDraftTouch();
    if (this._draftOpen?.timer) clearTimeout(this._draftOpen.timer);
    this._draftOpen = null;
    if (this.data.draftPressId && !this._unloaded) this.setData({ draftPressId: '' });
  },
  continueDraft(event) {
    const owner = this.currentDraftOwner();
    const id = event.currentTarget.dataset.id;
    if (!owner || !id || this._draftOpen) return;
    const session = userService.getSessionVersion();
    const touch = this._draftTouch;
    this.cancelDraftTouch();
    const open = this._draftOpen = {};
    this.setData({ draftPressId: id }, () => {
      if (this._draftOpen !== open) return;
      open.timer = setTimeout(() => {
        if (this._draftOpen !== open) return;
        this.clearDraftPress();
        if (this.currentDraftOwner() === owner && userService.getSessionVersion() === session) this.openDraft(owner, id);
      }, pressPeakDelay(touch, id, Date.now()));
    });
  },
  openDraft(owner, id) {
    if (!owner || this.currentDraftOwner() !== owner) return;
    if (publishQueue.isDraftPublishing(owner, id)) {
      getApp().showGlassToast({ title: '这条草稿正在发布' });
      return;
    }
    try {
      const schoolId = this.data.draftScope === 'campus' ? campusSchool(userService.getCachedUser()) : '';
      if (drafts.get(owner, id, schoolId)) return this.publishPost({ draftId: id, campusDraft: Boolean(schoolId) });
    } catch (_) { /* 由草稿列表展示读取失败。 */ }
    this.loadDrafts();
  },
  showOwnPosts(result) { this.showProfilePosts(result, 'posts'); },
  showOwnQuotes(result) { this.showProfilePosts(result, 'quotes'); },
  postRemovalTarget(id) {
    if (this.data.isVisitor || this.data.profileUnavailable || this.data.profileBlocked) return;
    if (this.data.selectedContent === 'posts' &&
        this.data.ownPosts.some(post => post._id === id)) return 'profile-posts';
    const type = this.data.repostTab;
    if (this.data.selectedContent === 'reposts' && (this.data.repostScope !== 'campus' || campusSchool(this.data.user)) &&
        this.data[PROFILE_POST_ROWS[type]].some(post => post._id === id)) return 'profile-' + type;
  },
  restorePostRemovalFeed(motion) {
    const postType = motion.target.slice('profile-'.length);
    const cached = this.cachedProfileContent(postType);
    if (cached) this.showProfilePosts(cached, postType);
  },
  showProfilePosts(result, postType, scope = this.contentScope(postType)) {
    if ((result.scope === 'campus') !== (scope === 'campus')) return;
    if (scope === this.contentScope(postType) && this._postRemoval?.target === 'profile-' + postType) {
      this._postRemoval.feedUpdated = true;
      return;
    }
    const field = PROFILE_POST_ROWS[postType], current = this.scopeContentData(postType, scope)[field] || [];
    const views = this._profilePostViews ||= {}, key = scope + ':' + postType, prior = views[key];
    const minute = Math.floor(Date.now() / 60000);
    const rows = result.items.filter(post => (post.repostPostId ? 'reposts' : post.quotePostId ? 'quotes' : 'posts') === postType);
    const items = rows.map((post, i) => prior?.minute === minute && prior.rows[i] === post && current[i]?._id === post._id
      ? current[i] : postPreview(post));
    views[key] = { minute, rows };
    this.patchScopeContent(postType, scope, { [field]: items,
      ...(postType === 'posts' ? { pinnedPostId: result.pinnedPostId || '' } : {}), [postType + 'HasMore']: result.hasMore, [postType + 'Offset']: result.nextOffset });
    if (scope === this.contentScope(postType)) this.updatePostCount(result);
  },
  updatePostCount(result = this.cachedProfileContent('posts') || this.cachedProfileContent('quotes') || square.cachedOwnFeed()) {
    if (result && (result.scope === 'campus') !== (this.contentScope() === 'campus')) return;
    if (this.data.isVisitor) { const total = result && result.allTotal; if (Number.isSafeInteger(total)) patchDisplay(this, { postCountText: `${total} 条动态` }); return; }
    if (!result) return;
    const count = Number.isSafeInteger(result.allTotal) ? result.allTotal : result.postType && result.postType !== 'all' ? null : result.total;
    const total = Number.isSafeInteger(count) && count >= 0 ? count :
      !result.postType && !result.hasMore && result.nextOffset === result.items.length ? result.items.length : null;
    if (total !== null) patchDisplay(this, { postCountText: `${total} 条动态` });
  },
  loadOwnPosts(force = false, append = false, reuse = false) { return this.loadProfilePosts('posts', force, append, reuse); },
  loadOwnQuotes(force = false, append = false) {
    if (this.data.repostTab === 'quotes') return this.loadProfilePosts('quotes', force, append);
  },
  loadScopedFeed(kind, force, append, reuse = false) {
    const { user, isVisitor, profileAccountId, profileUnavailable, profileBlocked } = this.data;
    const scope = this.contentScope(kind);
    if (!user || this._unloaded || this._visible === false || this.interactionBlocked() || profileUnavailable || profileBlocked ||
      scope === 'campus' && (!campusSchool(user) || this.data.profileCampusDenied && !force)) return;
    const account = isVisitor ? profileAccountId : '';
    const key = `${kind}:${scope}`, requests = this._profileScopeReads ||= new Map();
    if (requests.has(key)) return requests.get(key).promise;
    const ready = this._profileScopeReady ||= new Set();
    const show = result => {
      if (kind === 'album') this.showAlbum(result, scope);
      else if (kind === 'videos') this.showProfileVideos(result, scope);
      else this.showProfilePosts(result, kind, scope);
    };
    const cached = scope === 'campus' && this.data.profileCampusDenied ? null :
      kind === 'videos' ? square.cachedProfileVideos(account, scope) : this.cachedProfileContent(kind, scope);
    if (cached) show(cached);
    if (reuse && (ready.has(key) || cached)) return;
    const request = { kind, scope, view: this._viewVersion || 0, session: userService.getSessionVersion?.() };
    requests.set(key, request);
    const current = () => this._profileScopeReads === requests && requests.get(key) === request && this.currentView(request.view) &&
      userService.getSessionVersion?.() === request.session && this.data.user?._id === user._id &&
      this.data.isVisitor === isVisitor && this.data.profileAccountId === profileAccountId &&
      (scope !== 'campus' || campusSchool(this.data.user) === campusSchool(user));
    this.patchScopeContent(kind, scope, { [kind + 'Loading']: !this.data[profileScopedRows[kind]].length, [kind + 'MoreLoading']: append, [kind + 'Error']: '' });
    request.promise = (async () => {
      try {
        const options = { force, ...(scope === 'campus' ? { scope } : {}) };
        let result;
        if (kind === 'videos') result = await square.listProfileVideos(account, { ...options, cursor: append ? this.data.videosCursor : '' });
        else {
          const offset = append ? this.data[kind + 'Offset'] : 0;
          if (isVisitor || scope === 'campus') result = await square.listPublicContent(account, kind, { ...options, offset });
          else if (kind === 'album') result = await square.album({ force, offset });
          else result = await square.list({ mine: true, postType: kind, force, offset });
        }
        if (current() && result) {
          if (scope === 'campus' && this.data.profileCampusDenied) this.setData({ profileCampusDenied: false });
          if (result !== cached || append || force) show(result);
          ready.add(key);
        }
      } catch (error) {
        if (!current() || error.code === 'SESSION_CHANGED') return;
        const pinned = error.code === 'PIN_CHANGED' && kind === 'posts' && this.cachedProfileContent(kind, scope);
        if (pinned) show(pinned);
        else if (isVisitor && error.code === 'USER_BLOCKED') this.markProfileBlocked();
        else if (isVisitor && error.code === 'PROFILE_NOT_FOUND') this.markPublicUnavailable(error.message);
        else {
          this.clearDeniedCampusContent(kind, scope, error);
          const label = kind === 'album' ? '相册' : kind === 'videos' ? '视频' : isVisitor ? '内容' : '动态';
          this.patchScopeContent(kind, scope, { [kind + 'Error']: error.message || `${label}读取失败，请重试` });
        }
        ready.add(key);
      } finally {
        if (current()) this.patchScopeContent(kind, scope, { [kind + 'Loading']: false, [kind + 'MoreLoading']: false });
        if (requests.get(key) === request) requests.delete(key);
      }
    })();
    return request.promise;
  },
  loadProfilePosts(postType, force = false, append = false, reuse = false) { return this.loadScopedFeed(postType, force, append, reuse); },
  retryOwnPosts() { return this.loadOwnPosts(true); },
  retryOwnQuotes() { return this.loadOwnQuotes(true); },
  retryOwnReposts() { return this.loadProfilePosts('reposts', true); },
  showAlbum(result, scope = this.contentScope('album')) {
    if ((result.scope === 'campus') !== (scope === 'campus')) return;
    this.patchScopeContent('album', scope, { albumImages: result.items, albumHasMore: result.hasMore, albumOffset: result.nextOffset });
  },
  loadAlbum(force = false, append = false, reuse = false) { return this.loadScopedFeed('album', force, append, reuse); },
  retryAlbum() { return this.loadAlbum(true); },
  loadProfileMedia(force = false, append = false, reuse = false) {
    return this.data.mediaTab === 'videos' ? this.loadProfileVideos(force, append, reuse) : this.loadAlbum(force, append, reuse);
  },
  resetProfileVideos() {
    this.stopProfileVideo();
    this.setData({ videos: [], videosLoading: false, videosMoreLoading: false, videosHasMore: false, videosCursor: '', videosError: '' });
  },
  showProfileVideos(result, scope = this.contentScope('videos')) {
    const { items, hasMore, nextCursor } = result;
    if (scope === this.data.mediaScope && this.data.videoPlayback && !items.some(item => item._id === this.data.videoPlayback.id)) this.stopProfileVideo();
    this.patchScopeContent('videos', scope, { videos: items.map(item => postView(item)), videosHasMore: hasMore, videosCursor: nextCursor });
  },
  loadProfileVideos(force = false, append = false, reuse = false) { return this.loadScopedFeed('videos', force, append, reuse); },
  retryProfileVideos() { return this.loadProfileVideos(true); },
  async playProfileVideo(event) {
    if (this._unloaded || this._visible === false || this.interactionBlocked() || this.data.menuOpen || this.data.postPopover ||
        this.data.selectedContent !== 'album' || this.data.mediaScope === 'campus' && !campusSchool(userService.getCachedUser()) || this.data.mediaTab !== 'videos') return;
    const row = this.data.videos.find(item => item._id === event.currentTarget.dataset.id);
    if (!row || this.data.videoPlayback?.id === row._id) return;
    const token = (this._videoToken || 0) + 1, session = userService.getSessionVersion(), view = this._viewVersion || 0;
    const current = () => this.data.videoPlayback?.token === token && this.currentView(view) && session === userService.getSessionVersion();
    this._videoToken = token;
    this.setData({ videoPlayback: { id: row._id, token, src: '', ready: false } });
    try {
      const src = await postImages.resolveVideoPlayback(row.fileID);
      if (current()) {
        this.setData({ 'videoPlayback.src': src });
      }
    } catch (error) {
      if (current()) {
        this.stopProfileVideo();
        getApp().showGlassToast({ title: '视频暂时无法播放，请重试' });
      }
    }
  },
  profileVideoStarted(event) {
    if (this.data.videoPlayback?.token === Number(event.currentTarget.dataset.token) && !this.data.videoPlayback.ready) {
      this.setData({ 'videoPlayback.ready': true });
    }
  },
  profileVideoMetadata(event) {
    const token = Number(event.currentTarget.dataset.token), player = this.data.videoPlayback;
    if (this._unloaded || this._visible === false || player?.token !== token || typeof this.createSelectorQuery !== 'function') return;
    const size = event.detail;
    const query = this.createSelectorQuery();
    query.select(`#profile-video-cover-${player.id}`).boundingClientRect(rect => {
      if (!rect || this._unloaded || this._visible === false || this.data.videoPlayback?.token !== token) return;
      const style = videoSurfaceStyle(rect.width, rect.height, size, 2);
      if (style && style !== this.data.videoPlayback.surfaceStyle) this.setData({ 'videoPlayback.surfaceStyle': style });
    });
    query.exec();
  },
  profileVideoEnded(event) {
    if (this.data.videoPlayback?.token === Number(event.currentTarget.dataset.token)) this.stopProfileVideo();
  },
  profileVideoError(event) {
    if (this.data.videoPlayback?.token !== Number(event.currentTarget.dataset.token)) return;
    this.stopProfileVideo();
    getApp().showGlassToast({ title: '视频暂时无法播放，请重试' });
  },
  stopProfileVideo() { if (this.data.videoPlayback) this.setData({ videoPlayback: null }); },
  openVideoPost(event) {
    if (this.data.postPopover || this.data.mediaScope === 'campus' && !campusSchool(userService.getCachedUser()) || this.data.mediaTab !== 'videos' || this.data.selectedContent !== 'album') return;
    this.stopProfileVideo();
    this.openPost({ detail: { id: event.currentTarget.dataset.post } });
  },
  async previewAlbum(event) {
    if (this.data.mediaScope === 'campus' && !campusSchool(userService.getCachedUser())) return;
    const files = this.data.albumImages.map(image => image.fileID), current = files[Number(event.currentTarget.dataset.index)];
    if (!current || this._albumPreviewing || this.interactionBlocked()) return;
    this._albumPreviewing = true;
    try { await postImages.previewImages(files, current); }
    catch (error) { if (!this._unloaded && error.code !== 'SESSION_CHANGED') getApp().showGlassToast({ title: error.message || '图片预览失败' }); }
    finally { this._albumPreviewing = false; }
  },
  loadMoreOwnPosts() {
    if (this.data.profileRefreshing || this.data.pullDragging || this.interactionBlocked() || this.data.commentPostId || this.data.postPopover) return;
    if (this.data.selectedContent === 'replies') {
      if (this.data.replyScope !== 'campus' || campusSchool(userService.getCachedUser())) return this.profileReplyList()?.loadMore();
      return;
    }
    if (this.data.selectedContent === 'reposts') {
      if (this.data[this.data.repostTab + 'HasMore']) return this.loadProfilePosts(this.data.repostTab, false, true);
      return;
    }
    if (this.data.selectedContent === 'album') {
      if (this.data.mediaTab === 'videos' ? this.data.videosHasMore : this.data.albumHasMore) return this.loadProfileMedia(false, true);
      return;
    }
    if (this.data.selectedContent === 'posts' && this.data.postsHasMore) return this.loadOwnPosts(false, true);
  },
  shareProfile() { if (!this.interactionBlocked()) getApp().showGlassToast({ title: '个人主页分享将在后续开放' }); },
  resetProfileUserMenu() { this._profileUserMenu = null; },
  async openProfileUserMenu() {
    const { profileUser, user, profileUnavailable } = this.data;
    const accountId = profileUser?.accountId;
    const viewVersion = this._viewVersion;
    const sessionVersion = userService.getSessionVersion();
    const current = () => !this._unloaded && this._visible !== false && this._viewVersion === viewVersion &&
      this.data.isVisitor && !this.data.profileUnavailable && !this.interactionBlocked() &&
      !this.data.commentPostId && !this.data.menuOpen && !this._openingSearch && !this._returningHome &&
      this.data.profileUser?.accountId === accountId && this.data.user?._id === user?._id &&
      userService.getCachedUser()?._id === user?._id && userService.getSessionVersion() === sessionVersion;
    if (!this.data.navActionsOpacity || this._profileUserMenu || this._profileTabMenuMeasure || this._postMenuBusy || this.data.postPopover ||
        !user || !accountId || accountId === user.accountId || profileUnavailable || !current()) return;
    const ticket = this._profileUserMenu = {};
    const active = () => this._profileUserMenu === ticket && current();
    this.resetProfilePull();
    try {
      const anchor = await new Promise(resolve => wx.createSelectorQuery().in(this).select('#profile-user-more').boundingClientRect(resolve).exec());
      if (!active() || !anchor) return;
      const blocked = this.data.profileBlocked;
      const label = blocked ? '取消拉黑' : '拉黑用户';
      const options = [
        { key: 'report', label: '举报用户', icon: 'alert-circle' },
        { key: 'block', label, icon: 'user-block', danger: !blocked },
      ];
      const choice = await this.openPostPopover(anchor, options, '更多用户操作', { origin: 'circle' });
      if (!active() || !choice) return;
      if (choice === 'block') {
        const confirm = await showGlassModal(this, {
          title: label,
          content: blocked ? '取消拉黑后可以查看对方内容。' : '拉黑会取消关注，并隐藏对方的主页内容和广场动态。',
          confirmText: blocked ? '取消拉黑' : '拉黑', confirmColor: blocked ? '#4775fa' : '#d84a4a',
        });
        if (!confirm.confirm || !active() || blocked !== this.data.profileBlocked) return;
        this.cancelPublicReads();
        this.applyProfileBlock(!blocked);
        try {
          const result = await square.setBlock(accountId, !blocked);
          if (result?.blocked !== !blocked) throw new Error('拉黑状态确认失败，请刷新后重试');
        } catch (error) {
          if (!active()) return;
          this.applyProfileBlock(blocked);
          getApp().showGlassToast({ title: error?.message || '操作失败，已恢复' });
          return;
        }
        if (!active()) return;
        getApp().showGlassToast({ title: blocked ? '已取消拉黑' : '已拉黑' });
        if (blocked) this.refreshPublicProfile(true);
        return;
      }
      if (choice !== 'report') return;
      const selectedReason = await this.openPostPopover(anchor, userReportReasons, '举报原因', { origin: 'circle' });
      const reason = userReportReasons.find(item => item.key === selectedReason);
      if (!reason || !active()) return;
      const confirm = await showGlassModal(this, {
        title: '举报用户', content: `举报原因：${reason.label}。提交后将交由管理员处理。`,
        confirmText: '提交举报', confirmColor: '#4775fa',
      });
      if (!confirm.confirm || !active()) return;
      const result = await square.reportUser(accountId, reason.key);
      if (active()) getApp().showGlassToast({ title: result?.alreadyReported ? '你已举报过该用户' : '举报已提交' });
    } catch (error) {
      if (active() && !/cancel/i.test(error?.errMsg || '')) getApp().showGlassToast({ title: error?.message || '操作失败，请重试' });
    } finally {
      if (this._profileUserMenu === ticket) this._profileUserMenu = null;
    }
  },
  publishPost(event) {
    if (this.interactionBlocked() || !this.data.user || this.data.commentPostId) return;
    this.resetProfilePull();
    this.stopProfileVideo();
    this._profileTabMenuMeasure = null;
    this.closePostPopover(true);
    this.setData({ composerOpen: true, composerQuote: event && event.quotePost || null, composerQuoteOwnerId: this.data.user._id,
      composerMedia: event?.mediaImport || null, composerEdit: event && event.editPost || null, composerEditOwnerId: event && event.editPost ? this.data.user._id : '',
      composerCampusDraft: event?.campusDraft === true || !event?.draftId && !event?.quotePost && !event?.editPost && !event?.mediaImport && this.contentScope() === 'campus', composerDraftId: event?.draftId || '', composerDraftOwnerId: event?.draftId ? this.data.user._id : '' });
    this.syncNavigation();
  },
  closeComposer(event) {
    this.setData({ composerOpen: false, composerQuote: null, composerQuoteOwnerId: '', composerMedia: null, composerEdit: null, composerEditOwnerId: '', composerDraftId: '', composerDraftOwnerId: '' });
    const user = userService.getCachedUser();
    if ((user && user._id) !== (this.data.user && this.data.user._id)) this.applyUser(user);
    if (this.data.selectedContent === 'drafts') this.loadDrafts();
    if (event.detail.published) {
      const cached = this.cachedProfileContent('posts');
      if (cached) this.showOwnPosts(cached);
      const quotes = this.cachedProfileContent('quotes');
      if (quotes) this.showOwnQuotes(quotes);
      if (this.data.selectedContent === 'reposts') this.loadProfilePosts(this.data.repostTab);
      else this.loadOwnPosts(false);
      const album = this.cachedProfileContent('album');
      if (album) this.showAlbum(album);
      if (this.data.selectedContent === 'album') this.loadProfileMedia();
    }
    this.syncNavigation();
  },
  editProfile() { if (this.data.isVisitor) return; if (!this.interactionBlocked() && this.data.user) wx.navigateTo({ url: '/pages/edit-profile/index' }); },
  editInterests() {
    const user = userService.getCachedUser();
    if (this.data.isVisitor || this._openingInterests || this._unloaded || this._visible === false ||
        this.interactionBlocked() || !user || this.data.user?._id !== user._id) return;
    this._openingInterests = true;
    wx.navigateTo({
      url: '/pages/onboarding/index?mode=profile-interests',
      fail: () => {
        this._openingInterests = false;
        if (!this._unloaded) getApp().showGlassToast({ title: '兴趣编辑页打开失败，请重试' });
      },
    });
  },
  openMedalWall() {
    const viewer = userService.getCachedUser();
    if (!viewer || this.data.user?._id !== viewer._id || this._unloaded || this._visible === false || this.interactionBlocked() || this.data.profileUnavailable || this._openingMedalWall) return;
    const accountId = this.data.isVisitor ? this.data.profileAccountId : '';
    if (this.data.isVisitor && !/^[1-9][0-9]{7}$/.test(accountId || '')) return;
    this._openingMedalWall = true;
    wx.navigateTo({
      url: '/packages/medal-wall/pages/index/index' + (accountId ? '?visitor=1&accountId=' + accountId : ''),
      fail: () => {
        this._openingMedalWall = false;
        if (!this._unloaded && this._visible !== false) getApp().showGlassToast({ title: '勋章墙打开失败，请重试' });
      },
    });
  },
  openAccountAbout() {
    if (this._unloaded || this._visible === false || this.interactionBlocked() || !this.data.user || this.data.profileUnavailable || this._openingAccountAbout) return;
    const accountId = this.data.isVisitor ? this.data.profileAccountId : '';
    if (this.data.isVisitor && !/^[1-9][0-9]{7}$/.test(accountId || '')) return;
    this._openingAccountAbout = true;
    wx.navigateTo({ url: '/pages/account-about/index' + (accountId ? '?accountId=' + accountId : ''), fail: () => {
      this._openingAccountAbout = false;
      if (!this._unloaded && this._visible !== false) getApp().showGlassToast({ title: '账号信息页打开失败，请重试' });
    } });
  },
  openCertification() {
    if (this.data.isVisitor) return;
    if (!this.interactionBlocked() && this.data.user && !this.data.identity.isAdmin) wx.navigateTo({ url: '/pages/certification/index' });
  },
  openAdmin() {
    if (this.data.isVisitor) return;
    if (!this.interactionBlocked() && this.data.identity.isAdmin) wx.navigateTo({ url: '/pages/admin/index' });
  },
  logout() {
    if (this.data.isVisitor) return;
    if (this.interactionBlocked() || !this.data.user || this._unloaded || this.data.loading || this.data.coverBusy || this.data.confirmingLogout) return;
    const userId = this.data.user._id;
    const accountVersion = this._accountVersion;
    const version = this._logoutVersion = (this._logoutVersion || 0) + 1;
    this.setData({ confirmingLogout: true });
    showGlassModal(this, {
      title: '退出登录', content: '退出后会保留你的账号和已保存的资料。',
      confirmText: '退出登录', confirmTone: 'danger',
    }).then(result => {
      if (!result.confirm || this._unloaded || version !== this._logoutVersion ||
          accountVersion !== this._accountVersion || !this.data.user || this.data.user._id !== userId) return;
      userService.logout();
      this.closeMenu();
      this.applyUser(null);
      this.setData({ error: '', selectedContent: 'posts', contentIndex: 0, ...this.contentIndicatorState(0), emptyText: '还没有发布动态' });
    }).catch(() => {
      if (!this._unloaded && version === this._logoutVersion) getApp().showGlassToast({ title: '暂时无法确认，请重试' });
    }).finally(() => {
      if (!this._unloaded && version === this._logoutVersion) this.setData({ confirmingLogout: false });
    });
  },
});
