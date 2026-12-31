const { INTEREST_GROUPS, MAX_INTEREST_COUNT, INTEREST_LIMIT_MESSAGE, normalizeInterestIds,
  profileInterestIds, interestSelectionError } = require('../../utils/interests');
const { listCardClip } = require('./components/profile-card');
const { describeRecommendationMatch } = require('./onboarding-recommendations');
const {
  NICKNAME_MAX_LENGTH,
  GENDER_OPTIONS,
  GENDER_REQUIRED_MESSAGE,
  WELCOME_STEP_INDEX,
  ONBOARDING_STEPS,
  countCodePoints,
  validateNickname,
  normalizeGender,
  DEFAULT_AVATAR,
} = require('./onboarding-profile');
const { createOnboardingAdapter, MIN_FOLLOW_COUNT } = require('./onboarding-service');
const { isDeveloperToolsEnabled } = require('../../utils/developer-tools');
const { nav } = require('../../utils/post-view');
const { readGlassMaterial } = require('../../utils/dock-transparency');
const pageMenu = require('../../utils/nav-menu-motion');
const { openTab } = require('../../shell/navigation');
const users = require('../../services/user');
const publishQueue = require('../../services/publish-queue');
const { exportAvatar } = require('../../utils/avatar-export');
const { AVATAR_DIAMETER_RPX, drawCompleteMorphFrame, getTotalDuration } = require('./onboarding-complete-motion');
const { COPY } = require('./complete-sweep-scene');
const { playCompleteSweep } = require('./complete-sweep');

const STEP_TRANSITION_LOCK_MS = 320;
const STEP_SLIDE_MS = 560;
const STEP_REVEAL_DELAY_MS = 180;
const WELCOME_EXIT_MS = 900;
const COMPLETE_EXIT_MS = 260;
const COMPLETE_COPY_REVEAL_MS = 640;
const COMPLETE_SWIPE_MIN_PX = 60;
const DEFAULT_NAV_SIDE_WIDTH = 122;
const CAPSULE_SEMICIRCLE_GAP = 6;
const MIN_NAV_SIDE_WIDTH = 68;
const KEYBOARD_RESIZE_GRACE_MS = 800;
const PAGE_READY_DELAY_MS = 30;

function wxCall(name, options) {
  return new Promise((resolve, reject) => wx[name]({ ...options, success: resolve, fail: reject }));
}

function buildInterestMap(ids) {
  const map = {};
  for (const id of normalizeInterestIds(ids)) map[id] = true;
  return map;
}

