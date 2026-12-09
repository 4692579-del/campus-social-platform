function showAppToast(options) {
  const app = typeof getApp === 'function' ? getApp() : null;
  if (app && typeof app.showGlassToast === 'function') return app.showGlassToast(options);
  if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') return wx.showToast(options);
}

const { openTab } = require('../../../../shell/navigation');
const { MedalGLRenderer } = require('./medal-gl');
const userService = require('../../../../services/user');

const MEDALS = [
  { id: '01', name: '初遇萃', desc: '首次注册', icon: '/packages/medal-wall/images/01.png' },
  { id: '02', name: '校园之星', desc: '完成学校认证', icon: '/packages/medal-wall/images/02.png' },
  { id: '03', name: '妙语连珠', desc: '累计评论100次', icon: '/packages/medal-wall/images/03.png' },
  { id: '04', name: '万众瞩目', desc: '累计获赞1000次', icon: '/packages/medal-wall/images/04.png' },
  { id: '05', name: '持之以恒', desc: '连续活跃30天', icon: '/packages/medal-wall/images/05.png' },
  { id: '06', name: '乐于助人', desc: '完成10次互助', icon: '/packages/medal-wall/images/06.png' },
  { id: '07', name: '交易达人', desc: '完成20次交易', icon: '/packages/medal-wall/images/07.png' },
  { id: '08', name: '闪耀之星', desc: '加入荟萃计划', icon: '/packages/medal-wall/images/08.png' },
  { id: '09', name: '一周年', desc: '加入萃满一年', icon: '/packages/medal-wall/images/09.png' },
  { id: '10', name: '初露锋芒', desc: '发布第一条动态', icon: '/packages/medal-wall/images/10.png' },
  { id: '11', name: '人气之星', desc: '累计获得100位粉丝', icon: '/packages/medal-wall/images/11.png' },
  { id: '12', name: '志趣相投', desc: '与10位用户互相关注', icon: '/packages/medal-wall/images/12.png' },
  { id: '13', name: '灵感无限', desc: '累计发布100条动态', icon: '/packages/medal-wall/images/13.png' },
  { id: '14', name: '火遍校园', desc: '单条动态获得500赞', icon: '/packages/medal-wall/images/14.png' },
  { id: '15', name: '慧眼识珠', desc: '累计收藏100条动态', icon: '/packages/medal-wall/images/15.png' },
  { id: '16', name: '校园守护者', desc: '累计5次有效举报', icon: '/packages/medal-wall/images/16.png' },
  { id: '17', name: '夜行者', desc: '累计10天深夜活跃', icon: '/packages/medal-wall/images/17.png' },
  { id: '18', name: '萃不可挡', desc: '累计解锁15枚其他勋章', icon: '/packages/medal-wall/images/18.png' },
];

const MEDAL_INDEX_MAP = new Map(MEDALS.map((m, idx) => [m.id, idx]));

function partitionMedals(unlockedIds, equippedIds) {
  const unlockedSet = new Set(Array.isArray(unlockedIds) ? unlockedIds : []);
  const equippedSet = new Set(Array.isArray(equippedIds) ? equippedIds : []);
  const unlockedMedals = [];
  const lockedMedals = [];
  for (const item of MEDALS) {
    const unlocked = unlockedSet.has(item.id);
    const equipped = unlocked && equippedSet.has(item.id);
    const enriched = { ...item, unlocked, equipped };
    if (unlocked) unlockedMedals.push(enriched);
    else lockedMedals.push(enriched);
  }
  return { unlockedMedals, lockedMedals };
}

