function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const { patchDisplay } = require('../../utils/display-patch');
const secondaryTabPage = require('../../utils/secondary-tab-page');
const users = require('../../services/user');
const { resultUrl } = require('../../utils/search-query');
const hotboard = require('../../services/hotboard');
const square = require('../../services/square');
const postActions = require('../../utils/post-actions');
const { accountMenuRoutes, menuItems, utilityMenuItems } = require('../../utils/account-menu');
const { patchState } = require('../../utils/tab-page-layout');
const { labelIndicator, measureIndicator } = require('../../utils/label-indicator');
const searchRefresh = require('./refresh');
const base = secondaryTabPage(3);
const DEFAULT_HOT_VISIBLE = 10;
const HOT_VISIBLE_INCREMENT = 10;
const HOT_BOARD_INDEX = 2;
const BOARD_TAB_ICON_SPACE = 32 + 10;
// The 23rpx chevron extends 6.5rpx past the arrow's flex space after its negative margin.
const EXPLORE_INDICATOR_OFFSET = 3.25;
const CUI_HOT_TYPE = 'toutiao';
const RECOMMENDED_ACCOUNTS = ['10000001', '19090448', '58732480', '45214114'];
const DEFAULT_AVATAR = '/images/avatar.png';
const CUI_PROMO_FILE = 'cloud://campus-social-dev-d3dmcsfefdcae4.6361-campus-social-dev-d3dmcsfefdcae4-1531135264/square-media/cui-brand/cui-promo.mp4';
// 账号 10000001 发布的「你好，欢迎来到『萃』」宣传动态。
const CUI_PROMO_POST_ID = 'p_1efff1a54dbe48e2e8e6ceb309fc2f56bde1a7e6';
require('../../shell/panel')(3, {
  ...base,
  ...accountMenuRoutes(wx, users),
  ...searchRefresh.methods,
  openPostPopover: postActions.openPostPopover,
  closePostPopover: postActions.closePostPopover,
  onPostPopoverDismiss: postActions.onPostPopoverDismiss,
  onPostPopoverSelect: postActions.onPostPopoverSelect,
  swallowPostPopover: postActions.swallowPostPopover,
  requestUnfollowConfirmation: postActions.requestUnfollowConfirmation,
  closeUnfollowPrompt: postActions.closeUnfollowPrompt,
  cancelUnfollowPrompt: postActions.cancelUnfollowPrompt,
  confirmUnfollowPrompt: postActions.confirmUnfollowPrompt,
  data: { ...base.data, ...searchRefresh.data,
    user:null, avatarSource:DEFAULT_AVATAR, avatarReady:true, loading:false, accountError:'', accountHint:'未登录',
    menuOpen:false, menuInstant:false, authChecking:false, loginSheetOpen:false, membershipOpen:false,
    menuLikeCount:'—', followerCount:'—', followingCount:'—', menuItems, utilityMenuItems,
    hotPlatforms: [
      { key:'weibo', label:'微博', icon:'platform-weibo' },
      { key:'zhihu', label:'知乎', icon:'platform-zhihu' },
      { key:'bilibili', label:'B站', icon:'platform-bilibili' },
      { key:'baidu', label:'百度', icon:'platform-baidu' },
    ],
    hotType:'weibo', hotRows:[], hotHasMore:false, hotLoading:false, hotError:'', hotWarning:'', hotRevealFrom:-1,
    hotSkeletons:[78, 64, 86, 58, 74, 82, 62, 76],
    cuiHotRows:[], cuiHotHasMore:false, cuiHotLoading:false, cuiHotError:'', cuiHotWarning:'', cuiHotRevealFrom:-1,
    boardMinHeight:300, boardsMounted:false,
    cuiPromoSrc:'', cuiPromoError:false, cuiPromoLoading:false, cuiPromoMuted:true, cuiPromoMounted:false, cuiPromoReady:false,
    recommendations:[], recommendationMotion:{},
    unfollowTarget:null, unfollowClosing:false, unfollowBusy:false,
    boardIndex:0, boardTabs:['Cui热榜','校园热榜','探索'], hotBoardIndex:HOT_BOARD_INDEX, postPopover:null, chromeCompact:false, searchActive:false,
    ...labelIndicator({}, 0, 0, 3, 109, 0, BOARD_TAB_ICON_SPACE),
  },
  onLoad() { base.onLoad.call(this); this._searchSession = users.searchSessionKey(); this.applyMenuUser(users.getCachedUser()); },
  onShow() {
    this._openingNews = false;
    this._openingAuthor = false;
    this._openingCuiPromoPost = false;
    const firstShow = !this.data.boardsMounted;
    const session = users.searchSessionKey(), entry = users.consumeSearchEntry();
    const cachedUser = users.getCachedUser();
    const menuOpen = !entry && this.canRestoreMenu(cachedUser);
    this._searchSession = session;
    this._openingResults = false;
    this._openingSearchEntry = false;
    this._menuNavigating = null;
    this._searchContentPending = true;
    this.applyMenuUser(cachedUser);
    patchState(this, { ...(menuOpen ? {} : { chromeCompact:false }), menuOpen, menuInstant:true, searchActive:true });
    base.onShow.call(this);
    this._stopRecommendationFollows?.();
    this._stopRecommendationFollows = square.subscribeFollow?.(event => this.paintFollowPresentation(event.accountId, event));
    this._hotView = (this._hotView || 0) + 1; this._hotRequest = null;
    // 已有的会话榜单可同步显示，联网刷新和视频初始化留到页面显示后。
    if (!firstShow && this.data.boardIndex === 0) {
      const board = hotboard.cached(CUI_HOT_TYPE);
      if (board) this.showCuiHotboard(board);
    } else if (!firstShow && this.data.boardIndex === HOT_BOARD_INDEX) {
      const board = hotboard.cached(this.data.hotType);
      if (board) this.showHotboard(board);
    }
    if (entry) this.openSearchEntry(entry.accountId);
    const view = this._hotView;
    const load = () => this.loadVisibleSearchContent(view);
    if (typeof wx.nextTick !== 'function') load();
    else if (this._searchReady) wx.nextTick(load);
  },
  onReady() {
    base.onReady?.call(this);
    this._searchReady = true;
    this.loadVisibleSearchContent(this._hotView);
  },
  loadVisibleSearchContent(view) {
    if (!this._searchContentPending || view !== this._hotView || !this.data.searchActive || this._visible === false || this._unloaded) return;
    this._searchContentPending = false;
    patchState(this, { boardsMounted:true });
    this.measureSearchLayout();
    this.measureBoardIndicator();
    this.refreshMenuAvatar();
    if (this.data.boardIndex === HOT_BOARD_INDEX) this.activateHotboard();
    else if (this.data.boardIndex === 0) this.activateCuiBoard();
  },
  onResize() { this.cancelPlatformMenu(); base.onResize?.call(this); this.measureSearchLayout(); this._indicatorLabels = null; this.measureBoardIndicator(); },
  onHide() {
    this.cancelPlatformMenu();
    this._indicatorMeasure = (this._indicatorMeasure || 0) + 1;
    this.stopRecommendations();
    this.closeMembership();
    this.stopSearchRefresh();
    this.pauseCuiPromo(true);
    this._hotView = (this._hotView || 0) + 1;
    this._hotRequest = null;
    this._cuiHotRequest = null;
    this._menuAuthRequest = null;
    this._menuAvatarRequest = null;
    this.setData({ hotLoading:false, cuiHotLoading:false, cuiPromoMounted:false, cuiPromoReady:false, ...(this._menuNavigating ? {} : { menuOpen:false, chromeCompact:false }),
      searchActive:false, loading:false, loginSheetOpen:false, authChecking:false });
    base.onHide.call(this);
  },
  onUnload() {
    this.cancelPlatformMenu();
    this.stopRecommendations();
    this.closeMembership();
    this.stopSearchRefresh();
    this.pauseCuiPromo(true);
    this._hotView = (this._hotView || 0) + 1;
    this._hotRequest = null;
    this._cuiHotRequest = null;
    this._menuAuthRequest = null;
    this._menuAvatarRequest = null;
    base.onUnload.call(this);
  },
  applyMenuUser(user) {
    const changed = this.data.user?._id !== user?._id;
    const avatar = user?.avatarFileID || DEFAULT_AVATAR;
    patchState(this, { user, ...(changed || this._menuAvatar !== avatar ? { avatarSource:avatar, avatarReady:avatar === DEFAULT_AVATAR } : {}),
      ...(changed ? { menuLikeCount:'—', followerCount:'—', followingCount:'—' } : {}) });
    this._menuAvatar = avatar;
    const session = users.searchSessionKey();
    if (this._recommendationSession !== session || changed) {
      this.cancelPlatformMenu();
      this.closeUnfollowPrompt(true);
      if (Object.keys(this.data.recommendationMotion).length) this.setData({ recommendationMotion:{} });
      this.syncRecommendations();
      if (!this._searchContentPending && this.data.searchActive && this.data.boardIndex === 0) this.loadRecommendations();
    }
  },
  async refreshMenuAvatar() {
    const request = this._menuAvatarRequest = {};
    try {
      const user = await users.restore({ force:false });
      if (this._menuAvatarRequest !== request || user !== users.getCachedUser()) return;
      if (this._searchSession !== users.searchSessionKey()) {
        this._searchSession = users.searchSessionKey();
        this.stopSearchRefresh();
        this.closeMenu();
      }
      this.applyMenuUser(user);
    } catch (_) { /* 保留已显示的会话头像。 */ }
  },
  onHomeAvatarLoad(event) {
    if (event.currentTarget.dataset.source === this.data.avatarSource) patchState(this, { avatarReady:true });
  },
  onAvatarError(event) {
    if (event.currentTarget.dataset.source === this.data.avatarSource && this.data.avatarSource !== DEFAULT_AVATAR)
      patchState(this, { avatarSource:DEFAULT_AVATAR, avatarReady:true });
  },
  interactionBlocked() { return this.data.authChecking || this.data.loginSheetOpen || this.data.membershipOpen === true || Boolean(this.data.unfollowTarget); },
  stopMenuEvent() {},
  openMenu() {
    if (this._unloaded || this._visible === false || this.data.menuOpen || this.interactionBlocked() || this._openingSearchEntry || this._openingResults || this._openingCuiPromoPost) return;
    this.stopSearchRefresh();
    this.closePlatformMenu();
    if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
    const cached = users.getCachedUser();
    if (cached) { this.showAccountMenu(cached); return; }
    return this.confirmMenuAccount();
  },
  showAccountMenu(user) {
    this.pauseCuiPromo();
    this.applyMenuUser(user);
    patchState(this, { menuOpen:true, menuInstant:false, loginSheetOpen:false, authChecking:false, accountError:'' });
    this.syncNavigation();
    const session = users.searchSessionKey();
    const current = () => !this._unloaded && this._visible !== false && this.data.menuOpen && users.searchSessionKey() === session;
    const showLikes = stats => { if (stats && current()) patchState(this, { menuLikeCount:stats.receivedLikes }); };
    const showFollows = stats => { if (stats && current()) patchState(this, { followerCount:stats.followerCount, followingCount:stats.followingCount }); };
    showLikes(square.cachedOwnStats());
    showFollows(square.cachedFollowProfile(user.accountId));
    square.getOwnStats().then(showLikes).catch(() => {});
    if (user.accountId) square.getFollowProfile(user.accountId).then(showFollows).catch(() => {});
  },
  async confirmMenuAccount() {
    this.pauseCuiPromo();
    const request = this._menuAuthRequest = {};
    patchState(this, { authChecking:true, accountError:'' });
    this.syncNavigation();
    let accountError = '';
    try {
      const user = await users.restore({ force:false });
      if (this._menuAuthRequest !== request) return;
      if (user) { this.showAccountMenu(user); return; }
    } catch (error) { accountError = error.message || '账号信息暂不可用'; }
    if (this._menuAuthRequest !== request) return;
    if (typeof wx.navigateTo === 'function') {
      patchState(this, { authChecking:false, loginSheetOpen:false, accountError });
      this.syncNavigation();
      wx.navigateTo({ url: '/pages/login/index' });
      return;
    }
    patchState(this, { authChecking:false, loginSheetOpen:true, accountError });
    this.syncNavigation();
  },
  onLoginPageSuccess(user) {
    if (this._unloaded) return;
    this._searchSession = users.searchSessionKey();
    this.applyMenuUser(user);
    patchState(this, { loading:false, loginSheetOpen:false, authChecking:false, accountError:'' });
    this.syncNavigation();
  },
  onLoginPageCancel() {
    if (this._unloaded) return;
    this._menuAuthRequest = null;
    patchState(this, { loading:false, loginSheetOpen:false, authChecking:false, accountError:'' });
    this.syncNavigation();
    this.playCuiPromo();
  },
  async login() {
    if (!this.data.loginSheetOpen || this.data.loading) return;
    const request = this._menuAuthRequest = {};
    patchState(this, { loading:true, accountError:'' });
    try {
      const user = await users.login();
      if (this._menuAuthRequest === request) {
        if (!user?._id) throw new Error('登录信息读取失败，请重试');
        this._searchSession = users.searchSessionKey();
        this.showAccountMenu(user);
        showAppToast({ title:'登录成功' });
      }
    } catch (error) {
      if (this._menuAuthRequest === request) patchState(this, { accountError:error.message || '登录失败，请重试' });
    } finally {
      if (this._menuAuthRequest === request) patchState(this, { loading:false });
    }
  },
  cancelLogin() {
    if (!this.data.loginSheetOpen) return;
    this._menuAuthRequest = null;
    users.logout();
    this.applyMenuUser(null);
    patchState(this, { loading:false, loginSheetOpen:false, authChecking:false, accountError:'' });
    this.syncNavigation();
    this.playCuiPromo();
  },
  closeMenu() {
    if (!this.data.menuOpen || this._menuNavigating) return;
    patchState(this, { menuOpen:false, menuInstant:false });
    this.syncNavigation();
    this.playCuiPromo();
  },
  prepareMenuReturn() {
    if (this._unloaded || !this._menuNavigating) return;
    const cachedUser = users.getCachedUser();
    this.applyMenuUser(cachedUser);
    patchState(this, { menuOpen:this.canRestoreMenu(cachedUser), menuInstant:true });
    this.syncNavigation(true);
  },
  canMountCuiPromo() {
    return Boolean(!this._unloaded && this._visible !== false && this.data.searchActive &&
      this.data.boardIndex === 0 && !this.data.menuOpen && !this.interactionBlocked() && this.data.cuiPromoSrc);
  },
  playCuiPromo() {
    if (this._unloaded || this._visible === false || this.data.boardIndex !== 0 || this.data.menuOpen || this.interactionBlocked()) return;
    if (!this.data.cuiPromoSrc) return this.loadCuiPromo();
    const seq = this._cuiPromoSeq = (this._cuiPromoSeq || 0) + 1;
    if (!this.data.cuiPromoMounted) {
      this.setData({ cuiPromoMounted:true, cuiPromoReady:false }, () => {
        if (this._cuiPromoSeq === seq && this.canMountCuiPromo() && typeof wx.createVideoContext === 'function') {
          wx.createVideoContext('cui-promo', this).play();
        }
      });
      return;
    }
    if (typeof wx.createVideoContext === 'function') wx.createVideoContext('cui-promo', this).play();
  },
  async loadCuiPromo() {
    if (this._unloaded || this._visible === false || this.data.boardIndex !== 0 || this._cuiPromoRequest || this.data.cuiPromoSrc || !wx.cloud?.getTempFileURL) return;
    const request = this._cuiPromoRequest = {};
    this.setData({ cuiPromoLoading:true, cuiPromoError:false });
    try {
      const result = await wx.cloud.getTempFileURL({ fileList:[CUI_PROMO_FILE] });
      const file = result.fileList?.[0];
      if (this._cuiPromoRequest !== request || this._unloaded) return;
      if (file?.status === 0 && file.tempFileURL) {
        const shouldMount = this._visible !== false && this.data.searchActive && this.data.boardIndex === 0 && !this.data.menuOpen && !this.interactionBlocked();
        this.setData({ cuiPromoSrc:file.tempFileURL, cuiPromoMounted:shouldMount, cuiPromoReady:false });
      } else this.setData({ cuiPromoError:true });
    } catch (_) {
      if (this._cuiPromoRequest === request && !this._unloaded) this.setData({ cuiPromoError:true });
    } finally {
      if (this._cuiPromoRequest === request) {
        this._cuiPromoRequest = null;
        if (!this._unloaded) this.setData({ cuiPromoLoading:false });
      }
    }
  },
  cuiPromoFailed() {
    this._cuiPromoSeq = (this._cuiPromoSeq || 0) + 1;
    this.setData({ cuiPromoSrc:'', cuiPromoError:true, cuiPromoMounted:false, cuiPromoReady:false });
  },
  onCuiPromoFrame(event) {
    if (this._unloaded || this._visible === false || !this.data.searchActive || !this.data.cuiPromoMounted || this.data.cuiPromoReady) return;
    const time = Number(event?.detail?.currentTime);
    if (!Number.isFinite(time) || time < 0.08) return;
    this.setData({ cuiPromoReady: true });
  },
  toggleCuiPromoSound() {
    if (this._unloaded || this._visible === false || this._openingCuiPromoPost || !this.data.cuiPromoSrc ||
        this.data.boardIndex !== 0 || this.data.menuOpen || this.interactionBlocked()) return;
    this.setData({ cuiPromoMuted:!this.data.cuiPromoMuted });
  },
  openCuiPromoPost() {
    if (this._openingCuiPromoPost || this._openingSearchEntry || this._openingResults || this._unloaded ||
        this._visible === false || this.data.boardIndex !== 0 || this.data.menuOpen || this.interactionBlocked()) return;
    this._openingCuiPromoPost = true;
    wx.navigateTo({ url: `/pages/square-detail/index?id=${CUI_PROMO_POST_ID}`, fail: () => {
      this._openingCuiPromoPost = false;
      if (!this._unloaded && this._visible !== false) showAppToast({ title: '动态打开失败，请重试', icon: 'none' });
    } });
  },
  pauseCuiPromo(immediate = false) {
    const seq = this._cuiPromoSeq = (this._cuiPromoSeq || 0) + 1;
    const isImmediate = immediate === true || this._unloaded || this._visible === false || !this.data.searchActive;
    const teardown = () => {
      if (this._cuiPromoSeq !== seq) return;
      if (this.data.cuiPromoSrc && typeof wx.createVideoContext === 'function') {
        try { wx.createVideoContext('cui-promo', this).pause(); } catch (_) {}
      }
      if (!this._unloaded && (this.data.cuiPromoMounted || this.data.cuiPromoReady)) {
        patchState(this, { cuiPromoMounted:false, cuiPromoReady:false });
      }
    };
    if (!isImmediate && this.data.cuiPromoMounted && this.data.cuiPromoReady) {
      // 页面仍可见时先将不透明封面盖回视频上方，落帧后再暂停并卸载原生 <video>，彻底避免黑闪。
      this.setData({ cuiPromoReady:false }, teardown);
      return;
    }
    teardown();
  },
  activateCuiBoard() {
    this.playCuiPromo();
    this.loadRecommendations();
    const cached = hotboard.cached(CUI_HOT_TYPE);
    if (cached) this.showCuiHotboard(cached);
    return this.loadCuiHotboard();
  },
  syncRecommendations() {
    const session = users.searchSessionKey(), viewer = users.getCachedUser();
    if (session !== this._recommendationSession) {
      this._recommendationSession = session;
      this._recommendationsRequest = null;
    }
    const ids = viewer && this.data.user?._id === viewer._id
      ? RECOMMENDED_ACCOUNTS.filter(id => id !== viewer.accountId && !square.isBlocked?.(id)) : [];
    const recommendations = ids.flatMap(accountId => {
      const profile = users.getCachedPublicProfile?.(accountId);
      if (!profile || profile.blocked) return [];
      return [{ accountId, nickname: profile.nickname, avatarFileID: profile.avatarFileID || '',
        verified: Boolean(profile.isVerified), officialVerified: Boolean(profile.officialVerified),
        following: Boolean(square.cachedFollowState?.(accountId)?.following) }];
    });
    patchDisplay(this, { recommendations });
    return ids;
  },
  loadRecommendations() {
    const ids = this.syncRecommendations();
    if (!ids.length || !this.data.searchActive || this.data.boardIndex !== 0 || this._unloaded) return;
    if (this._recommendationsRequest) return this._recommendationsRequest.promise;
    const request = this._recommendationsRequest = { session: this._recommendationSession };
    const paint = () => {
      if (this._recommendationsRequest === request && request.session === users.searchSessionKey() &&
          this.data.searchActive && this.data.boardIndex === 0) this.syncRecommendations();
    };
    const profiles = Promise.allSettled(ids.map(id => users.getPublicProfile(id))).then(paint);
    const follows = square.getFollowStates(ids).then(paint).catch(() => { /* 保留当前关注状态。 */ });
    request.promise = Promise.all([profiles, follows]).finally(() => {
      if (this._recommendationsRequest === request) this._recommendationsRequest = null;
    });
    return request.promise;
  },
  stopRecommendations() {
    this._recommendationsRequest = null;
    this._stopRecommendationFollows?.();
    this._stopRecommendationFollows = null;
    this.closeUnfollowPrompt(true);
    if (Object.keys(this.data.recommendationMotion).length) this.setData({ recommendationMotion:{} });
  },
  canUseRecommendations() {
    const viewer = users.getCachedUser();
    return !this._unloaded && this._visible !== false && this.data.searchActive && this.data.boardIndex === 0 &&
      !this.data.menuOpen && !this.interactionBlocked() && !this._openingAuthor && !this._openingSearchEntry &&
      !this._openingResults && !this._openingCuiPromoPost && viewer && this.data.user?._id === viewer._id &&
      this._recommendationSession === users.searchSessionKey();
  },
  openRecommendation(event) {
    if (!this.canUseRecommendations()) return;
    const author = this.data.recommendations.find(row => row.accountId === event.currentTarget.dataset.accountId);
    if (!author) return;
    this.stopSearchRefresh();
    postActions.viewAuthorProfile.call(this, { detail: { author } });
  },
  followRecommendation(event) {
    if (!this.canUseRecommendations()) return;
    const accountId = event.currentTarget.dataset.accountId;
    const author = this.data.recommendations.find(row => row.accountId === accountId);
    if (!author) return;
    const state = square.cachedFollowState(accountId);
    if (state?.following ?? author.following) {
      this.stopSearchRefresh();
      return this.requestUnfollowConfirmation(author);
    }
    return this.persistFollowIntent(accountId, true);
  },
  persistFollowIntent(accountId, following) {
    this._recommendationFollowIntent = { accountId, following };
    try { return postActions.persistFollowIntent.call(this, accountId, following); }
    finally { this._recommendationFollowIntent = null; }
  },
  paintFollowPresentation(accountId, event) {
    if (this._unloaded || this._visible === false || !this.data.searchActive || this.data.boardIndex !== 0 ||
        this._recommendationSession !== users.searchSessionKey()) return;
    const index = this.data.recommendations.findIndex(row => row.accountId === accountId);
    if (index < 0) return;
    if (square.isBlocked?.(accountId)) {
      if (this.data.unfollowTarget?.accountId === accountId) this.closeUnfollowPrompt(true);
      this.syncRecommendations();
      return;
    }
    const following = Boolean(square.cachedFollowState(accountId)?.following);
    if (this.data.recommendations[index].following === following) return;
    const patch = { [`recommendations[${index}].following`]: following };
    const intent = this._recommendationFollowIntent;
    if (event?.pending && intent?.accountId === accountId && intent.following === following) {
      const sequence = Math.abs(this.data.recommendationMotion[accountId] || 0) + 1;
      patch[`recommendationMotion.${accountId}`] = following ? sequence : -sequence;
    }
    this.setData(patch);
  },
  showCuiHotboard(board, revealMore = false) {
    const count = this._cuiHotVisible || DEFAULT_HOT_VISIBLE;
    const revealFrom = revealMore ? this.data.cuiHotRevealFrom : -1;
    patchDisplay(this, { cuiHotRows:board.list.slice(0, count), cuiHotHasMore:count < board.list.length, cuiHotError:'',
      cuiHotRevealFrom:revealMore && revealFrom < 0 ? this.data.cuiHotRows.length : revealFrom,
      cuiHotWarning:board.stale ? '更新暂不可用，显示上次获取的榜单' : '' });
  },
  loadCuiHotboard(force = false) {
    if (this._unloaded || this._visible === false || this.data.boardIndex !== 0) return;
    if (this._cuiHotRequest) return this._cuiHotRequest.promise;
    const request = this._cuiHotRequest = {};
    const current = () => this._cuiHotRequest === request && this._visible !== false && !this._unloaded;
    patchState(this, { cuiHotLoading:!this.data.cuiHotRows.length, cuiHotError:'' });
    request.promise = hotboard.load(CUI_HOT_TYPE, { force:force === true }).then(board => {
      if (current() && this.data.boardIndex === 0) this.showCuiHotboard(board);
    }).catch(error => {
      if (current() && this.data.boardIndex === 0 && (force || !this.data.cuiHotRows.length)) this.setData({ cuiHotError:error.message || '热榜暂不可用，请稍后再试' });
    }).finally(() => {
      if (!current()) return;
      this._cuiHotRequest = null;
      patchState(this, { cuiHotLoading:false });
    });
    return request.promise;
  },
  showMoreCuiHotwords() {
    if (this._unloaded || this._visible === false || this.data.boardIndex !== 0 || !this.data.cuiHotHasMore) return;
    const board = hotboard.cached(CUI_HOT_TYPE);
    if (!board) return this.loadCuiHotboard();
    this._cuiHotVisible = (this._cuiHotVisible || DEFAULT_HOT_VISIBLE) + HOT_VISIBLE_INCREMENT;
    this.showCuiHotboard(board, true);
  },
  showHotboard(board, revealMore = false) {
    if (board.type !== this.data.hotType) return;
    const count = Math.min(this._hotVisible?.[board.type] || DEFAULT_HOT_VISIBLE, board.list.length);
    const revealFrom = revealMore ? this.data.hotRevealFrom : -1;
    patchDisplay(this, { hotRows:board.list.slice(0, count), hotHasMore:count < board.list.length, hotError:'',
      hotRevealFrom:revealMore && revealFrom < 0 ? this.data.hotRows.length : revealFrom,
      hotWarning:board.stale ? '更新暂不可用，显示上次获取的榜单' : '' });
  },
  showMoreHotwords() {
    if (this._visible === false || this._unloaded || this.data.boardIndex !== HOT_BOARD_INDEX || !this.data.hotHasMore) return;
    const board = hotboard.cached(this.data.hotType); if (!board) return this.loadHotboard();
    const counts = this._hotVisible || (this._hotVisible = {});
    counts[board.type] = (counts[board.type] || DEFAULT_HOT_VISIBLE) + HOT_VISIBLE_INCREMENT; this.showHotboard(board, true);
  },
  loadHotboard(force = false) {
    if (this._visible === false || this._unloaded) return Promise.resolve();
    if (this._hotRequest) return this._hotRequest.promise;
    const request = this._hotRequest = { type:this.data.hotType, view:this._hotView };
    const current = () => this._hotRequest === request && !this._unloaded && this._visible !== false && request.view === this._hotView && request.type === this.data.hotType;
    patchDisplay(this, { hotLoading:!this.data.hotRows.length, hotError:'' });
    request.promise = hotboard.load(request.type, { force:force === true }).then(board => { if (current()) this.showHotboard(board); })
      .catch(error => { if (current() && (force || !this.data.hotRows.length)) this.setData({ hotError:error.message || '热榜暂不可用，请稍后再试' }); })
      .finally(() => { if (current()) { this._hotRequest = null; patchDisplay(this, { hotLoading:false }); } });
    return request.promise;
  },
  selectHotPlatform(event) {
    if (this._visible === false || this._unloaded) return;
    const type = event.currentTarget.dataset.type;
    this.closePlatformMenu();
    if (type === this.data.hotType || !this.data.hotPlatforms.some(item => item.key === type)) return;
    this.stopSearchRefresh();
    this._hotView = (this._hotView || 0) + 1; this._hotRequest = null;
    const cached = hotboard.cached(type);
    this.setData({ hotType:type, ...(cached ? {} : { hotRows:[], hotHasMore:false }), hotError:'', hotWarning:'', hotRevealFrom:-1 });
    if (cached) this.showHotboard(cached);
    return this.loadHotboard();
  },
  searchHotword(event) {
    if (this._openingResults || this._openingSearchEntry || this._visible === false || this._unloaded || this.data.menuOpen || this.interactionBlocked()) return;
    const rows = this.data.boardIndex === 0 ? this.data.cuiHotRows : this.data.hotRows;
    const row = rows.find(item => item.rank === Number(event.currentTarget.dataset.rank));
    if (!row) return;
    // 热搜入口查询站内所有作者；只传文字，绝不跟随第三方 URL。
    const keyword = Array.from(row.title).slice(0, 100).join('');
    let url;
    try { url = resultUrl({ keyword }); } catch (error) { showAppToast({ title: error.message, icon: 'none' }); return; }
    this._openingResults = true;
    wx.navigateTo({ url, fail: () => {
      this._openingResults = false;
      if (!this._unloaded && this._visible !== false) showAppToast({ title: '搜索结果页打开失败，请重试', icon: 'none' });
    } });
  },
  tapSearchEntry() { this.openSearchEntry(); },
  openSearchEntry(accountId = '') {
    if (this._openingSearchEntry || this._openingResults || this._openingCuiPromoPost || this._unloaded ||
        this._visible === false || this.data.menuOpen || this.interactionBlocked()) return;
    this._openingSearchEntry = true;
    const author = /^[1-9][0-9]{7}$/.test(accountId) ? `?accountId=${accountId}` : '';
    wx.navigateTo({ url: '/pages/search-entry/index' + author, fail: () => {
      this._openingSearchEntry = false;
      if (!this._unloaded && this._visible !== false) showAppToast({ title:'搜索页打开失败，请重试', icon:'none' });
    } });
  },
  measureSearchLayout() {
    const version = this._searchMeasure = (this._searchMeasure || 0) + 1;
    const measure = () => {
      if (this._unloaded || this._visible === false || version !== this._searchMeasure || typeof this.createSelectorQuery !== 'function') return;
      const query = this.createSelectorQuery(); query.select('.search-discovery').boundingClientRect();
      query.exec(rows => {
        if (this._unloaded || this._visible === false || version !== this._searchMeasure) return;
        let width = 375; try { width = wx.getWindowInfo().windowWidth || width; } catch (_) {}
        this.setData({ boardMinHeight:Math.max(0, (rows[0]?.height || 400) - 84 * width / 750) });
      });
    };
    if (typeof wx.nextTick === 'function') wx.nextTick(measure); else measure();
  },
  boardIndicatorState(index = this.data.boardIndex) {
    return labelIndicator(this, index, this.data.boardIndex, this.data.boardTabs.length,
      [109, 128, 95][index], index === HOT_BOARD_INDEX ? EXPLORE_INDICATOR_OFFSET : 0, BOARD_TAB_ICON_SPACE);
  },
  measureBoardIndicator() {
    measureIndicator(this, wx, '.search-board-tabs', ['.board-tab.selected .board-tab-text', '.board-tab.selected .board-chevron'],
      () => this.data.boardIndex, () => this.boardIndicatorState());
  },
  selectBoardTab(event) {
    if (this.data.menuOpen || this.interactionBlocked()) return;
    const index = Number(event.currentTarget.dataset.index);
    if (![0,1,2].includes(index)) return;
    if (index !== this.data.boardIndex) this.stopSearchRefresh();
    if (index !== 0) this.pauseCuiPromo();
    this.cancelPlatformMenu();
    this.setData({ boardIndex:index, ...this.boardIndicatorState(index) }, () => this.measureBoardIndicator());
    if (index === 0) this.activateCuiBoard();
    else if (index === HOT_BOARD_INDEX) this.activateHotboard();
  },
  activateHotboard() {
    const cached = hotboard.cached(this.data.hotType);
    if (cached) this.showHotboard(cached);
    return this.loadHotboard();
  },
  exploreHotList() {
    if (!this.data.searchActive || this.data.boardIndex !== HOT_BOARD_INDEX || this._openingNews || this._openingResults ||
        this._openingSearchEntry || this._unloaded || this._visible === false || this.data.menuOpen || this.interactionBlocked()) return;
    this.closePlatformMenu();
    this._openingNews = true;
    wx.navigateTo({ url: '/pages/global-news/index', fail: () => {
      this._openingNews = false;
      if (!this._unloaded && this._visible !== false) showAppToast({ title: '全球新闻打开失败，请重试', icon: 'none' });
    } });
  },
  async togglePlatformMenu() {
    if (this._unloaded || this._visible === false || this.data.boardIndex !== HOT_BOARD_INDEX || this.data.menuOpen || this.interactionBlocked()) return;
    if (this.data.postPopover || this._platformMenuMeasure) { this.closePlatformMenu(); return; }
    this.stopSearchRefresh();
    if (typeof this.createSelectorQuery !== 'function') return;
    const ticket = this._platformMenuMeasure = {};
    const session = users.searchSessionKey();
    const current = () => !this._unloaded && this._visible !== false && this.data.boardIndex === HOT_BOARD_INDEX &&
      !this.data.menuOpen && !this.interactionBlocked() && users.searchSessionKey() === session;
    const [anchor, tab, indicator, viewport, panel, card] = await new Promise(resolve => {
      const query = this.createSelectorQuery();
      query.select('.board-tab.selected .board-chevron').boundingClientRect();
      query.select('.board-tab.selected').boundingClientRect();
      query.select('.board-indicator').boundingClientRect();
      query.select('.board-viewport').boundingClientRect();
      query.select('.global-trends-panel').boundingClientRect();
      query.select('.global-trends-banner').boundingClientRect();
      query.exec(rows => resolve(rows || []));
    });
    if (this._platformMenuMeasure !== ticket) return;
    this._platformMenuMeasure = null;
    if (!current() || !anchor?.width || !tab?.width || !card?.width ||
        ![anchor.left, tab.left, tab.width, indicator?.bottom, viewport?.right, panel?.right, card.right].every(Number.isFinite)) return;
    // Use the settled tab and card positions even when their transitions are still running.
    const centerX = tab.left + tab.width / 2 + EXPLORE_INDICATOR_OFFSET * anchor.width / 23;
    const right = viewport.right - (panel.right - card.right);
    const width = 2 * (right - centerX);
    if (!(width > 0)) return;
    const type = await this.openPostPopover(anchor, this.data.hotPlatforms, '选择热榜平台',
      { placement:{ right, width, centerX, bottom:indicator.bottom } });
    if (type && current()) return this.selectHotPlatform({ currentTarget:{ dataset:{ type } } });
  },
  closePlatformMenu() { this._platformMenuMeasure = null; this.closePostPopover(); },
  cancelPlatformMenu() { this._platformMenuMeasure = null; this.closePostPopover(true); },
  setSearchCompact(value) {
    const bar = typeof this.getShellDock === 'function' && this.getShellDock();
    if (this._unloaded || this._visible === false || bar?._switching || this.data.menuOpen || this.data.postPopover ||
        this._platformMenuMeasure || this.interactionBlocked()) return;
    if (this.data.chromeCompact !== value.compact) {
      this.setData({ chromeCompact:value.compact });
      if (typeof bar?.setDockScrollCompact === 'function') bar.setDockScrollCompact(value.compact);
      else if (bar) bar.setData({ compact:value.compact });
    }
    this.closePlatformMenu();
  },
  syncNavigation(preparingReturn = false) {
    const bar = typeof this.getShellDock === 'function' && this.getShellDock();
    if (!bar || this._unloaded || (this._visible === false && !preparingReturn) || bar._switching) return;
    const values = { compact:Boolean(this.data.chromeCompact && !this.data.menuOpen), menuOpen:this.data.menuOpen, menuInstant:this.data.menuInstant,
      authBlocked:Boolean(this.interactionBlocked()), commentsOpen:false, composerOpen:false };
    if (typeof bar.syncFromPage === 'function' && !preparingReturn) bar.syncFromPage(3, values);
    else if (typeof bar.syncFromPage === 'function') patchState(bar, values);
    else patchState(bar, { ...values, selected:3 });
  },
});