Page({
  data: {
    ready: false,
    pageReady: false,
    transitionsReady: false,
    finishing: false,
    submitting: false,

    settings: false,
    settingsClosing: false,
    glassStyle: '',
    navTop: 28,
    navButtonHeight: 32,
    navHeight: 72,
    navSideWidth: DEFAULT_NAV_SIDE_WIDTH,
    viewportHeight: 0,
    keyboardHeight: 0,

    step: WELCOME_STEP_INDEX,
    steps: ONBOARDING_STEPS,

    // 开场引导（第一步之前）
    welcomeRevealActive: false,
    welcomeRevealPhase: 'a',
    welcomeExiting: false,

    // Step 1: 个人资料
    avatar: DEFAULT_AVATAR,
    avatarChoosing: false,
    profileFixed: false,
    nickname: '',
    nicknameLength: 0,
    nicknameFocused: false,
    nicknameError: '',
    nicknameErrorText: '',
    nicknameMaxLength: NICKNAME_MAX_LENGTH,
    gender: '',
    genderError: '',
    genderRequiredMessage: GENDER_REQUIRED_MESSAGE,
    fieldErrorPhase: '',
    genderOptions: GENDER_OPTIONS,
    profileRevealActive: false,
    profileRevealPhase: 'a',
    profileLeaving: false,

    // Step 2: 兴趣选择
    interestGroups: INTEREST_GROUPS,
    selectedInterests: [],
    selectedInterestMap: {},
    selectedInterestCount: 0,
    interestError: '',
    interestErrorPhase: '',
    editingInterests: false,
    interestRevealActive: false,
    interestRevealPhase: 'a',
    interestLeaving: false,

    // Step 3: 推荐关注
    listCardClip,
    recommendations: [],
    followedIds: [],
    followedCount: 0,
    followError: false,
    followErrorPhase: '',
    followRequiredMessage: `请至少关注 ${MIN_FOLLOW_COUNT} 位用户`,
    followMotionTokens: {},
    followRevealActive: false,
    followRevealPhase: 'a',
    followTrackTravel: null,

    // Step 4: 完成入驻
    celebrationActive: false,
    celebrationPhase: 'a',
    completeCopy: COPY,
    completeSwipeReady: false,
    completeSweepMounted: false,
    completeSweepMode: '',
    completeCanvasVisible: false,
    completeCanvasHeight: 180,
    completeMorphActive: false,
    completeCopyVisible: false,
    displayNickname: '新同学',
  },

  async onLoad(options = {}) {
    this.syncNavLayout();
    this.syncViewport(wx.getWindowInfo?.());
    if (options.mode === 'profile-interests') {
      const user = users.getCachedUser();
      if (!user) return this.leaveInterestEditor();
      this._interestEditor = { owner: user._id, session: users.getSessionVersion() };
      const interests = profileInterestIds(user);
      this.setData({
        editingInterests: true,
        step: 1,
        ready: true,
        selectedInterests: interests,
        selectedInterestMap: buildInterestMap(interests),
        selectedInterestCount: interests.length,
      });
      return;
    }
    if (options.mode === 'test') {
      const pages = getCurrentPages();
      this._preview = isDeveloperToolsEnabled() && pages[pages.length - 2]?.route === 'pages/onboarding/lab'
        && require('./preview').createPreviewAdapter(options.step);
      if (!this._preview) {
        getApp().showGlassToast({ title: '登录引导预览不可用' });
        return this.leavePreview();
      }
    }
    this._adapter = this._preview || createOnboardingAdapter();

    let initial;
    try {
      initial = await this._adapter.loadInitialState();
    } catch (error) {
      if (!this._unloaded) {
        getApp().showGlassToast({ title: error.message || '新手引导加载失败' });
        this.returnToLogin();
      }
      return;
    }
    if (this._unloaded) return;
    if (!this._adapter.isCurrent()) return this.returnToLogin();

    this._initialAvatar = this._preview ? DEFAULT_AVATAR : initial.profile.avatar;
    const nickname = initial.profile.nickname || '';
    const interests = normalizeInterestIds(initial.interests);
    this.prefetchRecommendations();

    this.setData({
      preview: !!this._preview,
      step: initial.step ?? WELCOME_STEP_INDEX,
      avatar: initial.profile.avatar,
      profileFixed: initial.profile.fixed === true,
      nickname,
      nicknameLength: countCodePoints(nickname),
      nicknameError: '',
      gender: normalizeGender(initial.profile.gender),
      selectedInterests: interests,
      selectedInterestMap: buildInterestMap(interests),
      selectedInterestCount: interests.length,
      displayNickname: nickname.trim() || '新同学',
      ready: true,
      welcomeRevealActive: false,
      welcomeRevealPhase: 'a',
      welcomeExiting: false,
      profileRevealActive: false,
      profileRevealPhase: 'a',
      profileLeaving: false,
      interestRevealActive: false,
      interestRevealPhase: 'a',
      followRevealActive: false,
      followRevealPhase: 'a',
      celebrationActive: initial.step === 3,
      celebrationPhase: 'a',
      completeCanvasVisible: false,
      completeMorphActive: false,
      completeCopyVisible: false,
    }, () => {
      if (this._unloaded) return;
      this._readyTimer = setTimeout(() => {
        if (!this._unloaded) this.setData({ transitionsReady: true });
      }, 36);
      if (this.data.pageReady) this.scheduleWelcomeReveal();
    });
  },

  onReady() {
    if (this._unloaded) return;
    clearTimeout(this._pageReadyTimer);
    this._pageReadyTimer = setTimeout(() => {
      if (this._unloaded) return;
      const patch = { pageReady: true };
      if (this.data.ready && this.data.step === WELCOME_STEP_INDEX && !this.data.welcomeRevealActive) {
        patch.welcomeRevealActive = true;
        patch.welcomeRevealPhase = 'a';
      }
      if (this.data.ready && this.data.step === 0 && !this.data.profileRevealActive) {
        patch.profileRevealActive = true;
        patch.profileRevealPhase = 'a';
      }
      if (this.data.ready && this.data.step === 1 && !this.data.interestRevealActive) {
        patch.interestRevealActive = true;
        patch.interestRevealPhase = 'a';
      }
      this.setData(patch);
      if (this.data.ready && this.data.step === 2) this.scheduleFollowReveal(0);
      if (this.data.ready && this.data.step === 3) this.scheduleCompleteMorph({ fillLastSegment: true, delay: 0 });
    }, PAGE_READY_DELAY_MS);
  },

  scheduleWelcomeReveal() {
    clearTimeout(this._welcomeRevealTimer);
    this._welcomeRevealTimer = setTimeout(() => {
      if (this._unloaded || this.data.step !== WELCOME_STEP_INDEX) return;
      this.setData({
        pageReady: true,
        welcomeRevealActive: true,
        welcomeRevealPhase: this.data.welcomeRevealPhase === 'a' ? 'b' : 'a',
      });
    }, PAGE_READY_DELAY_MS);
  },

  scheduleProfileReveal(delay = PAGE_READY_DELAY_MS) {
    clearTimeout(this._profileRevealTimer);
    this._profileRevealTimer = setTimeout(() => {
      if (this._unloaded || this.data.step !== 0) return;
      this.setData({
        pageReady: true,
        profileRevealActive: true,
        profileRevealPhase: this.data.profileRevealPhase === 'a' ? 'b' : 'a',
      });
    }, delay);
  },

  scheduleInterestReveal() {
    clearTimeout(this._interestRevealTimer);
    this._interestRevealTimer = setTimeout(() => {
      if (this._unloaded || this.data.step !== 1) return;
      this.setData({
        pageReady: true,
        interestRevealActive: true,
        interestRevealPhase: this.data.interestRevealPhase === 'a' ? 'b' : 'a',
      });
    }, PAGE_READY_DELAY_MS);
  },

  scheduleFollowReveal(delay = PAGE_READY_DELAY_MS) {
    if (this._unloaded || this.data.step !== 2 || this.data.followRevealActive) return;
    clearTimeout(this._followRevealTimer);
    const timer = setTimeout(() => {
      const reveal = (travel = null) => {
        if (this._unloaded || this.data.step !== 2 || this._followRevealTimer !== timer) return;
        this.setData({
          followTrackTravel: travel,
          followRevealActive: true,
          followRevealPhase: this.data.followRevealPhase === 'a' ? 'b' : 'a',
        });
      };

      if (!this.data.recommendations.length || typeof wx.createSelectorQuery !== 'function') {
        reveal();
        return;
      }

      const query = wx.createSelectorQuery().in(this);
      query.select('.ob-user-list').boundingClientRect();
      query.select('.ob-follow-footer .ob-primary-btn').boundingClientRect();
      query.exec(([list, button] = []) => {
        const travel = button?.top - 8 - list?.top;
        reveal(travel >= list?.height ? Math.round(travel) : null);
      });
    }, delay);
    this._followRevealTimer = timer;
  },

  onResize(event) {
    if (event?.size?.windowWidth && event.size.windowWidth !== this._viewportWidth) this.finishPageMenu();
    this.onCompleteTouchCancel();
    this.syncNavLayout(event?.size);
    this.syncViewport({ ...wx.getWindowInfo?.(), ...event?.size });
    if (this.data.step === 3 && this.data.ready && !this._unloaded && !this.data.completeSwipeReady) {
      if (this.data.completeSweepMounted) this._completeSweepPlayed = false;
      this.stopCompleteSweep();
      this.scheduleCompleteMorph({ fillLastSegment: false, instant: this._completeMorphFinished, delay: 30 });
    }
  },

  syncNavLayout(size) {
    nav(this);
    try {
      const info = { ...wx.getWindowInfo?.(), ...size };
      const capsule = wx.getMenuButtonBoundingClientRect?.();
      const windowWidth = Number(info?.windowWidth) > 0 ? Number(info.windowWidth) : 375;
      const capsuleLeft = capsule && capsule.left > 0 && capsule.left < windowWidth
        ? capsule.left
        : windowWidth - 94;
      const capsuleClearance = Math.ceil(windowWidth - capsuleLeft);
      const avatarDiameterPx = (AVATAR_DIAMETER_RPX * windowWidth) / 750;
      const avatarRadiusPx = avatarDiameterPx / 2;
      // 顶部右端 180° 半圆向右延展一个圆半径，留白需同时避让右侧胶囊与半圆拐弯外缘。
      const navSideWidth = Math.max(
        capsuleClearance + Math.ceil(avatarRadiusPx) + CAPSULE_SEMICIRCLE_GAP,
        MIN_NAV_SIDE_WIDTH,
        Math.ceil(174 * windowWidth / 750) + 24,
      );
      const completeCanvasHeight = Math.ceil(this.data.navHeight + avatarDiameterPx + 36);
      const patch = {};
      if (!this.data.settings && (!this._menuGeometry || windowWidth !== this._menuWidth)) {
        const box = pageMenu.layout(wx, { ...this.data, windowWidth });
        this._menuGeometry = pageMenu.build(box);
        this._menuWidth = windowWidth;
        patch.settingsBox = box;
        patch.settingsPaint = pageMenu.paint(wx, box);
        patch.settingsMenuPaint = pageMenu.menuPaint(wx, box);
        patch.settingsMotion = this._menuGeometry.idle;
      }
      if (navSideWidth !== this.data.navSideWidth) patch.navSideWidth = navSideWidth;
      if (completeCanvasHeight !== this.data.completeCanvasHeight) patch.completeCanvasHeight = completeCanvasHeight;
      if (Object.keys(patch).length) this.setData(patch);
    } catch (error) { /* 旧客户端沿用默认顶栏侧边留白。 */ }
  },

  syncViewport(size) {
    const { windowWidth, windowHeight, screenHeight, screenTop } = size || {};
    if (!(windowHeight > 0) || !(windowWidth > 0) || this._unloaded) return;
    const keyboardResize = this.data.nicknameFocused || this.data.keyboardHeight || Date.now() < (this._nicknameResizeUntil || 0);
    if (windowWidth === this._viewportWidth && keyboardResize) return;
    this._viewportWidth = windowWidth;
    const platform = wx.getDeviceInfo?.()?.platform;
    const mobile = ['ios', 'android', 'ohos', 'harmony'].includes(platform);
    const screenViewport = mobile && screenHeight > 0 ? screenHeight - Math.max(0, screenTop || 0) : 0;
    const viewportHeight = Math.max(windowHeight, screenViewport);
    if (viewportHeight !== this.data.viewportHeight) this.setData({ viewportHeight });
  },

  onShow() {
    const glassStyle = readGlassMaterial(wx);
    if (glassStyle !== this.data.glassStyle) this.setData({ glassStyle });
    const wasHidden = this._completeHidden;
    this._completeHidden = false;
    if (this._interestEditor) {
      if (!this.isInterestEditorCurrent() || this._interestEditor.saved) this.leaveInterestEditor();
      return;
    }
    if (this.data.ready && !this._adapter.isCurrent()) {
      this.returnToLogin();
      return;
    }
    if (this._completeNavigationPending) {
      this.exitCompletedOnboarding();
      return;
    }
    if (wasHidden && this.data.step === 3 && this.data.ready && !this._unloaded && !this.data.completeSwipeReady) {
      this.scheduleCompleteMorph({ fillLastSegment: false, instant: true, delay: 0 });
      this.confirmCompletedLogin();
    }
  },

  onHide() {
    this.finishPageMenu();
    this._completeHidden = true;
    this.onCompleteTouchCancel();
    this._completeMorphToken = (this._completeMorphToken || 0) + 1;
    this.cancelCompleteMorphFrame();
    clearTimeout(this._completeCopyTimer);
    if (this.data.completeSweepMounted) this._completeSweepPlayed = false;
    this.stopCompleteSweep();
  },

  onUnload() {
    clearTimeout(this._menuTimer);
    this._unloaded = true;
    if (this._preview && this.data.ready) this._preview.save(this.data);
    this._adapter?.cancel();
    if (this._preview === undefined) this.getOpenerEventChannel?.()?.emit('onboardingExit');
    this.onCompleteTouchCancel();
    clearTimeout(this._readyTimer);
    clearTimeout(this._pageReadyTimer);
    clearTimeout(this._welcomeRevealTimer);
    clearTimeout(this._welcomeExitTimer);
    clearTimeout(this._profileRevealTimer);
    clearTimeout(this._profileExitTimer);
    clearTimeout(this._interestRevealTimer);
    clearTimeout(this._interestExitTimer);
    clearTimeout(this._followRevealTimer);
    clearTimeout(this._completeMorphTimer);
    clearTimeout(this._completeCopyTimer);
    clearTimeout(this._stepLockTimer);
    clearTimeout(this._finishTimer);
    this.cancelCompleteMorphFrame();
    this.stopCompleteSweep();
    this._completeCanvas = null;
    this._completeCtx = null;
  },

  cancelCompleteMorphFrame() {
    clearTimeout(this._completeMorphTimer);
    this._completeMorphTimer = null;
    if (this._completeFrame !== undefined && this._completeCanvas && typeof this._completeCanvas.cancelAnimationFrame === 'function') {
      this._completeCanvas.cancelAnimationFrame(this._completeFrame);
    }
    this._completeFrame = undefined;
  },

  stopCompleteMorph({ resetState = true } = {}) {
    this._completeMorphToken = (this._completeMorphToken || 0) + 1;
    this._completeMorphFinished = false;
    this._completeMorphLayout = null;
    this.cancelCompleteMorphFrame();
    if (this._completeCtx && this._completeCanvasSize) {
      this._completeCtx.clearRect(0, 0, this._completeCanvasSize.width, this._completeCanvasSize.height);
    }
    if (resetState && !this._unloaded) {
      const patch = {};
      if (this.data.completeCanvasVisible) patch.completeCanvasVisible = false;
      if (this.data.completeMorphActive) patch.completeMorphActive = false;
      if (this.data.completeCopyVisible) patch.completeCopyVisible = false;
      if (Object.keys(patch).length) this.setData(patch);
    }
  },

  scheduleCompleteMorph({ fillLastSegment = true, instant = false, delay = PAGE_READY_DELAY_MS } = {}) {
    if (this._unloaded || this._completeHidden || this.data.step !== 3) return;
    const token = this._completeMorphToken = (this._completeMorphToken || 0) + 1;
    this.cancelCompleteMorphFrame();
    if (!instant) this._completeMorphFinished = false;

    const fallback = () => {
      if (this._unloaded || this.data.step !== 3 || this._completeMorphToken !== token) return;
      this._completeMorphFinished = true;
      this.setData({ completeMorphActive: true });
      this.revealCompleteCopy();
    };

    const run = (attempt = 0) => {
      if (this._unloaded || this.data.step !== 3 || this._completeMorphToken !== token) return;
      const createQuery = typeof this.createSelectorQuery === 'function'
        ? () => this.createSelectorQuery()
        : typeof wx.createSelectorQuery === 'function'
          ? () => wx.createSelectorQuery()
          : null;
      if (!createQuery) {
        fallback();
        return;
      }

      const query = createQuery();
      query.select('.ob-page').boundingClientRect();
      query.selectAll('.ob-progress-seg').boundingClientRect();
      const canvasRef = query.select('#ob-complete-canvas');
      if (!canvasRef || typeof canvasRef.fields !== 'function') {
        fallback();
        return;
      }
      canvasRef.fields({ node: true, size: true });

      query.exec(([pageRect, segRects, canvasField] = []) => {
        if (this._unloaded || this.data.step !== 3 || this._completeMorphToken !== token) return;
        const canvas = canvasField?.node;
        const canvasWidth = canvasField?.width || pageRect?.width || 0;
        const canvasHeight = canvasField?.height || this.data.completeCanvasHeight || 180;
        if (!canvas || !canvasWidth || !canvasHeight || !Array.isArray(segRects) || segRects.length !== 4) {
          if (attempt < 5) {
            this._completeMorphTimer = setTimeout(() => run(attempt + 1), 45);
            return;
          }
          fallback();
          return;
        }

        let dpr = 2;
        try { dpr = Math.min(wx.getWindowInfo?.()?.pixelRatio || dpr, 3); } catch (_) { /* 沿用高清倍率。 */ }
        canvas.width = Math.round(canvasWidth * dpr);
        canvas.height = Math.round(canvasHeight * dpr);

        let ctx;
        try { ctx = canvas.getContext('2d'); } catch (_) { ctx = null; }
        if (!ctx) {
          fallback();
          return;
        }
        ctx.scale(dpr, dpr);

        this._completeCanvas = canvas;
        this._completeCtx = ctx;
        this._completeCanvasSize = { width: canvasWidth, height: canvasHeight };

        const originLeft = pageRect?.left || 0;
        const originTop = pageRect?.top || 0;
        const segments = segRects.map(seg => ({
          left: seg.left - originLeft,
          right: seg.right - originLeft,
          width: seg.width,
          y: seg.top - originTop + seg.height / 2,
          height: seg.height,
        }));
        // 围成的圆位于顶部正中，直径与推荐关注头像（88rpx）一致，上缘紧贴进度条水平线。
        const avatarDiameterPx = (AVATAR_DIAMETER_RPX * canvasWidth) / 750;
        const target = {
          cx: (segments[0].left + segments[3].right) / 2,
          radius: avatarDiameterPx / 2,
        };
        const layout = {
          segments,
          target,
          viewport: { width: canvasWidth, height: canvasHeight },
        };
        this._completeMorphLayout = layout;

        const totalDuration = getTotalDuration({ fillLastSegment });
        if (instant || typeof canvas.requestAnimationFrame !== 'function') {
          drawCompleteMorphFrame(ctx, layout, totalDuration, { fillLastSegment });
          this._completeMorphFinished = true;
          this.setData({
            completeCanvasVisible: true,
            completeMorphActive: true,
          });
          this.revealCompleteCopy();
          return;
        }

        drawCompleteMorphFrame(ctx, layout, 0, { fillLastSegment });
        this.setData({
          completeCanvasVisible: true,
          completeMorphActive: true,
        }, () => {
          if (this._unloaded || this.data.step !== 3 || this._completeMorphToken !== token) return;
          const startAt = Date.now();
          let copyShown = false;
          const tick = () => {
            if (this._unloaded || this.data.step !== 3 || this._completeMorphToken !== token) return;
            this._completeFrame = undefined;
            const elapsed = Math.max(0, Date.now() - startAt);
            const frame = drawCompleteMorphFrame(ctx, layout, elapsed, { fillLastSegment });
            if (frame.copyReady && !copyShown) {
              copyShown = true;
              this.revealCompleteCopy();
            }
            if (elapsed >= totalDuration) {
              this._completeMorphFinished = true;
              if (!copyShown) {
                copyShown = true;
                this.revealCompleteCopy();
              }
              this.maybePlayCompleteSweep();
              return;
            }
            this._completeFrame = canvas.requestAnimationFrame(tick);
          };
          this._completeFrame = canvas.requestAnimationFrame(tick);
        });
      });
    };

    if (delay > 0) {
      this._completeMorphTimer = setTimeout(() => run(0), delay);
    } else {
      run(0);
    }
  },

  revealCompleteCopy() {
    if (this.data.completeCopyVisible) {
      if (!this._completeCopySettled && this.completeSweepEligible()) this.scheduleCompleteCopyFallback();
      this.maybePlayCompleteSweep();
      return;
    }
    const phase = this.data.celebrationPhase;
    this.setData({ completeCopyVisible: true }, () => {
      if (!this.completeSweepEligible() || this.data.celebrationPhase !== phase || this._completeCopySettled) return;
      this.scheduleCompleteCopyFallback();
    });
  },

  scheduleCompleteCopyFallback() {
    clearTimeout(this._completeCopyTimer);
    this._completeCopyTimer = setTimeout(() => this.onCompleteCopyAnimationEnd(), COMPLETE_COPY_REVEAL_MS + 32);
  },

  onCompleteCopyAnimationEnd(event) {
    if (!this.completeSweepEligible() || !this.data.completeCopyVisible) return;
    const animation = event?.detail?.animationName;
    if (animation && animation !== `ob-rise-in-${this.data.celebrationPhase}`) return;
    clearTimeout(this._completeCopyTimer);
    this._completeCopySettled = true;
    this.maybePlayCompleteSweep();
  },

  completeSweepEligible() {
    return this.data.step === 3 && !this._unloaded && !this._completeHidden
      && !this.data.submitting && !this.data.finishing && !this._completeSweepPlayed;
  },

  maybePlayCompleteSweep() {
    if (!this.completeSweepEligible() || !this._completeCopySettled || !this._completeMorphFinished) return;
    this._completeSweepPlayed = true;
    if (typeof wx.createOffscreenCanvas !== 'function') {
      this.revealCompleteSwipe();
      return;
    }
    const token = this._completeSweepToken;
    const current = () => !this._unloaded && this.data.step === 3 && token === this._completeSweepToken;
    this.setData({ completeSweepMounted: true }, () => {
      if (!current()) return;
      const stop = playCompleteSweep(this, wx, this._completeMorphLayout, mode => {
        if (current()) this.setData({ completeSweepMode: mode });
      }, () => {
        if (current()) this.revealCompleteSwipe();
      });
      if (current()) this._stopCompleteSweep = stop;
    });
  },

  stopCompleteSweep() {
    this.clearCompleteSweep();
    if (!this._unloaded && this.data.completeSweepMounted) {
      this.setData({ completeSweepMounted: false, completeSweepMode: '' });
    }
  },

  clearCompleteSweep() {
    this._completeSweepToken = (this._completeSweepToken || 0) + 1;
    this._stopCompleteSweep?.();
    this._stopCompleteSweep = null;
  },

  revealCompleteSwipe() {
    if (this._unloaded || this._completeHidden || this.data.step !== 3 || this.data.completeSwipeReady) return;
    this.clearCompleteSweep();
    this.setData({ completeSweepMounted: false, completeSweepMode: '', completeSwipeReady: true });
  },

  onCompleteTouchStart(event) {
    this.onCompleteTouchCancel();
    if (!this.data.completeSwipeReady || this.data.step !== 3 || this._transitionLocked
      || this._completeHidden || this._unloaded || this.data.submitting || this.data.finishing
      || event.touches?.length !== 1) return;
    const { identifier, clientX, clientY } = event.touches[0];
    this._completeSwipeStart = { identifier, clientX, clientY };
  },

  onCompleteTouchEnd(event) {
    const start = this._completeSwipeStart;
    this.onCompleteTouchCancel();
    if (!start || event.touches?.length) return;
    const end = event.changedTouches?.find(touch => touch.identifier === start.identifier);
    if (!end) return;
    const up = start.clientY - end.clientY;
    const sideways = Math.abs(start.clientX - end.clientX);
    if (up >= COMPLETE_SWIPE_MIN_PX && up > sideways * 1.25) return this.finishOnboarding();
  },

  onCompleteTouchCancel() {
    this._completeSwipeStart = null;
  },

  lockTransition() {
    this._transitionLocked = true;
    clearTimeout(this._stepLockTimer);
    this._stepLockTimer = setTimeout(() => {
      this._transitionLocked = false;
    }, STEP_TRANSITION_LOCK_MS);
  },

  dismissKeyboard() {
    if (this.data.keyboardHeight || this.data.nicknameFocused) {
      this.onNicknameTouch();
      this.setData({ keyboardHeight: 0, nicknameFocused: false });
      if (typeof wx.hideKeyboard === 'function') wx.hideKeyboard();
    }
  },

  startWelcomeExit() {
    if (
      this._unloaded ||
      this._returningToLogin ||
      this._transitionLocked ||
      this.data.finishing ||
      this.data.submitting ||
      this.data.step !== WELCOME_STEP_INDEX ||
      this.data.welcomeExiting
    ) return;
    clearTimeout(this._welcomeRevealTimer);
    clearTimeout(this._welcomeExitTimer);
    this.setData({ welcomeExiting: true });
    this._welcomeExitTimer = setTimeout(() => {
      this._welcomeExitTimer = null;
      if (this._unloaded || this.data.step !== WELCOME_STEP_INDEX) return;
      this.goToStep(0, { fromWelcomeExit: true });
    }, WELCOME_EXIT_MS);
  },

  goToStep(target, { fromWelcomeExit = false } = {}) {
    if (
      this._unloaded ||
      this._returningToLogin ||
      this._transitionLocked ||
      this.data.finishing ||
      this.data.submitting ||
      (this.data.welcomeExiting && !fromWelcomeExit)
    ) return;
    if (target === this.data.step) return;

    if (this.data.step === 1) this._openingFollow = null;
    this.lockTransition();
    this.dismissKeyboard();

    const patch = {
      step: target,
      displayNickname: this.data.nickname.trim() || '新同学',
      interestError: '',
      followError: false,
      completeSwipeReady: false,
    };

    clearTimeout(this._welcomeRevealTimer);
    clearTimeout(this._welcomeExitTimer);
    this._welcomeExitTimer = null;
    if (this.data.welcomeExiting) {
      patch.welcomeExiting = false;
      patch.welcomeRevealActive = false;
    }
    if (target === WELCOME_STEP_INDEX) {
      patch.welcomeExiting = false;
      patch.welcomeRevealActive = false;
    }

    clearTimeout(this._profileRevealTimer);
    const leavingProfile = this.data.step === 0 && target !== 0;
    if (leavingProfile || target === 0) {
      clearTimeout(this._profileExitTimer);
      patch.profileLeaving = leavingProfile;
    }
    if (target === 0) {
      patch.profileRevealActive = false;
    }

    clearTimeout(this._interestRevealTimer);
    // 退场内容跟随面板淡出，只有重新进入时才重置入场状态。
    const leavingInterests = this.data.step === 1 && target !== 1;
    if (leavingInterests || target === 1) {
      clearTimeout(this._interestExitTimer);
      patch.interestLeaving = leavingInterests;
    }
    if (target === 1) {
      patch.interestRevealActive = false;
    }

    clearTimeout(this._followRevealTimer);
    this._followRevealTimer = null;
    if (this.data.step === 3) {
      this.onCompleteTouchCancel();
      clearTimeout(this._completeCopyTimer);
      this.stopCompleteSweep();
      this.stopCompleteMorph({ resetState: false });
    }
    if (target === 2) {
      this.data.recommendations.forEach((item, index) => {
        const match = describeRecommendationMatch(item.accountId, this.data.selectedInterests);
        if (match && match.matchTag !== item.matchTag) patch[`recommendations[${index}].matchTag`] = match.matchTag;
      });
      patch.followRevealActive = false;
    }

    if (target === 3) {
      clearTimeout(this._completeCopyTimer);
      this._completeCopySettled = false;
      this._completeSweepPlayed = false;
      patch.celebrationActive = true;
      patch.celebrationPhase = this.data.celebrationPhase === 'a' ? 'b' : 'a';
      patch.completeCanvasVisible = false;
      patch.completeMorphActive = false;
      patch.completeCopyVisible = false;
    } else {
      if (this.data.celebrationActive) patch.celebrationActive = false;
      if (this.data.completeCanvasVisible) patch.completeCanvasVisible = false;
      if (this.data.completeMorphActive) patch.completeMorphActive = false;
      if (this.data.completeCopyVisible) patch.completeCopyVisible = false;
    }

    this.setData(patch, () => {
      if (target === WELCOME_STEP_INDEX && !this._unloaded) this.scheduleWelcomeReveal();
      if (target === 0 && !this._unloaded) this.scheduleProfileReveal(STEP_REVEAL_DELAY_MS);
      if (target === 1 && !this._unloaded) this.scheduleInterestReveal();
      if (target === 2 && !this._unloaded) this.scheduleFollowReveal(STEP_REVEAL_DELAY_MS);
      if (leavingProfile && !this._unloaded && this.data.profileLeaving) {
        this._profileExitTimer = setTimeout(() => {
          if (!this._unloaded) this.setData({ profileLeaving: false });
        }, STEP_SLIDE_MS);
      }
      if (leavingInterests && !this._unloaded && this.data.interestLeaving) {
        this._interestExitTimer = setTimeout(() => {
          if (!this._unloaded) this.setData({ interestLeaving: false });
        }, STEP_SLIDE_MS);
      }
      if (target === 3 && !this._unloaded) {
        this.scheduleCompleteMorph({ fillLastSegment: true });
        this.confirmCompletedLogin();
      }
    });
  },

  openPageMenu() {
    const { ready, settings, step, finishing, submitting, avatarChoosing, welcomeExiting } = this.data;
    if (!ready || settings || !this._menuGeometry || step === WELCOME_STEP_INDEX || step === 3 || finishing || submitting || avatarChoosing || welcomeExiting ||
        this._interestEditor || this._transitionLocked || this._returningToLogin || this._unloaded || this._completeHidden) return;
    this._openingFollow = null;
    this.closeGenderSelect();
    this.dismissKeyboard();
    const settingsMotion = this._menuGeometry.open;
    this._menuStart = Date.now();
    this.setData({ settings: true, settingsClosing: false, settingsMotion });
  },

  stopMenuScroll() {},

  pageMenuAnimation(event) {
    if (event.target.id !== 'ob-menu-motion' || !this.data.settings || this._unloaded) return;
    if (event.type === 'animationstart') {
      if (event.detail.animationName === 'ob-unfold' && !this.data.settingsClosing) this._menuStart = Date.now();
    } else if (event.detail.animationName === 'ob-merge' && this.data.settingsClosing) {
      this.finishPageMenu();
    }
  },

  dismissPageMenu() {
    if (!this.data.settings || this.data.settingsClosing || this._unloaded) return;
    const elapsed = Date.now() - this._menuStart;
    this.setData({
      settingsClosing: true, settingsInterrupted: elapsed < 300,
      settingsMotion: this._menuGeometry.close(elapsed),
    });
    const timer = this._menuTimer = setTimeout(() => {
      if (this._menuTimer === timer && !this._unloaded) this.finishPageMenu();
    }, pageMenu.DURATION + 80);
  },

  finishPageMenu() {
    clearTimeout(this._menuTimer);
    this._menuTimer = null;
    if (this.data.settings) this.setData({ settings: false, settingsClosing: false, settingsMotion: this._menuGeometry.idle });
  },

  menuActionAvailable() {
    return this.data.settings && !this.data.settingsClosing && !this._unloaded && !this._returningToLogin &&
      !this.data.submitting && !this.data.finishing && !this._completeHidden;
  },

  clearCurrentStep() {
    if (!this.menuActionAvailable() || this.data.step < 0) return;
    this.dismissPageMenu();
    if (this.data.step === 0) {
      this._avatarPath = '';
      this.setData({
        ...(!this.data.profileFixed && { avatar: this._initialAvatar || DEFAULT_AVATAR,
          nickname: '', nicknameLength: 0, displayNickname: '新同学' }),
        nicknameError: '', nicknameErrorText: '', gender: '', genderError: '', fieldErrorPhase: '',
      });
    } else if (this.data.step === 1) {
      this.setData({ selectedInterests: [], selectedInterestMap: {}, selectedInterestCount: 0,
        interestError: '', interestErrorPhase: '' });
    } else if (this.data.step === 2) {
      // Only undo choices made during onboarding. Existing follows are real relationships.
      const followedIds = this._initialFollowedIds || [];
      const patch = { followedIds, followedCount: followedIds.length, followError: false, followErrorPhase: '', followMotionTokens: {} };
      this.data.recommendations.forEach((item, index) => {
        const followed = followedIds.includes(item.accountId);
        if (item.followed !== followed) patch[`recommendations[${index}].followed`] = followed;
      });
      this.setData(patch);
    }
  },

  menuReturnToLogin() {
    if (!this.menuActionAvailable()) return;
    this.returnToLogin(true);
  },

  onBackTap() {
    if (this.data.settings) return this.dismissPageMenu();
    if (this._interestEditor) {
      if (!this.data.submitting) this.leaveInterestEditor();
      return;
    }
    if (this._unloaded || this._returningToLogin || this.data.step === 3 || this.data.finishing ||
      this._transitionLocked || this.data.welcomeExiting || this.data.avatarChoosing) return;
    if (this.data.submitting) {
      if (!this._completionAttempt) return;
      this._completionAttempt = null;
      this.setData({ submitting: false });
    }
    this.dismissKeyboard();
    if (this.data.step > WELCOME_STEP_INDEX) {
      return this.goToStep(this.data.step - 1);
    }
    return this.returnToLogin();
  },

  leavePreview() {
    wx.navigateBack({ fail: () => wx.redirectTo({ url: '/pages/settings/index' }) });
  },

  returnToLogin(fromMenu = false) {
    if (this._preview && !fromMenu) return this.leavePreview();
    if (this._returningToLogin || this._unloaded) return;
    this._returningToLogin = true;
    this.dismissKeyboard();
    this._adapter?.cancel();
    const pages = getCurrentPages();
    if (pages[pages.length - 2]?.route === 'pages/login/index') {
      wx.navigateBack({ fail: () => { this._returningToLogin = false; } });
    } else {
      wx.redirectTo({ url: '/pages/login/index', fail: () => { this._returningToLogin = false; } });
    }
  },

  onPrimaryAction() {
    if (this.data.settings || !this.data.ready || this._unloaded || this._returningToLogin || this._transitionLocked || this.data.finishing || this.data.submitting || this.data.welcomeExiting) return;
    if (this._interestEditor) return this.saveProfileInterests();
    if (!this._adapter.isCurrent()) return this.returnToLogin();
    if (this.data.step === WELCOME_STEP_INDEX) {
      return this.startWelcomeExit();
    }
    if (this.data.step === 0) {
      if (this.data.avatarChoosing) return;
      const profile = this.validateProfile();
      if (!profile) return;
      if (profile.nickname !== this.data.nickname) {
        this.setData({ nickname: profile.nickname, nicknameLength: profile.nicknameLength });
      }
      return this.goToStep(1);
    }
    if (this.data.step === 1) {
      if (!this.validateInterestCount()) return;
      return this.openFollowStep();
    }
    if (this.data.step === 2) {
      if (this.data.followedCount < MIN_FOLLOW_COUNT) {
        this.setData({
          followError: true,
          followErrorPhase: this.data.followErrorPhase === 'a' ? 'b' : 'a',
        });
        return;
      }
      return this.completeLogin();
    }
  },

  // --- 第一步：个人资料 ---
  validateProfile() {
    const nickname = validateNickname(this.data.nickname);
    const gender = normalizeGender(this.data.gender);
    const valid = nickname.ok && !!gender;
    this.setData({
      nicknameError: nickname.message,
      nicknameErrorText: nickname.message || this.data.nicknameErrorText,
      genderError: gender ? '' : GENDER_REQUIRED_MESSAGE,
      fieldErrorPhase: valid ? '' : this.data.fieldErrorPhase === 'a' ? 'b' : 'a',
    });
    if (nickname.ok && !gender) this.dismissKeyboard();
    if (!valid) return null;
    return { nickname: nickname.value, nicknameLength: nickname.length, gender };
  },

  async chooseAvatar() {
    if (this._unloaded || this.data.step !== 0 || this.data.profileFixed || this.data.avatarChoosing
      || !this._adapter?.isCurrent()) return;
    this.dismissKeyboard();
    this.setData({ avatarChoosing: true });
    try {
      const selected = await wxCall('chooseMedia', {
        count: 1,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        sizeType: ['original'],
      });
      if (this._unloaded) return;
      let filePath = selected?.tempFiles?.[0]?.tempFilePath;
      if (!filePath) return;

      const canCrop = typeof wx.cropImage === 'function' && (typeof wx.canIUse !== 'function' || wx.canIUse('cropImage'));
      if (canCrop) {
        try {
          const info = await wxCall('getImageInfo', { src: filePath });
          if (this._unloaded) return;
          if (info && info.width !== info.height) {
            const cropped = await wxCall('cropImage', { src: filePath, cropScale: '1:1' });
            if (this._unloaded) return;
            if (cropped?.tempFilePath) filePath = cropped.tempFilePath;
          }
        } catch (error) {
          if (/cancel/i.test(error?.errMsg || error?.message || '')) return;
        }
      }

      if (this._unloaded) return;
      filePath = await exportAvatar(this, filePath);
      if (this._unloaded || !this._adapter.isCurrent()) return;
      this._avatarPath = filePath;
      this.setData({ avatar: filePath });
    } catch (error) {
      if (!this._unloaded && !/cancel/i.test(error?.errMsg || error?.message || '')) {
        getApp().showGlassToast({ title: '头像选择失败，请重试' });
      }
    } finally {
      if (!this._unloaded) this.setData({ avatarChoosing: false });
    }
  },

  onAvatarError(event) {
    const source = event?.currentTarget?.dataset?.source;
    if (source === this.data.avatar && source !== DEFAULT_AVATAR) {
      if (this._avatarPath === source) {
        this._avatarPath = '';
        getApp().showGlassToast({ title: '头像读取失败，请重新选择' });
      }
      this.setData({ avatar: DEFAULT_AVATAR });
    }
  },

  onNicknameInput(event) {
    if (this.data.profileFixed) return this.data.nickname;
    const raw = typeof event?.detail?.value === 'string' ? event.detail.value : '';
    const chars = Array.from(raw);
    const trimmedOver = chars.length > NICKNAME_MAX_LENGTH;
    const value = trimmedOver ? chars.slice(0, NICKNAME_MAX_LENGTH).join('') : raw;
    const length = Math.min(chars.length, NICKNAME_MAX_LENGTH);
    const nicknameError = (value.trim() || this.data.nicknameError) ? validateNickname(value).message : '';
    this.setData({
      nickname: value,
      nicknameLength: length,
      nicknameError,
      nicknameErrorText: nicknameError || this.data.nicknameErrorText,
      displayNickname: value.trim() || '新同学',
    });
    return value;
  },

  clearNickname() {
    if (this._unloaded || this.data.step !== 0 || this.data.profileFixed || this.data.finishing || this.data.submitting || !this.data.nickname) return;
    this.setData({ nickname: '', nicknameLength: 0, nicknameError: '', displayNickname: '新同学' });
  },

  onNicknameTouch() {
    this._nicknameResizeUntil = Date.now() + KEYBOARD_RESIZE_GRACE_MS;
  },

  onNicknameFocus() {
    this.onNicknameTouch();
    if (!this.data.nicknameFocused) this.setData({ nicknameFocused: true });
  },

  onNicknameBlur() {
    this.onNicknameTouch();
    if (this.data.nicknameFocused) this.setData({ nicknameFocused: false });
  },

  onKeyboardHeightChange(event) {
    if (this._unloaded || this.data.step !== 0) return;
    const height = Number(event?.detail?.height);
    if (!Number.isFinite(height) || height < 0 || height === this.data.keyboardHeight) return;
    this.onNicknameTouch();
    this.setData({ keyboardHeight: height });
  },

  selectGender(event) {
    const key = normalizeGender(event?.detail?.value);
    if (!key || this._unloaded || this.data.step !== 0 || this.data.finishing || this.data.submitting) return;
    if (this.data.gender === key && !this.data.genderError) return;
    this.setData({ gender: key, genderError: '' });
  },

  closeGenderSelect() {
    this.selectComponent?.('#ob-gender-select')?.close();
  },

  onProfileScroll(event) {
    this.selectComponent?.('#ob-gender-select')?.anchorScrolled(event?.detail?.scrollTop);
  },

  // --- 第二步：兴趣选择 ---
  showInterestError(message) {
    this.setData({ interestError: message, interestErrorPhase: this.data.interestErrorPhase === 'a' ? 'b' : 'a' });
  },

  validateInterestCount() {
    const message = interestSelectionError(this.data.selectedInterestCount);
    if (message) this.showInterestError(message);
    return !message;
  },

  toggleInterest(event) {
    const id = event?.detail?.id;
    if (!id || this.data.step !== 1 || this.data.submitting || this._unloaded) return;
    const selected = Boolean(this.data.selectedInterestMap[id]);
    if (!selected && this.data.selectedInterestCount >= MAX_INTEREST_COUNT) {
      this.showInterestError(INTEREST_LIMIT_MESSAGE);
      return;
    }
    const nextList = selected
      ? this.data.selectedInterests.filter(item => item !== id)
      : normalizeInterestIds([...this.data.selectedInterests, id]);
    this.setData({
      selectedInterests: nextList,
      [`selectedInterestMap.${id}`]: !selected,
      selectedInterestCount: nextList.length,
      interestError: interestSelectionError(nextList.length) ? this.data.interestError : '',
    });
  },

  isInterestEditorCurrent() {
    const editor = this._interestEditor;
    return !this._unloaded && editor && users.getSessionVersion() === editor.session &&
      users.getCachedUser()?._id === editor.owner;
  },

  leaveInterestEditor() {
    if (this._leavingInterestEditor) return;
    this._leavingInterestEditor = true;
    wx.navigateBack({ fail: () => openTab({
      url: '/pages/home/index', fail: () => {
        this._leavingInterestEditor = false;
        if (!this._unloaded) this.setData({ submitting: false });
      },
    }) });
  },

  saveProfileInterests() {
    if (this._leavingInterestEditor) return;
    if (!this.isInterestEditorCurrent()) return this.leaveInterestEditor();
    if (!this.validateInterestCount()) return;
    const editor = this._interestEditor;
    this.setData({ submitting: true, interestError: '' });
    const id = publishQueue.enqueueProfileSave({
      userId: editor.owner,
      sessionVersion: editor.session,
      profile: { interests: [...this.data.selectedInterests] },
      onSaved: () => {
        if (!this.isInterestEditorCurrent()) return;
        editor.saved = true;
        if (!this._completeHidden) this.leaveInterestEditor();
      },
      onSaveError: error => {
        if (!this.isInterestEditorCurrent()) return;
        this.setData({ submitting: false });
        if (!this._completeHidden) getApp().showGlassToast({ title: error?.message || '兴趣保存失败，请重试' });
      },
    });
    if (!id) {
      this.setData({ submitting: false });
      getApp().showGlassToast({ title: '请等待当前任务完成' });
    }
  },

  // --- 第三步：推荐关注 ---
  prefetchRecommendations() {
    if (this._recommendationsRequest) return this._recommendationsRequest;
    const request = this._adapter.loadRecommendations().then(recommendations => {
      if (this._unloaded || this._returningToLogin || !this._adapter.isCurrent()) return null;
      const followedIds = recommendations.filter(item => item.followed).map(item => item.accountId);
      this._initialFollowedIds = this._preview ? [] : followedIds.slice();
      this.setData({ recommendations, followedIds, followedCount: followedIds.length });
      return recommendations;
    }, () => null).finally(() => {
      if (this._recommendationsRequest === request) this._recommendationsRequest = null;
    });
    this._recommendationsRequest = request;
    return request;
  },

  async openFollowStep() {
    if (this._openingFollow) return;
    const opening = this._openingFollow = {};
    try {
      const recommendations = this.data.recommendations.length ? this.data.recommendations : await this.prefetchRecommendations();
      if (this._openingFollow !== opening || this._unloaded || this._returningToLogin || this.data.step !== 1
        || interestSelectionError(this.data.selectedInterestCount)) return;
      if (!this._adapter.isCurrent()) return this.returnToLogin();
      if (!recommendations) return getApp().showGlassToast({ title: '推荐暂时无法获取，请重试' });
      return this.goToStep(2);
    } finally {
      if (this._openingFollow === opening) this._openingFollow = null;
    }
  },

  toggleFollow(event) {
    const accountId = event?.currentTarget?.dataset?.id;
    if (!accountId || this._unloaded || this._returningToLogin || this.data.step !== 2 || this.data.submitting || this.data.finishing) return;
    const index = this.data.recommendations.findIndex(item => item.accountId === accountId);
    if (index < 0) return;
    const following = !this.data.recommendations[index].followed;
    const followedIds = following ? [...this.data.followedIds, accountId] : this.data.followedIds.filter(id => id !== accountId);
    const token = (Math.abs(this.data.followMotionTokens[accountId] || 0) + 1) * (following ? 1 : -1);
    this.setData({
      [`recommendations[${index}].followed`]: following,
      followMotionTokens: { ...this.data.followMotionTokens, [accountId]: token },
      followedIds,
      followedCount: followedIds.length,
      followError: this.data.followError && followedIds.length < MIN_FOLLOW_COUNT,
    });
  },

  async completeLogin() {
    if (this._preview) return this.goToStep(3);
    const attempt = this._completionAttempt = {};
    this.setData({ submitting: true });
    const active = () => this._completionAttempt === attempt && this.data.step === 2
      && !this._unloaded && !this._returningToLogin && !this._completeHidden;
    try {
      const result = await this._adapter.completeOnboarding({
        profile: { nickname: this.data.nickname, gender: this.data.gender, avatarPath: this._avatarPath },
        interests: this.data.selectedInterests,
        followedIds: this.data.followedIds,
        isActive: active,
      });
      if (!active()) return;
      this._loginToConfirm = result;
      this.setData({ submitting: false });
      this.goToStep(3);
    } catch (error) {
      if (!active()) return;
      if (!this._adapter.isCurrent()) return this.returnToLogin();
      getApp().showGlassToast({ title: error.message || '操作失败，请重试' });
    } finally {
      if (this._completionAttempt === attempt) {
        this._completionAttempt = null;
        if (!this._unloaded && !this._returningToLogin && this.data.submitting) this.setData({ submitting: false });
      }
    }
  },

  confirmCompletedLogin() {
    const result = this._loginToConfirm;
    if (!result || this._unloaded || this._completeHidden || this.data.step !== 3) return Promise.resolve(false);
    if (this._confirmingLogin) return this._confirmingLogin;
    const request = this._adapter.commit(result).then(user => {
      if (this._unloaded) return false;
      this._loginToConfirm = null;
      this.getOpenerEventChannel?.()?.emit('onboardingLoginSuccess', user);
      return true;
    }).catch(error => {
      if (!this._unloaded && !this._completeHidden) {
        if (!this._adapter.isCurrent()) this.returnToLogin();
        else getApp().showGlassToast({ title: error.message || '登录暂未完成，请重新上滑' });
      }
      return false;
    }).finally(() => {
      if (this._confirmingLogin === request) this._confirmingLogin = null;
    });
    this._confirmingLogin = request;
    return request;
  },

  // --- 第四步：完成入驻 ---
  async finishOnboarding() {
    if (!this.data.completeSwipeReady || this._unloaded || this._completeHidden || this._transitionLocked
      || this.data.step !== 3 || this.data.submitting || this.data.finishing) return;
    if (!this._adapter.isCurrent()) return this.returnToLogin();
    if (this._loginToConfirm && !await this.confirmCompletedLogin()) return;
    if (!this._unloaded && !this._completeHidden && !this.data.finishing) this.startHomeTransition();
  },

  startHomeTransition() {
    this._completeNavigationPending = true;
    this.setData({ submitting: false, finishing: true });
    this._finishTimer = setTimeout(() => this.exitCompletedOnboarding(), COMPLETE_EXIT_MS);
  },

  exitCompletedOnboarding() {
    if (this._unloaded || this._completeHidden || !this._completeNavigationPending) return;
    clearTimeout(this._finishTimer);
    this._completeNavigationPending = false;
    if (this._preview) return this.leavePreview();
    openTab({
      url: '/pages/home/index',
      fail: () => {
        if (this._unloaded) return;
        this.setData({ finishing: false });
        getApp().showGlassToast({ title: '进入首页失败，请重新上滑' });
      },
    });
  },
});