Page({
  data: {
    admitted: false,
    navTop: 28,
    navButtonHeight: 32,
    navHeight: 72,
    isVisitor: false,
    accountId: '',
    title: '我的全部勋章',
    loading: true,
    hasLoaded: false,
    loadError: '',
    unlockedIds: [],
    equippedIds: [],
    unlockedMedals: [],
    lockedMedals: MEDALS.map(m => ({ ...m, unlocked: false, equipped: false })),
    activeMedal: null,
    showcasePhase: 'idle',
    landingReveal: false,
    hasDragged: false,
  },

  onLoad(options = {}) {
    const viewer = userService.getCachedUser();
    if (!viewer) return;
    const rawAccountId = typeof options.accountId === 'string' ? options.accountId : '';
    const isVisitor = Boolean(options.visitor === '1' || (rawAccountId && rawAccountId !== viewer.accountId));
    if (isVisitor && !/^[1-9][0-9]{7}$/.test(rawAccountId)) return;
    const accountId = isVisitor ? rawAccountId : '';
    this._viewerId = viewer._id;

    const next = {
      admitted: true,
      isVisitor,
      accountId,
      title: isVisitor ? 'TA的全部勋章' : '我的全部勋章',
    };
    try {
      const info = wx.getWindowInfo();
      const capsule = wx.getMenuButtonBoundingClientRect();
      const status = info.statusBarHeight || 0;
      const valid = capsule && capsule.height > 0 && capsule.top >= status;
      const navTop = valid ? capsule.top : status + 8;
      const navButtonHeight = valid ? capsule.height : 32;
      next.navTop = navTop;
      next.navButtonHeight = navButtonHeight;
      next.navHeight = navTop + navButtonHeight + 8;
      this._windowWidth = info.windowWidth || 375;
      this._windowHeight = info.windowHeight || 667;
      this._dpr = info.pixelRatio || 2;
    } catch (error) {
      this._windowWidth = 375;
      this._windowHeight = 667;
      this._dpr = 2;
    }

    const cached = userService.getCachedMedals(accountId);
    if (cached) {
      const parts = partitionMedals(cached.unlockedIds, cached.equippedIds);
      Object.assign(next, {
        loading: false,
        hasLoaded: true,
        unlockedIds: cached.unlockedIds,
        equippedIds: cached.equippedIds,
        ...parts,
      });
    }
    this.setData(next);
  },

  onShow() {
    this._visible = true;
    return this.refreshMedals();
  },

  onHide() {
    this._visible = false;
  },

  onUnload() {
    this._unloaded = true;
    this._openToken = (this._openToken || 0) + 1;
    this.clearCloseTimers();
    this.destroyRenderer();
  },

  clearCloseTimers() {
    if (this._landingTimer) { clearTimeout(this._landingTimer); this._landingTimer = null; }
    if (this._unmountTimer) { clearTimeout(this._unmountTimer); this._unmountTimer = null; }
  },

  destroyRenderer() {
    if (this._renderer) {
      this._renderer.destroy();
      this._renderer = null;
    }
  },

  noop() {},

  applyMedalState(unlockedIds, equippedIds) {
    if (this.data.hasLoaded && !this.data.loading && !this.data.loadError &&
        JSON.stringify(this.data.unlockedIds) === JSON.stringify(unlockedIds) &&
        JSON.stringify(this.data.equippedIds) === JSON.stringify(equippedIds)) return;
    const parts = partitionMedals(unlockedIds, equippedIds);
    const next = {
      loading: false,
      hasLoaded: true,
      loadError: '',
      unlockedIds,
      equippedIds,
      ...parts,
    };
    if (this.data.activeMedal) {
      const id = this.data.activeMedal.id;
      const unlocked = unlockedIds.includes(id);
      const equipped = unlocked && equippedIds.includes(id);
      next.activeMedal = { ...this.data.activeMedal, unlocked, equipped };
    }
    this.setData(next);
  },

  async refreshMedals(force = false) {
    if (this._unloaded || this._visible === false || this._leaving) return;
    if (!this._viewerId || userService.getCachedUser()?._id !== this._viewerId) {
      this.exitMedalWall(true);
      return;
    }
    const reqVersion = (this._loadVersion || 0) + 1;
    this._loadVersion = reqVersion;
    if (!this.data.hasLoaded) this.setData({ loading: true, loadError: '' });
    try {
      const res = await userService.getMedals(this.data.accountId, { force });
      if (this._unloaded || this._leaving || this._loadVersion !== reqVersion) return;
      if (userService.getCachedUser()?._id !== this._viewerId) {
        if (this._visible) this.exitMedalWall(true);
        return;
      }
      this.applyMedalState(res.unlockedIds || [], res.equippedIds || []);
    } catch (err) {
      if (this._unloaded || this._leaving || this._loadVersion !== reqVersion) return;
      if (userService.getCachedUser()?._id !== this._viewerId || ['PROFILE_NOT_FOUND', 'SESSION_CHANGED', 'UNAUTHENTICATED'].includes(err?.code)) {
        if (this._visible) this.exitMedalWall(true);
        return;
      }
      this.setData({
        loading: false,
        loadError: this.data.hasLoaded ? '' : (err && err.message) || '勋章加载失败，请重试',
      });
    }
  },

  retryLoad() {
    this.refreshMedals(true);
  },

  openMedal(event) {
    if (this._busy || this._leaving) return;
    if (userService.getCachedUser()?._id !== this._viewerId) {
      this.exitMedalWall(true);
      return;
    }
    const id = event.currentTarget.dataset.id;
    const medalIndex = MEDAL_INDEX_MAP.get(id);
    if (medalIndex === undefined) return;
    const base = MEDALS[medalIndex];
    const unlocked = this.data.unlockedIds.includes(id);
    const equipped = unlocked && this.data.equippedIds.includes(id);
    const medal = { ...base, unlocked, equipped };

    this._busy = true;
    this.clearCloseTimers();
    const openToken = (this._openToken || 0) + 1;
    this._openToken = openToken;

    wx.createSelectorQuery()
      .in(this)
      .select(`#medal-icon-${medal.id}`)
      .boundingClientRect((rect) => {
        if (this._openToken !== openToken) return;
        this.destroyRenderer();
        this.setData(
          {
            activeMedal: medal,
            showcasePhase: 'prepare',
            landingReveal: false,
            hasDragged: false,
          },
          () => {
            if (this._openToken !== openToken) return;
            wx.createSelectorQuery()
              .in(this)
              .select('#medal-gl-canvas')
              .fields({ node: true, size: true })
              .exec((res) => {
                if (this._openToken !== openToken) return;
                const entry = res && res[0];
                const canvas = entry && entry.node;
                if (!canvas) {
                  this._busy = false;
                  this.setData({ activeMedal: null, showcasePhase: 'idle' });
                  return;
                }
                const w = entry.width || this._windowWidth || 375;
                const h = entry.height || this._windowHeight || 667;
                try {
                  this._renderer = new MedalGLRenderer(canvas, w, h, this._dpr);
                  this._renderer.open(medal.id, medalIndex, rect);
                  this.setData({ showcasePhase: 'open' });
                } catch (err) {
                  this.destroyRenderer();
                  this.setData({ activeMedal: null, showcasePhase: 'idle' });
                }
                this._busy = false;
              });
          }
        );
      })
      .exec();
  },

  toggleEquipActiveMedal() {
    const medal = this.data.activeMedal;
    if (this.data.isVisitor || !medal || !medal.unlocked) return;
    if (this._leaving || userService.getCachedUser()?._id !== this._viewerId) {
      this.exitMedalWall(true);
      return;
    }

    const current = this.data.equippedIds.slice();
    let nextIds;
    if (medal.equipped) {
      nextIds = current.filter(id => id !== medal.id);
    } else {
      if (current.length >= 3) {
        showAppToast({ title: '最多佩戴 3 枚勋章，请先卸下其他勋章', icon: 'none' });
        return;
      }
      nextIds = [...current, medal.id];
    }

    if (!this._confirmedEquippedIds) this._confirmedEquippedIds = current.slice();
    this.applyMedalState(this.data.unlockedIds, nextIds);
    this._pendingEquippedIds = nextIds.slice();
    if (!this._equipFlushing) this.flushEquippedMedals();
  },

  async flushEquippedMedals() {
    if (this._equipFlushing) return;
    this._equipFlushing = true;
    const session = userService.getSessionVersion();
    try {
      while (this._pendingEquippedIds && !this._unloaded && userService.getSessionVersion() === session) {
        const target = this._pendingEquippedIds;
        this._pendingEquippedIds = null;
        try {
          const res = await userService.setEquippedMedals(target);
          if (this._unloaded || userService.getSessionVersion() !== session) return;
          this._confirmedEquippedIds = (res.equippedIds || target).slice();
          if (!this._pendingEquippedIds) {
            this.applyMedalState(res.unlockedIds || this.data.unlockedIds, this._confirmedEquippedIds);
          }
        } catch (err) {
          if (this._unloaded || userService.getSessionVersion() !== session) return;
          if (!this._pendingEquippedIds) {
            this.applyMedalState(this.data.unlockedIds, this._confirmedEquippedIds || []);
            showAppToast({ title: (err && err.message) || '操作失败，已恢复', icon: 'none' });
          }
        }
      }
    } finally {
      this._equipFlushing = false;
    }
  },

  onCanvasTouchStart(event) {
    if (!this._renderer || this.data.showcasePhase !== 'open' || !event.touches || !event.touches.length) return;
    const touch = event.touches[0];
    this._touchStartX = touch.clientX;
    this._touchStartY = touch.clientY;
    this._lastX = touch.clientX;
    this._lastY = touch.clientY;
    this._lastTime = Date.now();
    this._totalDrag = 0;
    this._renderer.startDrag();
  },

  onCanvasTouchMove(event) {
    if (!this._renderer || this.data.showcasePhase !== 'open' || !event.touches || !event.touches.length) return;
    const touch = event.touches[0];
    const now = Date.now();
    const dx = touch.clientX - this._lastX;
    const dy = touch.clientY - this._lastY;
    const dt = now - this._lastTime;

    this._totalDrag += Math.hypot(dx, dy);
    this._renderer.dragBy(dx, dy, dt);

    this._lastX = touch.clientX;
    this._lastY = touch.clientY;
    this._lastTime = now;

    if (!this.data.hasDragged && this._totalDrag > 10) {
      this.setData({ hasDragged: true });
    }
  },

  onCanvasTouchEnd() {
    if (!this._renderer || this.data.showcasePhase !== 'open') return;
    this._renderer.endDrag();

    if (this._totalDrag < 10) {
      const winW = this._windowWidth || 375;
      const winH = this._windowHeight || 667;
      const cx = winW * 0.5;
      const cy = winH * 0.43;
      const hitRadius = winW * 0.34;
      const dist = Math.hypot((this._touchStartX || 0) - cx, (this._touchStartY || 0) - cy);
      if (dist > hitRadius) {
        this.closeMedal();
      }
    }
  },

  closeMedal() {
    if (!this.data.activeMedal || this.data.showcasePhase === 'closing') return;
    this.clearCloseTimers();
    const closeToken = (this._openToken || 0) + 1;
    this._openToken = closeToken;
    this._busy = true;
    this.setData({ showcasePhase: 'closing', landingReveal: false });

    if (this._renderer) {
      // Cross-dissolve during the final ~35% of the 620ms return flight: 2D grid icon fades in while 3D WebGL canvas fades out
      this._landingTimer = setTimeout(() => {
        this._landingTimer = null;
        if (this._openToken !== closeToken || this._unloaded) return;
        this.setData({ landingReveal: true });
      }, 400);

      this._renderer.close(() => {
        if (this._openToken !== closeToken || this._unloaded) return;
        // Wait briefly so WebGL canvas opacity fade-out completes before destroying native canvas
        this._unmountTimer = setTimeout(() => {
          this._unmountTimer = null;
          if (this._openToken !== closeToken || this._unloaded) return;
          this.destroyRenderer();
          this._busy = false;
          this.setData({ activeMedal: null, showcasePhase: 'idle', landingReveal: false });
        }, 40);
      });
    } else {
      this._busy = false;
      this.setData({ activeMedal: null, showcasePhase: 'idle', landingReveal: false });
    }
  },

  back() {
    if (this.data.activeMedal) {
      this.closeMedal();
      return;
    }
    this.exitMedalWall();
  },

  exitMedalWall(invalidAccess = false) {
    if (this._leaving) return;
    this._leaving = true;
    if (invalidAccess) {
      this._openToken = (this._openToken || 0) + 1;
      this._pendingEquippedIds = null;
      this.clearCloseTimers();
      this.destroyRenderer();
      if (this.data.admitted) this.setData({ admitted: false });
    }
    const goHome = () => openTab({ url: '/pages/home/index', fail: () => { this._leaving = false; } });
    if (getCurrentPages().length > 1) {
      wx.navigateBack({ fail: goHome });
      return;
    }
    goHome();
  },
});
