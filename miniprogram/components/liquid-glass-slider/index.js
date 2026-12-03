const { patchState } = require('../../utils/tab-page-layout');
const { SLIDER_GLASS_DEFAULTS } = require('./slider-settings');
const { createSliderWebgl } = require('./slider-renderer');
const {
  PRESS_RISE_MS,
  sliderLensGeometry,
  createSliderSession,
} = require('./slider-motion');

Component({
  properties: {
    position: { type: Number, value: 50 },
    snapped: { type: Boolean, value: false },
  },
  data: {
    webglActive: false,
    canvasMounted: true,
  },
  observers: {
    position() {
      if (this._detached || !this._glCanvas?.isReady || !this._lensLayout) return;
      this.refreshLensFrame();
    },
    snapped() {
      if (this._detached || !this._glCanvas?.isReady || !this._lensLayout) return;
      this.refreshLensFrame();
    },
  },
  lifetimes: {
    attached() {
      this._session = createSliderSession();
      this._pageVisible = true;
    },
    ready() {
      const init = () => {
        if (!this._detached && this._pageVisible !== false) this.measureCanvas(true);
      };
      if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') wx.nextTick(init);
      else init();
    },
    detached() {
      this._detached = true;
      this.clearPressTimer();
      this.stopLensFrames();
      this.disposeWebgl(true);
    },
  },
  pageLifetimes: {
    show() {
      this._pageVisible = true;
      this._glCanvas?.invalidate?.();
      const sync = () => {
        if (!this._detached && this._pageVisible !== false) this.ensureCanvasHealthy();
      };
      if (typeof wx !== 'undefined' && typeof wx.nextTick === 'function') wx.nextTick(sync);
      else sync();
    },
    hide() {
      this._pageVisible = false;
      this._holdingTrackTap = null;
      this.clearPressTimer();
      this.stopLensFrames();
      this.session().resetAll();
    },
    resize() {
      this._holdingTrackTap = null;
      this.clearPressTimer();
      this.session().resetAll();
      if (!this._detached && this._pageVisible !== false) this.measureCanvas(true);
    },
  },
  methods: {
    clock() {
      return this.session().clock();
    },
    session() {
      return (this._session ||= createSliderSession());
    },
    clearPressTimer() {
      if (this._pressTimer != null) {
        clearTimeout(this._pressTimer);
        this._pressTimer = null;
      }
    },
    setWebglActive(active) {
      const next = Boolean(active);
      if (this.data.webglActive === next) return;
      patchState(this, { webglActive: next });
      this.triggerEvent('webglchange', { active: next });
    },
    ensureCanvasHealthy() {
      if (this._detached || this._pageVisible === false || typeof this.createSelectorQuery !== 'function') return;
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
      this.setWebglActive(false);
      patchState(this, { canvasMounted: false });
      const remount = () => {
        if (this._detached) return;
        this.setData({ canvasMounted: true }, () => {
          this._recoveringContext = false;
          if (this._pageVisible !== false) this.measureCanvas(true);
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
      query.select('#dock-slider-webgl').fields({ node: true, rect: true, computedStyle: ['width', 'height'] });
      query.select('.lgs-root').fields({ rect: true, computedStyle: ['width', 'height'] });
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
          this._glCanvas = createSliderWebgl(canvasBox.node);
          if (typeof canvasBox.node.addEventListener === 'function') {
            this._onContextLost = event => {
              event?.preventDefault?.();
              if (this._detached) return;
              this.stopLensFrames();
              this.setWebglActive(false);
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
          this.setWebglActive(false);
          return;
        }

        const width = parseFloat(canvasBox.width);
        const height = parseFloat(canvasBox.height);
        const layoutWidth = parseFloat(rootBox.width);
        const layoutHeight = parseFloat(rootBox.height);
        if (!(width >= 1 && height >= 1 && layoutWidth > 0 && layoutHeight > 0)) return;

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
          };
        }
        this.refreshLensFrame(true);
      });
    },
    buildScene(frame, liftState, reflectionState) {
      const layout = this._lensLayout;
      const glassSettings = SLIDER_GLASS_DEFAULTS;
      const isTap = frame.gesture === 'tap';
      const effectiveLift = isTap ? frame.lift : liftState.value;
      const effectiveGlassMix = isTap ? frame.glassMix : reflectionState.value;
      const geometry = sliderLensGeometry(layout, frame, isTap ? 0 : liftState.value);
      return {
        ...layout,
        snapped: Boolean(this.data.snapped),
        glassSettings,
        lift: effectiveLift,
        geometry,
        glassMix: effectiveGlassMix,
        reflection: effectiveGlassMix * glassSettings.reflection / 100,
      };
    },
    drawPose(frame, liftState, reflectionState) {
      if (!this._glCanvas?.isReady || !this._lensLayout) return { drawn: false, ok: false, lost: false };
      const scene = this.buildScene(frame, liftState, reflectionState);
      const outcome = this._glCanvas.draw(...this._lensLayout.buffer, scene);
      if (outcome.ok) {
        this._displayedTap = frame.gesture === 'tap' || (frame.gesture === 'idle' && !liftState.value) ? frame : null;
      }
      if (outcome.lost) {
        this.setWebglActive(false);
        if (this._pageVisible !== false) this.recoverLostContext();
        return outcome;
      }
      if (!outcome.ok) {
        this.setWebglActive(false);
        return outcome;
      }
      this.setWebglActive(true);
      return outcome;
    },
    refreshLensFrame(forceImmediate = false) {
      if (this._detached || !this._glCanvas?.isReady || !this._lensLayout) return;
      if (this._lensRun && !forceImmediate) return;
      const session = this.session();
      const now = this.clock();
      const liftState = session.lift.read(now);
      const frame = session.readFrame(this.data.position, this._lensLayout, liftState, now);
      const reflectionState = session.reflection.read(now);
      const shouldAnimate = this._pageVisible !== false &&
        (frame.active || liftState.moving || reflectionState.moving);
      if (forceImmediate || this._pageVisible === false) {
        this.stopLensFrames();
        this.drawPose(frame, liftState, reflectionState);
      } else if (!shouldAnimate) {
        this.drawPose(frame, liftState, reflectionState);
      }
      if (shouldAnimate) this.startLensFrames();
    },
    startLensFrames(restart = false) {
      if (this._detached || this._pageVisible === false || !this._glCanvas?.isReady || !this._lensLayout) return;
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
        if (this._detached || this._pageVisible === false) {
          this.stopLensFrames();
          return;
        }
        const layout = this._lensLayout;
        const revision = this._lensRevision;
        const now = this.clock();
        const session = this.session();
        let liftState = session.lift.read(now);
        let frame = session.readFrame(this.data.position, layout, liftState, now);
        let reflectionState = session.reflection.read(now);
        if (this._holdingTrackTap && frame.gesture === 'tap' && session.tap.isActive() &&
            now - (this._pressStartedAt ?? now) >= 210) {
          const target = this._holdingTrackTap.target;
          this._holdingTrackTap = null;
          session.engageDrag({ position: target, layout, displayed: this._displayedTap });
          liftState = session.lift.read(now);
          frame = session.readFrame(this.data.position, layout, liftState, now);
          reflectionState = session.reflection.read(now);
        }
        const outcome = this.drawPose(frame, liftState, reflectionState);
        if (this._lensRun !== run || this._pageVisible === false) return;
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
      if (this._pageVisible !== false) this.startLensFrames();
    },
    // ── 页面交互桥接方法（由 pages/liquid-glass/index.js 调用） ──
    onPressStart({ position, targetPosition, grabbedThumb } = {}) {
      if (this._detached) return;
      this.clearPressTimer();
      const from = Number.isFinite(position) ? position : this.data.position;
      const target = Number.isFinite(targetPosition) ? targetPosition : from;
      this._pressStartedAt = this.clock();
      this._pressMode = grabbedThumb ? 'thumb' : 'track';
      const session = this.session();
      if (!grabbedThumb && Math.abs(target - from) > 0.5) {
        this._holdingTrackTap = { target };
        session.beginTapFlight({ from, to: target, layout: this._lensLayout, displayed: this._displayedTap });
      } else {
        this._holdingTrackTap = null;
        session.engageDrag({ position: target, layout: this._lensLayout, displayed: this._displayedTap });
      }
      if (this._glCanvas?.isReady && this._lensLayout) this.startLensFrames(true);
    },
    onDragMove({ position, rawPosition } = {}) {
      if (this._detached || !Number.isFinite(position)) return;
      this._holdingTrackTap = null;
      const session = this.session();
      if (!session.drag.isDragging()) {
        session.engageDrag({ position, layout: this._lensLayout, displayed: this._displayedTap });
      }
      session.drag.move({ position, rawPosition });
      if (this._glCanvas?.isReady && this._lensLayout) this.requestLensFrame();
    },
    onPressEnd({ position, dragged, grabbedThumb } = {}) {
      if (this._detached) return;
      this._holdingTrackTap = null;
      this.clearPressTimer();
      const target = Number.isFinite(position) ? position : this.data.position;
      const session = this.session();
      // 点按轨道远端且未拖拽时，让三次 Hermite 飞行动画完整走完过冲与回弹。
      if (!grabbedThumb && !dragged && session.tap.isActive()) {
        if (this._glCanvas?.isReady && this._lensLayout) this.requestLensFrame();
        return;
      }
      const holdRise = Boolean(this._pressMode === 'thumb' && !dragged && session.drag.isDragging());
      const elapsed = this._pressStartedAt != null ? this.clock() - this._pressStartedAt : PRESS_RISE_MS;
      const releaseDelay = holdRise ? Math.max(0, PRESS_RISE_MS - elapsed) : 0;
      if (releaseDelay > 0) {
        session.settleDrag({ target, restPosition: target, layout: this._lensLayout, releaseLens: false });
        this._pressTimer = setTimeout(() => {
          this._pressTimer = null;
          if (this._detached) return;
          session.lift.set(false);
          session.reflection.release();
          if (this._glCanvas?.isReady && this._lensLayout) this.requestLensFrame();
        }, releaseDelay);
      } else {
        session.settleDrag({ target, restPosition: target, layout: this._lensLayout, releaseLens: true });
      }
      if (this._glCanvas?.isReady && this._lensLayout) this.requestLensFrame();
    },
    onPressCancel({ position, immediate = false } = {}) {
      if (this._detached) return;
      this._holdingTrackTap = null;
      this.clearPressTimer();
      const target = Number.isFinite(position) ? position : this.data.position;
      const session = this.session();
      if (immediate || this._pageVisible === false) {
        this.stopLensFrames();
        session.resetAll();
        if (this._glCanvas?.isReady && this._lensLayout) this.refreshLensFrame(true);
        return;
      }
      session.settleDrag({ target, restPosition: target, layout: this._lensLayout, releaseLens: true });
      if (this._glCanvas?.isReady && this._lensLayout) this.requestLensFrame();
    },
    onTapJump({ from, to } = {}) {
      if (this._detached || !Number.isFinite(to)) return;
      this._holdingTrackTap = null;
      this.clearPressTimer();
      const origin = Number.isFinite(from) ? from : this.data.position;
      if (Math.abs(to - origin) < 0.05) return;
      this.session().beginTapFlight({
        from: origin,
        to,
        layout: this._lensLayout,
        displayed: this._displayedTap,
      });
      if (this._glCanvas?.isReady && this._lensLayout) this.startLensFrames(true);
    },
  },
});
