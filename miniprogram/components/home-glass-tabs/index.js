const { patchState } = require('../../utils/tab-page-layout');
const { TABS_GLASS_DEFAULTS } = require('./tabs-settings');
const { createTabsWebgl } = require('./tabs-renderer');
const {
  PRESS_RISE_MS,
  lensGeometry,
  containsLensPoint,
  createTabsSession,
  nearestTab,
} = require('./tabs-motion');

const TAP_SUPPRESSION_MS = 420;

const DEFAULT_TABS = [
  { key: 'square', label: '动态广场' },
  { key: 'campus', label: '校园圈' },
  { key: 'following', label: '关注' },
];

Component({
  properties: {
    tabs: { type: Array, value: DEFAULT_TABS },
    activeKey: { type: String, value: 'square' },
    activeIndex: { type: Number, value: 0 },
    active: { type: Boolean, value: true },
    blocked: { type: Boolean, value: false },
  },
  data: {
    webglActive: false,
    canvasMounted: true,
  },
  observers: {
    activeIndex(nextIndex) {
      if (this._detached || !Number.isInteger(nextIndex) || nextIndex < 0) return;
      const previous = this._syncedIndex;
      this._syncedIndex = nextIndex;
      if (previous === undefined || previous === nextIndex) {
        if (this._glCanvas?.isReady && this._lensLayout) this.refreshLensFrame(true);
        return;
      }
      if (this._internalIndexTarget === nextIndex) {
        this._internalIndexTarget = -1;
        return;
      }
      // 外部业务主动切页（如发帖成功后自动回广场）也以同一套液态玻璃飞行动画平滑衔接。
      this.animateExternalSwitch(previous, nextIndex);
    },
    tabs() {
      if (this._detached || !this._lensLayout) return;
      this._lensLayout = { ...this._lensLayout, tabs: this.data.tabs };
      this._glCanvas?.invalidate?.();
      this.refreshLensFrame(true);
    },
    active(isActive) {
      if (this._detached) return;
      if (!isActive) {
        this.onDeactivated();
      } else {
        this.onActivated();
      }
    },
    blocked(isBlocked) {
      if (this._detached) return;
      if (isBlocked) {
        this.cancelTouchPress();
      } else if (this.isInteractiveVisible()) {
        this.refreshLensFrame(true);
      }
    },
  },
  lifetimes: {
    attached() {
      this._session = createTabsSession();
      this._pageVisible = true;
      this._syncedIndex = this.data.activeIndex;
      this._internalIndexTarget = -1;
    },
    ready() {
      // 首帧先让原生 DOM 胶囊 0ms 立即呈现在页面上，下一 tick 再静默初始化 WebGL2 无缝接管。
      if (!this.isInteractiveVisible()) return;
      const init = () => {
        if (this.isInteractiveVisible()) this.measureCanvas(true);
      };
      if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') wx.nextTick(init);
      else init();
    },
    detached() {
      this._detached = true;
      this._glassTouch = null;
      if (this._pressTimer) {
        clearTimeout(this._pressTimer);
        this._pressTimer = null;
      }
      this.stopLensFrames();
      this.disposeWebgl(true);
    },
  },
  pageLifetimes: {
    show() {
      this._pageVisible = true;
      if (this.data.active) this.onActivated();
    },
    hide() {
      this._pageVisible = false;
      this.onDeactivated();
    },
    resize() {
      if (this._glassTouch) this.cancelTouchPress();
      this._rootRect = null;
      if (this.isInteractiveVisible()) this.measureCanvas(true);
    },
  },
  methods: {
    clock() {
      return this.session().clock();
    },
    session() {
      return (this._session ||= createTabsSession());
    },
    isInteractiveVisible() {
      return !this._detached && this._pageVisible !== false && this.data.active !== false;
    },
    onActivated() {
      if (this._detached) return;
      this._glCanvas?.invalidate?.();
      const sync = () => {
        if (!this.isInteractiveVisible()) return;
        this.ensureCanvasHealthy();
      };
      if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') wx.nextTick(sync);
      else sync();
    },
    onDeactivated() {
      this.stopLensFrames();
      this.cancelTouchPress();
    },
    ensureCanvasHealthy() {
      if (!this.isInteractiveVisible() || typeof this.createSelectorQuery !== 'function') return;
      if (this._glCanvas?.isContextLost()) {
        this.recoverLostContext();
        return;
      }
      if (!this._glCanvas || !this._lensLayout) {
        this.measureCanvas(true);
        return;
      }
      this.refreshLensFrame(true);
    },
    recoverLostContext() {
      if (this._recoveringContext || this._detached) return;
      this._recoveringContext = true;
      this.stopLensFrames();
      this.disposeWebgl(false);
      this._lensLayout = null;
      patchState(this, { webglActive: false, canvasMounted: false });
      const remount = () => {
        if (this._detached) return;
        this.setData({ canvasMounted: true }, () => {
          this._recoveringContext = false;
          if (this.isInteractiveVisible()) this.measureCanvas(true);
        });
      };
      if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') wx.nextTick(remount);
      else remount();
    },
    disposeWebgl(releaseContext = false) {
      if (this._canvasNode && this._onContextLost && typeof this._canvasNode.removeEventListener === 'function') {
        try {
          this._canvasNode.removeEventListener('webglcontextlost', this._onContextLost);
          this._canvasNode.removeEventListener('webglcontextrestored', this._onContextRestored);
        } catch (_) {}
      }
      this._canvasNode = null;
      this._onContextLost = null;
      this._onContextRestored = null;
      if (this._glCanvas) {
        this._glCanvas.dispose(releaseContext);
        this._glCanvas = null;
      }
    },
    measureCanvas(resize = false) {
      if (this._detached || typeof this.createSelectorQuery !== 'function') return;
      const version = (this._measureVersion = (this._measureVersion || 0) + 1);
      const query = this.createSelectorQuery();
      if (!query) return;
      query.select('#home-tabs-webgl').fields({ node: true, rect: true, computedStyle: ['width', 'height'] });
      query.select('.hgt-root').fields({ rect: true, computedStyle: ['width', 'height'] });
      query.exec(rows => {
        if (this._detached || version !== this._measureVersion || !rows) return;
        const [canvasBox, rootBox] = rows;
        if (!canvasBox?.node || !rootBox) return;
        let dpr = 1, windowWidth = 375;
        try {
          const info = wx.getWindowInfo();
          dpr = info.pixelRatio || 1;
          windowWidth = info.windowWidth || info.screenWidth || 375;
        } catch (_) {}

        if (!this._glCanvas || this._canvasNode !== canvasBox.node) {
          this.disposeWebgl(false);
          this._canvasNode = canvasBox.node;
          this._glCanvas = createTabsWebgl(canvasBox.node, typeof wx !== 'undefined' ? wx : null);
          if (typeof canvasBox.node.addEventListener === 'function') {
            this._onContextLost = event => {
              event?.preventDefault?.();
              if (this._detached) return;
              this.stopLensFrames();
              patchState(this, { webglActive: false });
            };
            this._onContextRestored = () => {
              if (this._detached) return;
              this.recoverLostContext();
            };
            try {
              canvasBox.node.addEventListener('webglcontextlost', this._onContextLost);
              canvasBox.node.addEventListener('webglcontextrestored', this._onContextRestored);
            } catch (_) {}
          }
        }
        if (!this._glCanvas.isReady) {
          patchState(this, { webglActive: false });
          return;
        }

        const width = parseFloat(canvasBox.width);
        const height = parseFloat(canvasBox.height);
        const layoutWidth = parseFloat(rootBox.width);
        const layoutHeight = parseFloat(rootBox.height);
        if (!(width >= 1 && height >= 1 && layoutWidth > 0 && layoutHeight > 0)) return;

        if (Number.isFinite(rootBox.left) && Number.isFinite(rootBox.top) && rootBox.width > 0 && rootBox.height > 0) {
          this._rootRect = {
            left: rootBox.left,
            top: rootBox.top,
            width: parseFloat(rootBox.width),
            height: parseFloat(rootBox.height),
          };
        }
        const buffer = [Math.round(width * dpr), Math.round(height * dpr)];
        if (resize || !this._lensLayout) {
          this._lensLayout = {
            buffer,
            layoutWidth,
            layoutHeight,
            rpx: windowWidth / 750,
            canvasWidth: width,
            canvasHeight: height,
            padX: (width - layoutWidth) / 2,
            padY: (height - layoutHeight) / 2,
            tabs: this.data.tabs,
          };
        }
        this.refreshLensFrame(true);
      });
    },
    readLensFrame(liftState, time) {
      return this.session().readFrame(this.data.activeIndex, this._lensLayout, liftState, time);
    },
    buildScene(frame, liftState, reflectionState) {
      const layout = this._lensLayout;
      const glassSettings = TABS_GLASS_DEFAULTS;
      const hasSelection = this.data.activeIndex >= 0 && (this.data.tabs?.length || 0) > 0;
      const mode = hasSelection ? 'lens' : 'reference';
      const isTap = frame.gesture === 'tap';
      const effectiveLift = isTap ? frame.lift : liftState.value;
      const effectiveGlassMix = isTap ? frame.glassMix : reflectionState.value;
      const geometry = lensGeometry(layout, frame, isTap ? 0 : liftState.value);
      return {
        mode,
        scene: {
          ...layout,
          tabs: this.data.tabs,
          glassSettings,
          lift: effectiveLift,
          geometry,
          glassMix: effectiveGlassMix,
          reflection: effectiveGlassMix * glassSettings.reflection / 100,
        },
      };
    },
    drawPose(frame, liftState, reflectionState) {
      if (!this._glCanvas?.isReady || !this._lensLayout) return { drawn: false, ok: false, lost: false };
      const { mode, scene } = this.buildScene(frame, liftState, reflectionState);
      const outcome = this._glCanvas.draw(...this._lensLayout.buffer, mode, scene);
      if (outcome.ok) {
        this._displayedTap = frame.gesture === 'tap' || (frame.gesture === 'idle' && !liftState.value) ? frame : null;
      }
      if (outcome.lost) {
        patchState(this, { webglActive: false });
        if (this.isInteractiveVisible()) this.recoverLostContext();
        return outcome;
      }
      if (!outcome.ok) {
        patchState(this, { webglActive: false });
        return outcome;
      }
      if (!this.data.webglActive) patchState(this, { webglActive: true });
      return outcome;
    },
    refreshLensFrame(forceImmediate = false) {
      if (this._detached || !this._glCanvas?.isReady || !this._lensLayout) return;
      if (this._lensRun && !forceImmediate) return;
      const session = this.session();
      const now = this.clock();
      const liftState = session.lift.read(now);
      const frame = this.readLensFrame(liftState, now);
      const reflectionState = session.reflection.read(now);
      const shouldAnimate = this.isInteractiveVisible() &&
        (frame.active || liftState.moving || reflectionState.moving);
      if (forceImmediate || !this.isInteractiveVisible()) {
        this.stopLensFrames();
        this.drawPose(frame, liftState, reflectionState);
      } else if (!shouldAnimate) {
        this.drawPose(frame, liftState, reflectionState);
      }
      if (shouldAnimate) this.startLensFrames();
    },
    startLensFrames(restart = false) {
      if (!this.isInteractiveVisible() || !this._glCanvas?.isReady || !this._lensLayout) return;
      if (this._lensRun && !restart) return;
      this.stopLensFrames();
      const run = (this._lensRun = {});
      const schedule = () => {
        if (this._lensRun !== run || this._lensRaf != null) return;
        if (!this._glCanvas?.canAnimate) {
          this.stopLensFrames();
          return;
        }
        try {
          this._lensRaf = this._glCanvas.requestFrame(tick);
        } catch (_) {
          this.stopLensFrames();
        }
      };
      const tick = () => {
        if (this._lensRun !== run) return;
        this._lensRaf = null;
        if (!this.isInteractiveVisible()) {
          this.stopLensFrames();
          return;
        }
        const layout = this._lensLayout;
        const revision = this._lensRevision;
        const now = this.clock();
        const session = this.session();
        const liftState = session.lift.read(now);
        const frame = this.readLensFrame(liftState, now);
        const reflectionState = session.reflection.read(now);
        const outcome = this.drawPose(frame, liftState, reflectionState);
        if (this._lensRun !== run || !this.isInteractiveVisible()) return;
        if (outcome.lost) {
          this.stopLensFrames();
          return;
        }
        if (frame.active || liftState.moving || reflectionState.moving ||
            layout !== this._lensLayout || revision !== this._lensRevision) {
          schedule();
        } else {
          this.stopLensFrames();
        }
      };
      schedule();
    },
    stopLensFrames() {
      if (this._lensRaf != null && this._glCanvas) {
        try { this._glCanvas.cancelFrame(this._lensRaf); } catch (_) {}
      }
      this._lensRaf = null;
      this._lensRun = null;
    },
    requestLensFrame() {
      this._lensRevision = (this._lensRevision || 0) + 1;
      if (this.isInteractiveVisible()) this.startLensFrames();
    },
    suppressTap() {
      return Boolean(this._glassTouch?.lifted) || this.clock() < (this._ignoreTapUntil || 0);
    },
    setLensHeld(held) {
      const session = this.session();
      if (!session.lift.set(held)) return;
      if (held) session.reflection.activate();
      else session.reflection.release();
      if (this._glCanvas?.isReady && this._lensLayout) this.requestLensFrame();
    },
    moveLens(start, clientX) {
      if (!Number.isFinite(clientX) || !this._lensLayout) return;
      const session = this.session();
      const frame = this.readLensFrame(session.lift.read());
      if (!session.drag.move(start, clientX, frame, this._lensLayout)) return;
      start.dragged = true;
      this.requestLensFrame();
    },
    engageLiftWithBox(touch, box) {
      if (!this.isInteractiveVisible() || this._glassTouch !== touch || !this.data.webglActive ||
          !this._lensLayout || touch.tab !== this.data.activeIndex) return;
      touch.awaitingHit = false;
      const session = this.session();
      const liftState = session.lift.read();
      const frame = this.readLensFrame(liftState);
      const rect = lensGeometry(this._lensLayout, frame, frame.gesture === 'tap' ? 0 : liftState.value);
      if (!containsLensPoint(rect, box, this._lensLayout, touch)) {
        this.setLensHeld(false);
        if (Math.abs((touch.latest?.clientX ?? touch.clientX) - touch.clientX) > 12) this.cancelTouchPress();
        return;
      }
      // 如果在点击飞行途中按住正在移动的胶囊，将当前位置、抬起度与玻璃态无缝承接，避免瞬间跳位。
      if (frame.gesture === 'tap' && frame.active) {
        session.lift.seed(frame.lift);
        session.reflection.seed(frame.glassMix);
        session.tap.reset();
        session.drag.hold(frame, touch);
        touch.dragged = true;
      }
      touch.lifted = true;
      touch.at = this.clock();
      touch.layoutPixelsPerScreenPixel = this._lensLayout.layoutWidth / box.width;
      this.setLensHeld(true);
      session.reflection.activate();
      if (this._glCanvas?.isReady && this._lensLayout) this.requestLensFrame();
      if (touch.latest) this.moveLens(touch, touch.latest.clientX);
    },
    onTabTouchStart(event) {
      if (!this.isInteractiveVisible() || this.data.blocked) return;
      if (!event.touches || event.touches.length !== 1) {
        this.cancelTouchPress();
        this._ignoreTapUntil = this.clock() + TAP_SUPPRESSION_MS;
        return;
      }
      this._ignoreTapUntil = 0;
      const index = Number(event.currentTarget.dataset.index);
      if (!Number.isInteger(index) || !this.data.tabs[index]) return;
      const { identifier, clientX, clientY } = event.touches[0];
      const canHitCapsule = Boolean(
        this.data.webglActive && this._lensLayout && index === this.data.activeIndex
      );
      const touch = (this._glassTouch = {
        identifier,
        clientX,
        clientY,
        tab: index,
        at: this.clock(),
        lifted: false,
        dragged: false,
        awaitingHit: canHitCapsule,
      });
      if (this._pressTimer) {
        clearTimeout(this._pressTimer);
        this._pressTimer = null;
      }
      if (!canHitCapsule) {
        this.setLensHeld(false);
        return;
      }
      // 优先用已缓存的真实轨道矩形在按下瞬间 0ms 同步触发放大反馈，并后台校验坐标。
      if (this._rootRect?.width > 0 && this._rootRect.height > 0) {
        this.engageLiftWithBox(touch, this._rootRect);
        return;
      }
      if (typeof this.createSelectorQuery !== 'function') return;
      const query = this.createSelectorQuery();
      if (!query) return;
      query.select('.hgt-root').boundingClientRect(box => {
        if (!box || !(box.width > 0 && box.height > 0)) return;
        this._rootRect = { left: box.left, top: box.top, width: box.width, height: box.height };
        this.engageLiftWithBox(touch, this._rootRect);
      }).exec();
    },
    onTabTouchMove(event) {
      const start = this._glassTouch;
      if (!start) return;
      const touch = event.touches && event.touches.length === 1 && event.touches[0];
      if (!touch || touch.identifier !== start.identifier) {
        this.cancelTouchPress();
        return;
      }
      if (start.lifted) {
        this.moveLens(start, touch.clientX);
        return;
      }
      start.latest = touch;
      const dx = Math.abs(touch.clientX - start.clientX);
      const dy = Math.abs(touch.clientY - start.clientY);
      if (dy > 14 || (dx > 12 && !start.awaitingHit)) this.cancelTouchPress();
    },
    onTabTouchEnd(event) {
      const start = this._glassTouch;
      if (!start || (event.touches || []).some(t => t.identifier === start.identifier)) return;
      let navigatedByDrag = false;
      if (start.dragged) {
        const last = event.changedTouches?.find(t => t.identifier === start.identifier);
        if (last) this.moveLens(start, last.clientX);
        navigatedByDrag = this.finishLensDrag(false);
      }
      // 轻按胶囊未拖拽时，保证放大反馈完整展开后再柔顺落回。
      const holdRise = Boolean(this.data.webglActive && start.lifted && !start.dragged);
      const releaseDelay = holdRise ? Math.max(0, PRESS_RISE_MS - (this.clock() - start.at)) : 0;
      this.clearTouchPress(releaseDelay, !navigatedByDrag);
    },
    onTabTouchCancel() {
      this.cancelTouchPress();
    },
    cancelTouchPress() {
      if (this._glassTouch) this._ignoreTapUntil = this.clock() + TAP_SUPPRESSION_MS;
      if (this._glassTouch?.dragged) this.finishLensDrag(true);
      this.clearTouchPress(0, true);
    },
    clearTouchPress(releaseDelay = 0, releaseLens = true) {
      if (this._glassTouch?.lifted) this._ignoreTapUntil = this.clock() + TAP_SUPPRESSION_MS;
      this._glassTouch = null;
      if (this._pressTimer) {
        clearTimeout(this._pressTimer);
        this._pressTimer = null;
      }
      if (releaseDelay > 0) {
        this._pressTimer = setTimeout(() => {
          this._pressTimer = null;
          if (!this._detached && releaseLens) this.setLensHeld(false);
        }, releaseDelay);
      } else if (releaseLens) {
        this.setLensHeld(false);
      }
    },
    finishLensDrag(cancelled) {
      const session = this.session();
      const from = this.readLensFrame(session.lift.read());
      const current = this.data.activeIndex;
      const count = this.data.tabs?.length || 0;
      if (cancelled || current < 0 || !count || this.data.blocked || !this.isInteractiveVisible()) {
        this.settleDragOnCurrent(current, from);
        return false;
      }
      const target = nearestTab(from.position, count, current);
      if (!Number.isInteger(target) || !this.data.tabs[target] || target === current) {
        this.settleDragOnCurrent(current, from);
        return false;
      }
      session.beginDragSnapSwitch({ target, from });
      this._internalIndexTarget = target;
      this._syncedIndex = target;
      this.requestLensFrame();
      this.triggerEvent('change', { key: this.data.tabs[target].key, index: target, source: 'drag' });
      return true;
    },
    settleDragOnCurrent(index, from) {
      if (index < 0) {
        this.session().drag.reset();
        return;
      }
      this.session().settleCurrentDrag(index, from);
      if (this._glCanvas?.isReady && this._lensLayout) this.requestLensFrame();
    },
    animateExternalSwitch(previous, target) {
      const count = this.data.tabs?.length || 0;
      if (!count || target < 0 || target >= count) return;
      if (!this.isInteractiveVisible()) {
        this.session().resetAll();
        return;
      }
      if (!this.data.webglActive || !this._glCanvas?.isReady || !this._lensLayout) return;
      const session = this.session();
      const lift = session.lift.read();
      const from = this.readLensFrame(lift);
      if (from.gesture === 'drag' || session.drag.isSnapping()) {
        session.beginDragSnapSwitch({ target, from });
      } else {
        session.beginTapSwitch({
          previous,
          target,
          tabCount: count,
          layout: this._lensLayout,
          displayed: this._displayedTap,
        });
      }
      this.startLensFrames(true);
    },
    onTabTap(event) {
      if (!this.isInteractiveVisible() || this.data.blocked || this.suppressTap()) return;
      const index = Number(event.currentTarget.dataset.index);
      const key = event.currentTarget.dataset.key;
      if (!Number.isInteger(index) || !this.data.tabs[index] || index === this.data.activeIndex) return;
      const previous = this.data.activeIndex;
      if (this.data.webglActive && this._glCanvas?.isReady && this._lensLayout) {
        const session = this.session();
        const lift = session.lift.read();
        const from = this.readLensFrame(lift);
        if (from.gesture === 'drag' || session.drag.isSnapping()) {
          session.beginDragSnapSwitch({ target: index, from });
        } else {
          session.beginTapSwitch({
            previous,
            target: index,
            tabCount: this.data.tabs.length,
            layout: this._lensLayout,
            displayed: this._displayedTap,
          });
        }
        this._internalIndexTarget = index;
        this._syncedIndex = index;
        this.startLensFrames(true);
      }
      this.triggerEvent('change', { key, index, source: 'tap' });
    },
  },
});
