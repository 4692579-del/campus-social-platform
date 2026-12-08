function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const { patchDisplay } = require('../../utils/display-patch');
const { openTab } = require('../../shell/navigation');
const userService = require('../../services/user');
const { describeUser } = require('../../utils/user-role');
const { menuItems, utilityMenuItems } = require('../../utils/account-menu');
const square = require('../../services/square');
const { postPreview, postView } = require('../../utils/post-view');
const postActions = require('../../utils/post-actions');
const postRemovalMotion = require('../../utils/post-removal-motion');
const { labelIndicator } = require('../../utils/label-indicator');
const { showGlassModal } = require('../../utils/glass-dialog');
const publishQueue = require('../../services/publish-queue');
const drafts = require('../../services/post-drafts');
const { columnsFor, coverHeight, pressMotionStyle, pressPeakDelay } = require('../../utils/history-card');
const { videoSurfaceStyle } = require('../../utils/post-image-layout');
const postImages = require('../../services/post-images');
const publicProfile = require('../../utils/public-profile');
const { navigationLayout, defaultGeometry, navigationState, navigationOpacity, pullState } = require('../../utils/profile-navigation');
const { CYCLE, REFILL, clamp } = require('../../utils/cui-refresh-drawing');
const PROFILE_PULL_MOTION_MS = 220;
const PROFILE_NAV_FADE_MS = 192;
const PROFILE_NAV_FRAME_MS = 16;
const PROFILE_POST_ROWS = { posts: 'ownPosts', quotes: 'quotePosts', reposts: 'repostPosts' };

const userReportReasons = [
  { key: 'spam', label: '垃圾广告' },
  { key: 'illegal', label: '违法违规' },
  { key: 'sexual', label: '色情低俗' },
  { key: 'abuse', label: '辱骂骚扰' },
  { key: 'other', label: '其他问题' },
];
const profileTabMenus = {
  posts: { tab: 'posts', label: '动态来源', field: 'postScope', select: 'selectPostScope', options: [
    { key: 'square', label: '动态广场' }, { key: 'campus', label: '校园圈' }, { key: 'drafts', label: '草稿' },
  ] },
  reposts: { tab: 'reposts', label: '切换引用或转发', field: 'repostTab', select: 'selectRepostTab', options: [
    { key: 'quotes', label: '引用' }, { key: 'reposts', label: '转发' },
  ] },
  media: { tab: 'album', label: '切换相册或视频', field: 'mediaTab', select: 'selectMediaTab', options: [
    { key: 'album', label: '相册' }, { key: 'videos', label: '视频' },
  ] },
};

function wxCall(name, options) {
  return new Promise((resolve, reject) => wx[name]({ ...options, success: resolve, fail: reject }));
}

Page({
  ...postActions,
  ...postRemovalMotion,
  ...publicProfile.methods,
  data: {
    unfollowTarget: null, unfollowClosing: false, unfollowBusy: false,
    followKnown: false, profileFollowing: false, followBusy: false, followError: '',
    isVisitor: false, profileUser: null, profileAccountId: '', profileUnavailable: false, profileBlocked: false, user: null, loading: false, error: '', identity: describeUser(null),
    coverBusy: false, coverRetry: false, coverFailed: false, coverFileID: '',
    joinedText: '', isVerified: false, certificationAction: '去认证',
    navTop: 28, navButtonHeight: 32, navHeight: 72, searchLeft: 68, moreLeft: 124, navTitleInset: 116,
    coverHeight: 202, navCoverOffset: 0, navBlurOpacity: 0, navShadeOpacity: 0, navTitleOpacity: 0, navActionsOpacity: 1, postCountText: '动态',
    coverArtHeight: 250, pullMax: 48, pullThreshold: 30,
    profilePullOffset: 0, pullDragging: false, profileRefreshing: false, profileRefreshPhase: 'idle',
    menuOpen: false, confirmingLogout: false, composerOpen: false, quoteOptions: null,
    authChecking: true, loginSheetOpen: false,
    menuItems, utilityMenuItems,
    likeCount: '—', followingCount: '—', followerCount: '—', selectedContent: 'posts', contentIndex: 0,
    ...labelIndicator({}, 0, 0, 4, 140),
    contentTabs: [
      { key: 'posts', label: '动态', icon: 'posts', empty: '还没有发布动态' },
      { key: 'replies', label: '回复', icon: 'replies', iconSource: '/images/profile-tabs/replies', iconExtension: 'svg', empty: '还没有回复' },
      { key: 'reposts', label: '引用', icon: 'reposts', iconSource: '/images/profile-tabs/quotes', iconExtension: 'svg', empty: '还没有发布引用', menuKind: 'reposts', menuLabel: profileTabMenus.reposts.label },
      { key: 'album', label: '相册', icon: 'album', iconSource: '/images/interface/album', iconExtension: 'svg', empty: '还没有上传照片', menuKind: 'media', menuLabel: profileTabMenus.media.label },
    ],
    emptyText: '还没有发布动态', commentPostId: '', historyCommentPostId: '', historyReplyId: '', historyReplyInput: false,
    postPopover: null, repostTab: 'quotes', mediaTab: 'album', postScope: 'square', postRemoval: null, enteringPostId: '', pinnedPostId: '', ownPosts: [], postsLoading: false, postsMoreLoading: false,
    draftColumns: [], draftError: '', draftPressId: '', draftPressStyle: pressMotionStyle, composerDraftId: '', composerDraftOwnerId: '',
    postsError: '', postsHasMore: false, postsOffset: 0,
    quotePosts: [], quotesLoading: false, quotesMoreLoading: false, quotesError: '', quotesHasMore: false, quotesOffset: 0,
    repostPosts: [], repostsLoading: false, repostsMoreLoading: false, repostsError: '', repostsHasMore: false, repostsOffset: 0,
    albumImages: [], albumLoading: false, albumMoreLoading: false, albumHasMore: false, albumOffset: 0, albumError: '',
    videos: [], videosLoading: false, videosMoreLoading: false, videosHasMore: false, videosCursor: '', videosError: '', videoPlayback: null,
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
        if (this.data.postScope === 'drafts') this.loadDrafts();
        if (!detail.edited && detail.postId) {
          clearTimeout(this._enterPostTimer);
          this.setData({ enteringPostId: detail.postId });
          this._enterPostTimer = setTimeout(() => {
            this._enterPostTimer = null;
            if (!this._unloaded && this.data.enteringPostId === detail.postId) this.setData({ enteringPostId: '' });
          }, 640);
        }
        const cached = square.cachedOwnFeed('posts');
        if (cached) this.showOwnPosts(cached);
        const quotes = square.cachedOwnFeed('quotes');
        if (quotes) this.showOwnQuotes(quotes);
        const reposts = square.cachedOwnFeed('reposts');
        if (reposts) this.showProfilePosts(reposts, 'reposts');
        if (this.data.selectedContent === 'reposts') this.loadProfilePosts(this.data.repostTab);
        else this.loadOwnPosts(false);
        if (!detail.reposted) {
          const album = square.cachedAlbum();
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
    this._videoRequest = null;
    this.stopProfileVideo();
    this.stopOwnLikesUpdates();
    if (this.data.isVisitor) this.cancelPublicReads();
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
    this._videoRequest = null;
    this.stopProfileVideo();
    this.stopOwnLikesUpdates();
    if (this.data.isVisitor) this.cancelPublicReads();
    this._albumRequest = null;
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
    this._postsRequest = null;
    this._quotesRequest = null;
    this._repostsRequest = null;
    this.setData({ confirmingLogout: false, loading: false, authChecking: false, loginSheetOpen: false, videosLoading: false, videosMoreLoading: false });
    this.setAuthBlocked(false);
  },
  onShow() {
    this._openingSearch = false;
    this._openingAccountAbout = false;
    this._openingMedalWall = false;
    this._openingAuthor = false;
    this._openingPost = false;
    this._visible = true;
    this.startPostUpdates();
    this._viewVersion = (this._viewVersion || 0) + 1;
    this.stopOwnLikesUpdates();
    this._stopOwnLikes = square.subscribeOwnStats?.(() => this.refreshOwnLikes());
    this.syncNavigation();
    this.updateNavigationScroll();
    this.measureProfileNavigation();
    this.syncContentIndicator();
    this.scheduleProfileScrollSync();
    return this.refresh(false);
  },
  onReady() { this.syncNavigation(); this.measureProfileNavigation(); },
  onResize() { this.finishPostRemoval(); this._profileTabMenuMeasure = null; this.closePostPopover(true); this.updateNavigationLayout(); this.measureProfileNavigation(); },
  contentIndicatorState(index = this.data.contentIndex) {
    const tab = this.data.contentTabs[index];
    const hasPostsArrow = tab.key === 'posts' && !this.data.isVisitor;
    const hasDropdownTrigger = tab.menuKind && !this.data.profileBlocked;
    // 与标签展开后的文字槽和可见箭头等宽，不读取过渡中的中间尺寸。
    const width = 40 + 12 + 26 * tab.label.length + (hasPostsArrow ? 36 : hasDropdownTrigger ? 42 : 0);
    return labelIndicator(this, index, this.data.contentIndex, this.data.contentTabs.length, width, hasDropdownTrigger ? -3 : 0);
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
    this.setData(layout);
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
      query.exec(result => {
        if (this._unloaded || this._visible === false || version !== this._navMeasurementVersion) return;
        const [cover, heading, viewport, white] = result;
        if (!cover || !heading || !cover.height || !heading.height) return;
        const top = viewport ? viewport.scrollTop : this._profileScrollTop || 0;
        const overlap = (cover.height - this.data.navHeight) * 32 / 260;
        const offset = white ? white.top + top - (cover.height - overlap) : 0;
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
      this.setProfileScrollPosition(top);
      // 若原生惯性仍在继续但没有派发新事件，继续核对，直到顶部或位置稳定。
      if (top > 1 && this._scrollStableReads < 2) this.scheduleProfileScrollSync();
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
    const { visibilityTarget, ...state } = navigationState(this._profileScrollTop, this.data.navHeight, this._navGeometry);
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
      this.setData({ pullDragging: true });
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
    if (Object.keys(changed).length) this.setData(changed);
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
    this.refreshOwnLikes(true);
    try {
      const { selectedContent, postScope, repostTab } = this.data;
      if (selectedContent === 'replies') await this.selectComponent('#profile-replies')?.load(true);
      else if (selectedContent === 'album') await this.loadProfileMedia(true);
      else if (selectedContent === 'reposts') await this.loadProfilePosts(repostTab, true);
      else if (postScope === 'drafts') this.loadDrafts();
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
  interactionBlocked() { return Boolean(this.data.authChecking || this.data.loginSheetOpen || this.data.composerOpen || this.data.unfollowTarget || this.data.quoteOptions); },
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
      if (this.currentView(view) && !this.data.isVisitor && this.data.user?._id === id && userService.getCachedUser()?._id === id &&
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
    this.setData({ loading: !cached, authChecking: !cached, error: '', ...(!cached ? { loginSheetOpen: false } : {}) });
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
    if ((this.data.user && this.data.user._id) !== (user && user._id)) {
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
      this._postsRequest = null;
      this._quotesRequest = null;
      this._repostsRequest = null;
      this._albumRequest = null;
      this._draftCoverSizes = null;
      this.resetProfileVideos();
      this.setData({ albumImages: [], albumLoading: false, albumMoreLoading: false, albumHasMore: false, albumOffset: 0, albumError: '', mediaTab: 'album' });
      this.setData({ quotePosts: [], quotesLoading: false, quotesMoreLoading: false, quotesError: '', quotesHasMore: false, quotesOffset: 0, repostTab: 'quotes' });
      this.setData({ repostPosts: [], repostsLoading: false, repostsMoreLoading: false, repostsError: '', repostsHasMore: false, repostsOffset: 0 });
      this.setData({ pinnedPostId: '', ownPosts: [], postCountText: '动态', postsError: '', postsHasMore: false, postsOffset: 0, postsLoading: false, postsMoreLoading: false, composerOpen: false });
      this.setData({ draftColumns: [], draftError: '', composerDraftId: '', composerDraftOwnerId: '', composerMedia: null,
        ...(this.data.postScope === 'drafts' ? { postScope: 'square' } : {}) });
    }
    if (user && this._pendingCover && user.coverFileID === this._pendingCover.fileID) this._pendingCover = null;
    const isVerified = Boolean(user && user.role === 'student' && user.certificationStatus === 'approved' && user.schoolId);
    const raw = user && user.createdAt;
    const date = raw ? new Date(raw && typeof raw === 'object' && '$date' in raw ? raw.$date : raw) : null;
    const joinedText = user?.joinedMonth ? `${user.joinedMonth} 加入` :
      date && !Number.isNaN(date.getTime()) ? `${date.getFullYear()}年${date.getMonth() + 1}月 加入` : '';
    const likeCount = user && userService.getCachedUser()?._id === user._id ? square.cachedOwnStats?.()?.receivedLikes ?? '—' : '—';
    const useLoginPage = !user && this._visible !== false && typeof wx.navigateTo === 'function';
    this.setData({
      user, profileUser: user, identity: describeUser(user), isVerified, joinedText, authChecking: false, loginSheetOpen: !user && !useLoginPage,
      coverFileID: user ? user.coverFileID || '' : '', coverFailed: false, coverRetry: Boolean(this._pendingCover),
      ...(this.data.likeCount !== likeCount ? { likeCount } : {}),
      followingCount: user && square.cachedFollowProfile ? square.cachedFollowProfile(user.accountId)?.followingCount ?? '—' : '—', followerCount: user && square.cachedFollowProfile ? square.cachedFollowProfile(user.accountId)?.followerCount ?? '—' : '—',
      certificationAction: user && user.certificationStatus === 'pending' ? '查看审核' :
        user && user.certificationStatus === 'rejected' ? '重新认证' : '去认证',
    });
    this.setAuthBlocked(!user && !useLoginPage);
    if (useLoginPage) {
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      if (pages[pages.length - 1]?.route !== 'pages/login/index') wx.navigateTo({ url: '/pages/login/index?from=profile' });
    }
    this.measureProfileNavigation();
    this.refreshFollowPresentation();
    if (user) {
      this.refreshOwnLikes();
      const cachedPosts = square.cachedOwnFeed('posts');
      if (cachedPosts) this.showOwnPosts(cachedPosts);
      const cachedQuotes = square.cachedOwnFeed('quotes');
      if (cachedQuotes) this.showOwnQuotes(cachedQuotes);
      const cachedReposts = square.cachedOwnFeed('reposts');
      if (cachedReposts) this.showProfilePosts(cachedReposts, 'reposts');
      if (this._visible === true && this.data.selectedContent === 'reposts') this.loadProfilePosts(this.data.repostTab);
      if (this._visible === true && this.data.selectedContent === 'posts' && this.data.postScope === 'square') this.loadOwnPosts();
      if (this.data.selectedContent === 'posts' && this.data.postScope === 'drafts') this.loadDrafts();
      if (this._visible === true && this.data.selectedContent === 'album') this.loadProfileMedia();
    }
  },
  async login() {
    if (!this.data.loginSheetOpen || this.data.loading || this.data.coverBusy || this._leavingLogin) return;
    const version = this._viewVersion || 0;
    this.setData({ loading: true, error: '' });
    try {
      const user = await userService.login();
      if (!this.currentView(version)) return;
      if (!user || !user._id) throw new Error('登录信息读取失败，请重试');
      this.applyUser(user);
      if (this.data.isVisitor) await this.refreshPublicProfile(false);
      showAppToast({ title: '登录成功' });
    } catch (error) { if (this.currentView(version)) this.setData({ error: error.message || '登录失败，请重试', loginSheetOpen: true }); }
    finally { if (this.currentView(version)) this.setData({ loading: false }); }
  },
  cancelLogin() {
    if (!this.data.loginSheetOpen || this._leavingLogin) return;
    this._leavingLogin = true;
    // 撤销尚未完成的登录，迟到响应不能重新建立已取消的本地会话。
    userService.logout();
    this._viewVersion = (this._viewVersion || 0) + 1;
    this.setData({ loading: false, error: '' });
    openTab({
      url: '/pages/home/index',
      fail: () => {
        if (!this._unloaded && this._visible !== false) this.setData({ error: '返回首页失败，请重试' });
      },
      complete: () => { this._leavingLogin = false; },
    });
  },
  async chooseCover() {
    if (this.data.isVisitor) return;
    if (this.interactionBlocked() || this.data.loading) return;
    if (!this.data.user) { showAppToast({ title: '请先登录后设置封面', icon: 'none' }); return; }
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
        showAppToast({ title: error.message || '封面保存失败，已恢复', icon: 'none' });
      }
    }
  },
  onCoverError() { this.setData({ coverFailed: true }); },
  openMenu() {
    if (this.data.isVisitor) return;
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
        if (!this._unloaded) showAppToast({ title: fallbackUrl === '/pages/search/index' ? '返回搜索页失败，请重试' : '返回首页失败，请重试', icon: 'none' });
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
    const ticket = typeof userService.stageProfileSearch === 'function' ? userService.stageProfileSearch(id) : null;
    this._openingSearch = true;
    openTab({ url: '/pages/search/index', fail: () => {
      if (typeof userService.cancelSearchEntry === 'function') userService.cancelSearchEntry(ticket);
      this._openingSearch = false;
      if (!this._unloaded && this._visible !== false) showAppToast({ title: '搜索页打开失败，请重试', icon: 'none' });
    } });
  },
  selectMenuItem(event) {
    if (this.interactionBlocked()) return;
    const item = [...this.data.menuItems, ...this.data.utilityMenuItems].find(entry => entry.key === event.currentTarget.dataset.key);
    if (item && item.key === 'xiaocui') { wx.navigateTo({ url: '/pages/xiaocui-about/index' }); return; }
    if (item && item.key === 'certification') {
      if (!this.data.user) { showAppToast({ title: '请先登录后进行认证', icon: 'none' }); return; }
      if (this.data.identity.isAdmin) { showAppToast({ title: '管理员账号无需学生认证', icon: 'none' }); return; }
      this.closeMenu();
      this.openCertification();
      return;
    }
    if (item) showAppToast({ title: `${item.label}功能将在后续开放`, icon: 'none' });
  },
  selectContent(event) {
    if (this.interactionBlocked()) return;
    const tab = this.data.contentTabs.find(item => item.key === event.currentTarget.dataset.key);
    if (!tab) return;
    this.clearDraftPress();
    if (tab.menuKind && this.data.selectedContent === tab.key) return this.openProfileTabMenu(tab.menuKind);
    this.resetProfilePull();
    this.stopProfileVideo();
    if (!this.data.isVisitor && tab.key === 'posts' && this.data.selectedContent === 'posts') {
      return this.openProfileTabMenu('posts');
    }
    const contentIndex = this.data.contentTabs.indexOf(tab);
    this._profileTabMenuMeasure = null;
    if (profileTabMenus[this.data.postPopover?.kind]) this.closePostPopover(true);
    this.setData({ selectedContent: tab.key, contentIndex, ...this.contentIndicatorState(contentIndex), emptyText: tab.empty });
    if (this.data.profileBlocked) return;
    if (tab.key === 'posts' && this.data.postScope === 'square') this.loadOwnPosts();
    if (tab.key === 'posts' && this.data.postScope === 'drafts') this.loadDrafts();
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
      !this.data.commentPostId && !this.data.profileBlocked && !this.data.profileUnavailable &&
      (kind !== 'posts' || !this.data.isVisitor);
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
    if (!choice || !current()) return;
    return this[menu.select](choice);
  },
  selectRepostTab(repostTab) {
    this.setData({ repostTab });
    return this.loadProfilePosts(repostTab);
  },
  selectMediaTab(mediaTab) {
    if (this.interactionBlocked() || this._unloaded || this._visible === false || !['album', 'videos'].includes(mediaTab)) return;
    this.resetProfilePull();
    const contentIndex = this.data.contentTabs.findIndex(tab => tab.key === 'album');
    this.setData({ mediaTab, selectedContent: 'album', contentIndex,
      ...this.contentIndicatorState(contentIndex), emptyText: this.data.contentTabs[contentIndex].empty });
    return this.loadProfileMedia();
  },
  openComments(event) {
    this.resetProfilePull();
    this.setData({ historyCommentPostId: '', historyReplyId: '', historyReplyInput: false });
    return postActions.openComments.call(this, event);
  },
  openHistoryPost(event) {
    if (this._openingPost || this._unloaded || this._visible === false || this.interactionBlocked()) return;
    const { id, replyId } = event.detail;
    if (!/^p_[a-f0-9]{40}$/.test(id || '') || !/^[rc]_[a-f0-9]{40}$/.test(replyId || '')) return;
    this._openingPost = true;
    wx.navigateTo({ url: `/pages/square-detail/index?id=${id}&replyId=${replyId}`, fail: () => {
      this._openingPost = false;
      if (!this._unloaded && this._visible !== false) showAppToast({ title: '动态打开失败，请重试', icon: 'none' });
    } });
  },
  replyToHistory(event) {
    if (this.interactionBlocked() || !this.data.user || this._visible === false) return;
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
  selectPostScope(scope) {
    if (this.data.isVisitor || this.interactionBlocked()) return;
    if (!profileTabMenus.posts.options.some(option => option.key === scope)) return;
    this.clearDraftPress();
    this.resetProfilePull();
    if (scope === 'drafts') this.loadDrafts();
    this.setData({ postScope: scope });
    if (scope === 'square') this.loadOwnPosts();
  },
  loadDrafts() {
    const user = userService.getCachedUser();
    if (this.data.isVisitor || !user || user._id !== this.data.user?._id) return;
    try {
      const author = { nickname: user.nickname, avatarFileID: user.avatarFileID, accountId: user.accountId };
      const rows = drafts.list(user._id).map(draft => ({
        _id: draft.id, author, content: draft.content,
        title: !draft.content.trim() && draft.quotePostId ? '引用动态' : '',
        media: draft.images.slice(0, 1).map(image => ({ ...image, type: image.type === 'mp4' ? 'video' : 'image', poster: image.poster?.fileID })),
      }));
      const draftColumns = rows.length ? columnsFor(rows, this.data.draftColumns, fileID => this._draftCoverSizes?.get(fileID)) : [];
      patchDisplay(this, { draftColumns, draftError: '' });
    } catch (_) {
      this.setData({ draftError: '草稿读取失败，请重试' });
    }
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
      this.data.commentPostId || this.data.isVisitor || this.data.selectedContent !== 'posts' || this.data.postScope !== 'drafts') return '';
    const user = userService.getCachedUser();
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
    if (publishQueue.isDraftPublishing(owner, id)) {
      showAppToast({ title: '这条草稿正在发布', icon: 'none' });
      return;
    }
    try {
      if (drafts.get(owner, id)) return this.publishPost({ draftId: id });
    } catch (_) { /* 由草稿列表展示读取失败。 */ }
    this.loadDrafts();
  },
  showOwnPosts(result) { this.showProfilePosts(result, 'posts'); },
  showOwnQuotes(result) { this.showProfilePosts(result, 'quotes'); },
  postRemovalTarget(id) {
    if (this.data.isVisitor || this.data.profileUnavailable || this.data.profileBlocked) return;
    if (this.data.selectedContent === 'posts' && this.data.postScope === 'square' &&
        this.data.ownPosts.some(post => post._id === id)) return 'profile-posts';
    const type = this.data.repostTab;
    if (this.data.selectedContent === 'reposts' && this.data[PROFILE_POST_ROWS[type]].some(post => post._id === id)) return 'profile-' + type;
  },
  restorePostRemovalFeed(motion) {
    const postType = motion.target.slice('profile-'.length);
    const cached = square.cachedOwnFeed(postType);
    if (cached) this.showProfilePosts(cached, postType);
  },
  showProfilePosts(result, postType) {
    if (this._postRemoval?.target === 'profile-' + postType) {
      this._postRemoval.feedUpdated = true;
      return;
    }
    patchDisplay(this, { [PROFILE_POST_ROWS[postType]]: result.items.filter(post =>
      (post.repostPostId ? 'reposts' : post.quotePostId ? 'quotes' : 'posts') === postType).map(postPreview),
      ...(postType === 'posts' ? { pinnedPostId: result.pinnedPostId || '' } : {}), [postType + 'HasMore']: result.hasMore, [postType + 'Offset']: result.nextOffset });
    this.updatePostCount(result);
  },
  updatePostCount(result = square.cachedOwnFeed('posts') || square.cachedOwnFeed('quotes') || square.cachedOwnFeed()) {
    if (this.data.isVisitor) { const total = result && result.allTotal; if (Number.isSafeInteger(total)) patchDisplay(this, { postCountText: `${total} 条动态` }); return; }
    if (!result) return;
    const count = Number.isSafeInteger(result.allTotal) ? result.allTotal : result.postType && result.postType !== 'all' ? null : result.total;
    const total = Number.isSafeInteger(count) && count >= 0 ? count :
      !result.postType && !result.hasMore && result.nextOffset === result.items.length ? result.items.length : null;
    if (total !== null) patchDisplay(this, { postCountText: `${total} 条动态` });
  },
  loadOwnPosts(force = false, append = false) { return this.loadProfilePosts('posts', force, append); },
  loadOwnQuotes(force = false, append = false) {
    if (this.data.repostTab === 'quotes') return this.loadProfilePosts('quotes', force, append);
  },
  async loadProfilePosts(postType, force = false, append = false) {
    if (this.data.isVisitor) return this.loadPublicContent(postType, force, append);
    if (!this.data.user || this.interactionBlocked() || this._unloaded || this._visible === false) return;
    const prefix = postType, requestKey = '_' + postType + 'Request';
    if (this[requestKey]) return this[requestKey].promise;
    const cached = square.cachedOwnFeed(postType);
    if (cached) this.showProfilePosts(cached, postType);
    const request = { version: this._viewVersion || 0, account: this.data.user._id };
    this[requestKey] = request;
    const current = () => this[requestKey] === request && this.currentView(request.version) &&
      this.data.user && this.data.user._id === request.account;
    this.setData({ [prefix + 'Loading']: !cached && !this.data[PROFILE_POST_ROWS[postType]].length,
      [prefix + 'MoreLoading']: append, [prefix + 'Error']: '' });
    request.promise = (async () => {
      try {
        const result = await square.list({ mine: true, postType, force, offset: append ? this.data[prefix + 'Offset'] : 0 });
        if (current()) this.showProfilePosts(result, postType);
      } catch (error) {
        if (current() && error.code === 'PIN_CHANGED' && postType === 'posts' && square.cachedOwnFeed('posts')) this.showOwnPosts(square.cachedOwnFeed('posts'));
        else if (current() && error.code !== 'SESSION_CHANGED') this.setData({ [prefix + 'Error']: error.message || '动态读取失败，请稍后重试' });
      } finally {
        if (current()) {
          this[requestKey] = null;
          this.setData({ [prefix + 'Loading']: false, [prefix + 'MoreLoading']: false });
        }
      }
    })();
    return request.promise;
  },
  retryOwnPosts() { return this.loadOwnPosts(true); },
  retryOwnQuotes() { return this.loadOwnQuotes(true); },
  retryOwnReposts() { return this.loadProfilePosts('reposts', true); },
  showAlbum(result) { patchDisplay(this, { albumImages: result.items, albumHasMore: result.hasMore, albumOffset: result.nextOffset }); },
  async loadAlbum(force = false, append = false) {
    if (this.data.isVisitor) return this.loadPublicContent('album', force, append);
    if (!this.data.user || this.interactionBlocked() || this._unloaded || this._visible === false) return;
    if (this._albumRequest) return this._albumRequest.promise;
    const cached = square.cachedAlbum();
    if (cached) this.showAlbum(cached);
    const request = { version: this._viewVersion || 0, account: this.data.user._id };
    this._albumRequest = request;
    const current = () => this._albumRequest === request && this.currentView(request.version) && this.data.user && this.data.user._id === request.account;
    patchDisplay(this, { albumLoading: !this.data.albumImages.length, albumMoreLoading: append, albumError: '' });
    request.promise = (async () => {
      try {
        const result = await square.album({ force, offset: append ? this.data.albumOffset : 0 });
        if (current()) this.showAlbum(result);
      } catch (error) { if (current() && error.code !== 'SESSION_CHANGED') patchDisplay(this, { albumError: error.message || '相册读取失败，请重试' }); }
      finally { if (current()) { this._albumRequest = null; patchDisplay(this, { albumLoading: false, albumMoreLoading: false }); } }
    })();
    return request.promise;
  },
  retryAlbum() { return this.loadAlbum(true); },
  loadProfileMedia(force = false, append = false) {
    return this.data.mediaTab === 'videos' ? this.loadProfileVideos(force, append) : this.loadAlbum(force, append);
  },
  resetProfileVideos() {
    this._videoRequest = null;
    this._shownVideos = null;
    this._shownVideoRows = null;
    this.stopProfileVideo();
    this.setData({ videos: [], videosLoading: false, videosMoreLoading: false, videosHasMore: false, videosCursor: '', videosError: '' });
  },
  showProfileVideos(result) {
    const { items, hasMore, nextCursor } = result;
    if (this.data.videoPlayback && !items.some(item => item._id === this.data.videoPlayback.id)) this.stopProfileVideo();
    if (this._shownVideos === result && this._shownVideoRows === items) return;
    this._shownVideos = result;
    this._shownVideoRows = items;
    patchDisplay(this, { videos: items.map(item => postView(item)), videosHasMore: hasMore, videosCursor: nextCursor });
  },
  loadProfileVideos(force = false, append = false) {
    const user = this.data.user;
    if (!user || this.interactionBlocked() || this._unloaded || this._visible === false || this.data.profileUnavailable || this.data.profileBlocked) return;
    if (this._videoRequest) return this._videoRequest.promise;
    const account = this.data.isVisitor ? this.data.profileAccountId : '';
    const cached = square.cachedProfileVideos(account);
    if (cached) this.showProfileVideos(cached);
    const request = this._videoRequest = { view: this._viewVersion || 0, session: userService.getSessionVersion(), account };
    const current = () => this._videoRequest === request && this.currentView(request.view) && userService.getSessionVersion() === request.session &&
      this.data.user?._id === user._id && (this.data.isVisitor ? this.data.profileAccountId : '') === account;
    this.setData({ videosLoading: !this.data.videos.length, videosMoreLoading: append, videosError: '' });
    request.promise = square.listProfileVideos(account, { force, cursor: append ? this.data.videosCursor : '' }).then(result => {
      if (current() && result) this.showProfileVideos(result);
    }).catch(error => {
      if (!current() || error.code === 'SESSION_CHANGED') return;
      if (error.code === 'USER_BLOCKED' && this.data.isVisitor) this.markProfileBlocked();
      else if (error.code === 'PROFILE_NOT_FOUND' && this.data.isVisitor) this.markPublicUnavailable(error.message);
      else this.setData({ videosError: error.message || '视频读取失败，请重试' });
    }).finally(() => {
      if (this._videoRequest !== request) return;
      if (current()) this.setData({ videosLoading: false, videosMoreLoading: false });
      this._videoRequest = null;
    });
    return request.promise;
  },
  retryProfileVideos() { return this.loadProfileVideos(true); },
  async playProfileVideo(event) {
    if (this._unloaded || this._visible === false || this.interactionBlocked() || this.data.menuOpen || this.data.postPopover ||
        this.data.selectedContent !== 'album' || this.data.mediaTab !== 'videos') return;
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
        showAppToast({ title: '视频暂时无法播放，请重试', icon: 'none' });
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
    showAppToast({ title: '视频暂时无法播放，请重试', icon: 'none' });
  },
  stopProfileVideo() { if (this.data.videoPlayback) this.setData({ videoPlayback: null }); },
  openVideoPost(event) {
    if (this.data.postPopover || this.data.mediaTab !== 'videos' || this.data.selectedContent !== 'album') return;
    this.stopProfileVideo();
    this.openPost({ detail: { id: event.currentTarget.dataset.post } });
  },
  async previewAlbum(event) {
    const files = this.data.albumImages.map(image => image.fileID), current = files[Number(event.currentTarget.dataset.index)];
    if (!current || this._albumPreviewing || this.interactionBlocked()) return;
    this._albumPreviewing = true;
    try { await postImages.previewImages(files, current); }
    catch (error) { if (!this._unloaded && error.code !== 'SESSION_CHANGED') showAppToast({ title: error.message || '图片预览失败', icon: 'none' }); }
    finally { this._albumPreviewing = false; }
  },
  loadMoreOwnPosts() {
    if (this.data.selectedContent === 'replies') { const history = this.selectComponent('#profile-replies'); if (history && !this.data.commentPostId) return history.loadMore(); return; }
    if (this.data.profileRefreshing || this.data.pullDragging || this.interactionBlocked() || this.data.commentPostId || this.data.postPopover) return;
    if (this.data.selectedContent === 'reposts') {
      if (this.data[this.data.repostTab + 'HasMore']) return this.loadProfilePosts(this.data.repostTab, false, true);
      return;
    }
    if (this.data.selectedContent === 'album') {
      if (this.data.mediaTab === 'videos' ? this.data.videosHasMore : this.data.albumHasMore) return this.loadProfileMedia(false, true);
      return;
    }
    if (this.data.selectedContent === 'posts' && this.data.postScope === 'square' && this.data.postsHasMore) return this.loadOwnPosts(false, true);
  },
  shareProfile() { if (!this.interactionBlocked()) showAppToast({ title: '个人主页分享将在后续开放', icon: 'none' }); },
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
      const choice = await this.openPostPopover(anchor, options, '更多用户操作');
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
        showAppToast({ title: blocked ? '已取消拉黑' : '已拉黑', icon: 'none' });
        square.setBlock(accountId, !blocked).then(() => {
          if (current() && blocked) this.refreshPublicProfile(true);
        }).catch(error => {
          if (!current()) return;
          this.applyProfileBlock(blocked);
          showAppToast({ title: error?.message || '操作失败，已恢复', icon: 'none' });
        });
        return;
      }
      if (choice !== 'report') return;
      const selectedReason = await this.openPostPopover(anchor, userReportReasons, '举报原因');
      const reason = userReportReasons.find(item => item.key === selectedReason);
      if (!reason || !active()) return;
      const confirm = await showGlassModal(this, {
        title: '举报用户', content: `举报原因：${reason.label}。提交后将交由管理员处理。`,
        confirmText: '提交举报', confirmColor: '#4775fa',
      });
      if (!confirm.confirm || !active()) return;
      showAppToast({ title: '举报已提交', icon: 'none' });
      square.reportUser(accountId, reason.key).then(result => {
        if (current() && result?.alreadyReported) showAppToast({ title: '你已举报过该用户', icon: 'none' });
      }).catch(error => {
        if (current()) showAppToast({ title: error?.message || '举报提交失败，请重试', icon: 'none' });
      });
    } catch (error) {
      if (active() && !/cancel/i.test(error?.errMsg || '')) showAppToast({ title: error?.message || '操作失败，请重试', icon: 'none' });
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
      composerDraftId: event?.draftId || '', composerDraftOwnerId: event?.draftId ? this.data.user._id : '' });
    this.syncNavigation();
  },
  closeComposer(event) {
    this.setData({ composerOpen: false, composerQuote: null, composerQuoteOwnerId: '', composerMedia: null, composerEdit: null, composerEditOwnerId: '', composerDraftId: '', composerDraftOwnerId: '' });
    const user = userService.getCachedUser();
    if ((user && user._id) !== (this.data.user && this.data.user._id)) this.applyUser(user);
    if (this.data.postScope === 'drafts') this.loadDrafts();
    if (event.detail.published) {
      const cached = square.cachedOwnFeed('posts');
      if (cached) this.showOwnPosts(cached);
      const quotes = square.cachedOwnFeed('quotes');
      if (quotes) this.showOwnQuotes(quotes);
      if (this.data.selectedContent === 'reposts') this.loadProfilePosts(this.data.repostTab);
      else this.loadOwnPosts(false);
      const album = square.cachedAlbum();
      if (album) this.showAlbum(album);
      if (this.data.selectedContent === 'album') this.loadProfileMedia();
    }
    this.syncNavigation();
  },
  editProfile() { if (this.data.isVisitor) return; if (!this.interactionBlocked() && this.data.user) wx.navigateTo({ url: '/pages/edit-profile/index' }); },
  openMedalWall() {
    if (this._unloaded || this._visible === false || this.interactionBlocked() || this.data.profileUnavailable || this._openingMedalWall) return;
    const accountId = this.data.isVisitor ? this.data.profileAccountId : '';
    if (this.data.isVisitor && !/^[1-9][0-9]{7}$/.test(accountId || '')) return;
    this._openingMedalWall = true;
    wx.navigateTo({
      url: '/packages/medal-wall/pages/index/index' + (accountId ? '?visitor=1&accountId=' + accountId : ''),
      fail: () => {
        this._openingMedalWall = false;
        if (!this._unloaded && this._visible !== false) showAppToast({ title: '勋章墙打开失败，请重试', icon: 'none' });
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
      if (!this._unloaded && this._visible !== false) showAppToast({ title: '账号信息页打开失败，请重试', icon: 'none' });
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
      if (!this._unloaded && version === this._logoutVersion) showAppToast({ title: '暂时无法确认，请重试', icon: 'none' });
    }).finally(() => {
      if (!this._unloaded && version === this._logoutVersion) this.setData({ confirmingLogout: false });
    });
  },
});
