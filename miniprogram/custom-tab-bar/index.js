const tabSelection = require('../utils/tab-selection');
const { glassMaterialStyle } = require('../utils/dock-transparency');
const { DEFAULT_BLUR, readBlur, observeBlur } = require('../utils/dock-blur');
const { patchState } = require('../utils/tab-page-layout');
const { GLASS_DEFAULTS, settingsForBlur, backdropStyle } = require('./glass-settings');
const { loadDockTexture, getCachedDockAtlas } = require('./dock-texture');
const { createDockWebgl } = require('./liquid-glass-renderer');
const { backdropClip } = require('./dock-clip');
const { DOCK_PRESS_RISE_MS, DOCK_PRESS_RELEASE_MS, lensGeometry, containsLensPoint } = require('./dock-motion');
const { nearestTab } = require('./dock-drag');
const { createDockSession } = require('./dock-session');

const TAP_SUPPRESSION_MS = 450;

Component({
  properties: {
    initialIndex: { type: Number, value: -1 },
    previewBlur: { type: Number, value: -1, observer: 'updatePreviewBlur' },
  },
  data: {
    authBlocked: false,
    commentsOpen: false,
    composerOpen: false,
    sheetCoversDock: false,
    menuOpen: false,
    menuInstant: false,
    compact: false,
    dockScrollMotion: false,
    dockHandoff: false,
    dockScaleFrom: 1,
    glassPress: '',
    dockGlassStyle: glassMaterialStyle(DEFAULT_BLUR),
    labBackdropStyle: backdropStyle(GLASS_DEFAULTS),
    backdropClipStyle: '',
    webglActive: false,
    canvasMounted: true,
    dockPressExpanded: false,
    dockTracksLens: false,
    dockLiftScale: 1,
    dockLensExpanded: false,
    dockPressRiseMs: DOCK_PRESS_RISE_MS,
    dockPressReleaseMs: DOCK_PRESS_RELEASE_MS,
    glassPressedIndex: -1,
    dockSlotCount: tabSelection.DOCK_SLOT_COUNT,
    publishSlot: tabSelection.PUBLISH_SLOT,
    selected: -1,
    indicatorPosition: 0,
    indicatorTo: 0,
    indicatorScale: 'scale(1,1)',
    indicatorMotionStyle: '',
    indicatorDuration: 660,
    indicatorDelay: 0,
    indicatorAnimating: false,
    indicatorVariant: false,
    items: [
      { label: '首页', path: '/pages/home/index', icon: 'home' },
      { label: '消息', path: '/pages/inbox/index', icon: 'paper-plane' },
      { label: '私信', path: '/pages/messages/index', icon: 'bell' },
      { label: '搜索', path: '/pages/search/index', icon: 'search' },
    ],
  },
  observers: {
    'authBlocked, commentsOpen, composerOpen, menuOpen'() {
      if (this.data.authBlocked || this.data.commentsOpen || this.data.composerOpen || this.data.menuOpen) {
        this.cancelGlassPress();
        this.stopIndicator();
      } else if (this._indicatorVisible !== false) {
        if (this._indicatorFlight === null) this.paintSelection(this.data.selected);
        const repaint = () => {
          const { authBlocked, commentsOpen, composerOpen, menuOpen } = this.data;
          if (!authBlocked && !commentsOpen && !composerOpen && !menuOpen) this.ensureCanvasHealthy();
        };
        if (typeof wx.nextTick === 'function') wx.nextTick(repaint);
        else repaint();
      }
    },
  },
  lifetimes: {
    attached() {
      this._glassSettings = GLASS_DEFAULTS;
      if (this.data.previewBlur >= 0) {
        this._session = createDockSession();
        this.setData({ selected: 0 });
        this.updatePreviewBlur(this.data.previewBlur);
        this.preloadAtlas();
        return;
      }
      this._session = createDockSession();
      this._selection = tabSelection.createTabSelection();
      this.initializeTab(this.data.initialIndex);
      this.updateGlassStyle(readBlur(wx));
      this._stopObservingBlur = observeBlur(value => this.updateGlassStyle(value));
      this._indicatorVisible = true;
      this.preloadAtlas();
    },
    ready() {
      if (this.data.previewBlur >= 0) this._indicatorVisible = true;
      this.measureCanvas(true);
    },
    detached() {
      this._indicatorDetached = true;
      this._clipCommit = null;
      this._glassTouch = null;
      if (this._dockPressTimer) { clearTimeout(this._dockPressTimer); this._dockPressTimer = null; }
      this.stopLensFrames();
      this.disposeWebgl(true);
      if (this.data.previewBlur >= 0) return;
      this._stopObservingBlur?.();
      this.stopIndicator();
    },
  },
  pageLifetimes: {
    show() {
      this._indicatorVisible = true;
      this.paintSelection(this.data.selected);
      this.ensureCanvasHealthy();
    },
    hide() {
      this._indicatorVisible = false;
      this._clipCommit = null;
      this.stopLensFrames();
      this.clearGlassPress();
      this.stopIndicator(false);
    },
    resize() {
      if (this._glassTouch) this.cancelGlassPress();
      this.measureCanvas(true);
    },
  },
  methods: {
    clock() {
      return this.session().clock();
    },
    session() {
      return (this._session ||= createDockSession());
    },
    preloadAtlas() {
      const cached = getCachedDockAtlas();
      if (cached) {
        this._dockAtlas = cached;
        return;
      }
      if (typeof wx === 'undefined' || typeof wx.createOffscreenCanvas !== 'function') return;
      loadDockTexture(wx).then(atlas => {
        if (this._indicatorDetached) return;
        this._dockAtlas = atlas;
        if (this._glCanvas && this._lensLayout) {
          this._lensLayout = { ...this._lensLayout, atlas };
          this.refreshLensFrame(true);
        } else {
          this.measureCanvas(true);
        }
      }).catch(() => {});
    },
    ensureCanvasHealthy() {
      if (this._indicatorDetached || this._indicatorVisible === false || typeof this.createSelectorQuery !== 'function') return;
      if (this._glCanvas?.isContextLost()) {
        this.recoverLostContext();
        return;
      }
      if (!this._glCanvas || !this._lensLayout) {
        this.measureCanvas(true);
        return;
      }
      this._glCanvas.invalidate();
      this.refreshLensFrame(true);
    },
    canDrawLens() {
      if (this._glCanvas?.isReady && this._lensLayout?.atlas) return true;
      if (!this.data.webglActive) return false;
      this._clipCommit = null;
      this.stopLensFrames();
      if (this._glCanvas?.isContextLost() && this._indicatorVisible !== false) this.recoverLostContext();
      else patchState(this, { webglActive: false, backdropClipStyle: '' });
      return false;
    },
    recoverLostContext() {
      if (this._recoveringContext || this._indicatorDetached) return;
      this._recoveringContext = true;
      this._clipCommit = null;
      this.stopLensFrames();
      this.disposeWebgl(false);
      this._lensLayout = null;
      patchState(this, { webglActive: false, backdropClipStyle: '', canvasMounted: false });
      const remount = () => {
        if (this._indicatorDetached) return;
        this.setData({ canvasMounted: true }, () => {
          this._recoveringContext = false;
          if (!this._indicatorDetached && this._indicatorVisible !== false) this.measureCanvas(true);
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
      if (this._indicatorDetached || typeof this.createSelectorQuery !== 'function') return;
      const version = ++this._measureVersion || (this._measureVersion = 1);
      const query = this.createSelectorQuery();
      if (!query) return;
      query.select('#dock-webgl').fields({ node: true, rect: true, computedStyle: ['width', 'height'] });
      query.select('.tab-bar').fields({ computedStyle: ['width', 'height'] });
      query.exec(rows => {
        if (this._indicatorDetached || version !== this._measureVersion || !rows) return;
        const [canvasBox, barBox] = rows;
        if (!canvasBox?.node || !barBox) return;
        let dpr = 1, windowWidth = 375;
        try {
          const info = wx.getWindowInfo();
          dpr = info.pixelRatio || 1;
          windowWidth = info.windowWidth || info.screenWidth || 375;
        } catch (_) {}
        if (!this._glCanvas || this._canvasNode !== canvasBox.node) {
          this.disposeWebgl(false);
          this._canvasNode = canvasBox.node;
          this._glCanvas = createDockWebgl(canvasBox.node);
          if (typeof canvasBox.node.addEventListener === 'function') {
            this._onContextLost = event => {
              event?.preventDefault?.();
              if (this._indicatorDetached) return;
              this.stopLensFrames();
              patchState(this, { webglActive: false, backdropClipStyle: '' });
            };
            this._onContextRestored = () => {
              if (this._indicatorDetached) return;
              this.recoverLostContext();
            };
            try {
              canvasBox.node.addEventListener('webglcontextlost', this._onContextLost);
              canvasBox.node.addEventListener('webglcontextrestored', this._onContextRestored);
            } catch (_) {}
          }
        }
        if (!this._glCanvas.isReady) {
          patchState(this, { webglActive: false, backdropClipStyle: '' });
          return;
        }
        const width = parseFloat(canvasBox.width), height = parseFloat(canvasBox.height);
        const layoutWidth = parseFloat(barBox.width), layoutHeight = parseFloat(barBox.height);
        if (!(width >= 1 && height >= 1 && layoutWidth > 0 && layoutHeight > 0)) return;
        const atlas = this._dockAtlas || getCachedDockAtlas();
        if (atlas) this._dockAtlas = atlas;
        const buffer = [Math.round(width * dpr), Math.round(height * dpr)];
        if (resize || !this._lensLayout) {
          this._lensLayout = {
            atlas: this._dockAtlas,
            buffer,
            layoutWidth,
            layoutHeight,
            rpx: windowWidth / 750,
            canvasWidth: width,
            canvasHeight: height,
            padX: (width - layoutWidth) / 2,
            padY: (height - layoutHeight) / 2,
            items: this.data.items,
            publishSlot: this.data.publishSlot,
          };
        }
        if (this._dockAtlas) {
          this._lensLayout.atlas = this._dockAtlas;
          this.refreshLensFrame(true);
        }
      });
    },
    readLensFrame(liftState, time) {
      return this.session().readFrame(
        this.data.selected,
        this.data.publishSlot,
        this._lensLayout,
        liftState,
        time
      );
    },
    buildScene(frame, liftState, reflectionState) {
      const layout = this._lensLayout;
      const glassSettings = this._glassSettings || GLASS_DEFAULTS;
      const hasSelection = this.data.selected >= 0;
      const mode = hasSelection ? 'lens' : 'reference';
      const isTap = frame.gesture === 'tap';
      const effectiveLift = isTap ? frame.lift : liftState.value;
      const effectiveGlassMix = isTap ? frame.glassMix : reflectionState.value;
      const geometry = lensGeometry(layout, frame, isTap ? 0 : liftState.value);
      const scene = {
        ...layout,
        glassSettings,
        dispersion: 0,
        lift: effectiveLift,
        geometry,
        glassMix: effectiveGlassMix,
        reflection: effectiveGlassMix * glassSettings.reflection / 100,
      };
      const path = mode === 'lens' ? backdropClip(...layout.buffer, scene) : '';
      return { mode, scene, style: path ? `--lab-glass-clip:${path};` : '' };
    },
    renderPoseImmediate(frame, liftState, reflectionState) {
      if (!this.canDrawLens()) return false;
      const { mode, scene, style } = this.buildScene(frame, liftState, reflectionState);
      const outcome = this._glCanvas.draw(...this._lensLayout.buffer, mode, scene);
      if (outcome.ok) this._displayedTap = frame.gesture === 'tap' || (frame.gesture === 'idle' && !liftState.value) ? frame : null;
      if (outcome.lost) {
        patchState(this, { webglActive: false, backdropClipStyle: '' });
        return false;
      }
      if (!outcome.ok) {
        patchState(this, { webglActive: false, backdropClipStyle: '' });
        return false;
      }
      const trackingLift = Boolean(this._glassTouch?.lifted || liftState.moving || liftState.waiting || liftState.value > 0);
      const dockScale = trackingLift ? 1 + .035 * liftState.value : 1;
      const changes = {};
      if (!this.data.webglActive) changes.webglActive = true;
      if (this.data.backdropClipStyle !== style) changes.backdropClipStyle = style;
      if (this.data.dockTracksLens !== trackingLift) changes.dockTracksLens = trackingLift;
      if (this.data.dockLiftScale !== dockScale) changes.dockLiftScale = dockScale;
      if (Object.keys(changes).length) this.setData(changes);
      return outcome.drawn;
    },
    drawLensFrame(frame, liftState, reflectionState, onDraw = () => {}) {
      if (!this.canDrawLens()) return;
      const { mode, scene, style } = this.buildScene(frame, liftState, reflectionState);
      const draw = () => {
        if (!this.canDrawLens()) return;
        const outcome = this._glCanvas.draw(...this._lensLayout.buffer, mode, scene);
        if (outcome.ok) this._displayedTap = frame.gesture === 'tap' || (frame.gesture === 'idle' && !liftState.value) ? frame : null;
        if (outcome.lost) {
          patchState(this, { webglActive: false, backdropClipStyle: '' });
          if (this._indicatorVisible !== false) this.recoverLostContext();
          onDraw(false, true);
          return;
        }
        if (!outcome.ok) {
          patchState(this, { webglActive: false, backdropClipStyle: '' });
        } else if (!this.data.webglActive) {
          this.setData({ webglActive: true });
        }
        onDraw(outcome.drawn, false);
      };
      const trackingLift = Boolean(this._glassTouch?.lifted || liftState.moving || liftState.waiting || liftState.value > 0);
      const dockScale = trackingLift ? 1 + .035 * liftState.value : 1;
      const changes = {};
      if (style !== this.data.backdropClipStyle) changes.backdropClipStyle = style;
      // Commit the dock scale with the cutout for this exact canvas pose.
      if (this.data.dockTracksLens !== trackingLift) changes.dockTracksLens = trackingLift;
      if (this.data.dockLiftScale !== dockScale) changes.dockLiftScale = dockScale;
      if (!Object.keys(changes).length) {
        draw();
        return;
      }
      const commit = this._clipCommit = {};
      this.setData(changes, () => {
        if (this._clipCommit !== commit || this._indicatorDetached) return;
        this._clipCommit = null;
        draw();
        commit.resume?.();
      });
    },
    refreshLensFrame(forceImmediate = false) {
      if (this._indicatorDetached || !this.canDrawLens()) return;
      if (this._lensRun && !forceImmediate) return;
      if (this._clipCommit && !forceImmediate) {
        this._clipCommit.resume = () => this.refreshLensFrame();
        return;
      }
      const session = this.session();
      const now = this.clock();
      const liftState = session.lift.read(now);
      const frame = this.readLensFrame(liftState, now);
      const reflectionState = session.reflection.read(now);
      const shouldAnimate = this._indicatorVisible !== false && this.data.previewBlur < 0 &&
        (frame.active || liftState.moving || reflectionState.moving);
      if (forceImmediate || this._indicatorVisible === false) {
        // Prevent an older clip callback from repainting over the handoff pose.
        this._clipCommit = null;
        this.stopLensFrames();
        this.renderPoseImmediate(frame, liftState, reflectionState);
      } else if (!shouldAnimate) {
        this.drawLensFrame(frame, liftState, reflectionState);
      }
      if (shouldAnimate) this.startLensFrames();
    },
    startLensFrames(restart = false) {
      if (this._indicatorDetached || this._indicatorVisible === false || this.data.previewBlur >= 0) return;
      if (!this.canDrawLens()) return;
      if (this._lensRun && !restart) return;
      this.stopLensFrames();
      const run = this._lensRun = {};
      let frameDue = false;
      const schedule = () => {
        if (this._lensRun !== run || this._lensRaf != null) return;
        if (this._clipCommit) {
          this._clipCommit.resume = schedule;
          return;
        }
        if (!this._glCanvas?.canAnimate) {
          this.stopLensFrames();
          return;
        }
        try { this._lensRaf = this._glCanvas.requestFrame(tick); }
        catch (_) { this.stopLensFrames(); }
      };
      const tick = () => {
        if (this._lensRun !== run) return;
        this._lensRaf = null;
        if (this._indicatorDetached || this._indicatorVisible === false) {
          this.stopLensFrames();
          return;
        }
        if (this._clipCommit) {
          frameDue = true;
          return;
        }
        frameDue = false;
        const layout = this._lensLayout;
        const revision = this._lensRevision;
        const start = this.clock();
        const session = this.session();
        const liftState = session.lift.read(start);
        const frame = this.readLensFrame(liftState, start);
        const reflectionState = session.reflection.read(start);
        if (this.data.dockTracksLens && liftState.moving) schedule();
        this.drawLensFrame(frame, liftState, reflectionState, (_, lost) => {
          if (this._lensRun !== run || this._indicatorDetached || this._indicatorVisible === false) return;
          if (lost) {
            this.stopLensFrames();
            return;
          }
          if (frame.active || liftState.moving || reflectionState.moving ||
              layout !== this._lensLayout || revision !== this._lensRevision) {
            if (frameDue) tick();
            else schedule();
          } else {
            this.stopLensFrames();
          }
        });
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
      if (this._indicatorVisible !== false) this.startLensFrames();
    },
    updatePreviewBlur(value) {
      if (value >= 0) this.updateGlassStyle(value);
    },
    updateGlassStyle(value) {
      const dockGlassStyle = glassMaterialStyle(value);
      const nextSettings = settingsForBlur(value);
      const nextBackdropStyle = backdropStyle(nextSettings);
      this._glassSettings = nextSettings;
      patchState(this, { dockGlassStyle, labBackdropStyle: nextBackdropStyle });
      if (this._glCanvas?.isReady && this._lensLayout?.atlas) {
        this.refreshLensFrame(this.data.previewBlur >= 0);
      }
    },
    setDockScrollCompact(compact) {
      if (this._indicatorDetached || this._indicatorVisible === false ||
          (compact && (this._glassTouch || this.session().drag.isSnapping())) ||
          compact === this.data.compact) return;
      this.setData({ compact, dockScrollMotion: true, dockHandoff: false });
    },
    expandCompactDockFromTouch() {
      if (!this.data.compact) return;
      this.triggerEvent('expanddock');
    },
    suppressDockTap() {
      return Boolean(this._glassTouch?.lifted) || this.clock() < (this._ignoreDockTapUntil || 0);
    },
    pressGlass(event) {
      if (this.data.previewBlur >= 0 || this._indicatorDetached || this._indicatorVisible === false ||
          this.data.authBlocked || this.data.commentsOpen || this.data.composerOpen || this.data.menuOpen) return;
      if (!event.touches || event.touches.length !== 1) {
        this.cancelGlassPress();
        this._ignoreDockTapUntil = this.clock() + TAP_SUPPRESSION_MS;
        return;
      }
      this._ignoreDockTapUntil = 0;
      const { glass, index } = event.currentTarget.dataset;
      if (glass !== 'tabs' && glass !== 'compose') return;
      const { identifier, clientX, clientY } = event.touches[0];
      const tab = glass === 'tabs' ? Number(index) : -1;
      const awaitingHit = Boolean(
        this.data.webglActive && this.canDrawLens() && tab >= 0 && tab === this.data.selected &&
        typeof this.createSelectorQuery === 'function'
      );
      const touch = this._glassTouch = {
        identifier, x: clientX, y: clientY, clientX, clientY,
        tab, at: this.clock(), lifted: false, awaitingHit,
      };
      if (this._dockPressTimer) { clearTimeout(this._dockPressTimer); this._dockPressTimer = null; }
      if (!awaitingHit) this.setLensHeld(false);
      patchState(this, {
        glassPress: glass,
        glassPressedIndex: tab,
        dockPressExpanded: tab >= 0 && !awaitingHit,
        dockTracksLens: awaitingHit && this.data.dockTracksLens,
        dockLensExpanded: tab >= 0 && tab === this.data.selected,
      });
      if (awaitingHit) this.liftSelectedCapsule(touch);
    },
    liftSelectedCapsule(touch) {
      if (this._indicatorDetached || this._indicatorVisible === false || this._glassTouch !== touch ||
          !this.data.webglActive || !this._lensLayout || touch.tab !== this.data.selected) return;
      const query = this.createSelectorQuery();
      if (!query) return;
      query.select('.tab-bar').boundingClientRect(box => {
        if (this._indicatorDetached || this._indicatorVisible === false || this._glassTouch !== touch ||
            !this.data.webglActive || !this._lensLayout || touch.tab !== this.data.selected) return;
        touch.awaitingHit = false;
        const session = this.session();
        const liftState = session.lift.read();
        const frame = this.readLensFrame(liftState);
        const rect = lensGeometry(this._lensLayout, frame, frame.gesture === 'tap' ? 0 : liftState.value);
        if (!containsLensPoint(rect, box, this._lensLayout, touch)) {
          this.setLensHeld(false);
          patchState(this, { dockTracksLens: false, dockPressExpanded: true });
          if (Math.abs((touch.latest?.clientX ?? touch.clientX) - touch.clientX) > 12) this.cancelGlassPress();
          return;
        }
        session.tap.reset();
        touch.lifted = true;
        touch.at = this.clock();
        patchState(this, { dockTracksLens: true, dockLiftScale: 1 + .035 * liftState.value, dockPressExpanded: true });
        touch.layoutPixelsPerScreenPixel = this._lensLayout.layoutWidth / box.width;
        this.setLensHeld(true);
        if (touch.latest) this.moveLens(touch, touch.latest.clientX);
      }).exec();
    },
    setLensHeld(held) {
      const session = this.session();
      if (!session.lift.set(held)) return;
      if (held) session.reflection.activate();
      else session.reflection.release();
      if (this._glCanvas?.isReady && this._lensLayout?.atlas) this.requestLensFrame();
    },
    moveLens(start, clientX) {
      if (!Number.isFinite(clientX) || !this._lensLayout) return;
      const session = this.session();
      const frame = this.readLensFrame(session.lift.read());
      if (!session.drag.move(start, clientX, frame, this._lensLayout)) return;
      start.dragged = true;
      this.requestLensFrame();
    },
    moveGlassPress(event) {
      const start = this._glassTouch;
      if (!start) return;
      const touch = event.touches && event.touches.length === 1 && event.touches[0];
      if (!touch || touch.identifier !== start.identifier) {
        this.cancelGlassPress();
        return;
      }
      if (start.lifted) {
        this.moveLens(start, touch.clientX);
        return;
      }
      start.latest = touch;
      const dx = Math.abs(touch.clientX - start.clientX), dy = Math.abs(touch.clientY - start.clientY);
      if (dy > 12 || (dx > 12 && !start.awaitingHit)) this.cancelGlassPress();
    },
    releaseGlass(event) {
      const start = this._glassTouch;
      if (!start || (event.touches || []).some(touch => touch.identifier === start.identifier)) return;
      let navigatedByDrag = false;
      if (start.dragged) {
        const last = event.changedTouches?.find(touch => touch.identifier === start.identifier);
        if (last) this.moveLens(start, last.clientX);
        navigatedByDrag = this.finishLensDrag(false);
      }
      if (!navigatedByDrag && this.data.compact && (start.dragged || (start.lifted && start.tab === this.data.selected))) {
        this.expandCompactDockFromTouch();
      }
      const holdRise = Boolean(this.data.webglActive && start.tab >= 0 && !start.dragged);
      const releaseDelay = holdRise ? Math.max(0, DOCK_PRESS_RISE_MS - (this.clock() - start.at)) : 0;
      this.clearGlassPress(releaseDelay, !navigatedByDrag);
    },
    cancelGlassPress() {
      if (this._glassTouch) this._ignoreDockTapUntil = this.clock() + TAP_SUPPRESSION_MS;
      if (this._glassTouch?.dragged) this.finishLensDrag(true);
      this.clearGlassPress(0, true);
    },
    finishLensDrag(cancelled) {
      const session = this.session();
      const from = this.readLensFrame(session.lift.read());
      const current = this.data.selected;
      if (cancelled || current < 0 || this.data.previewBlur >= 0) {
        this.settleDragOnCurrent(current, from);
        return false;
      }
      if (this.data.authBlocked || this.data.commentsOpen || this.data.composerOpen) {
        this.settleDragOnCurrent(current, from);
        return false;
      }
      if (this.data.menuOpen) {
        this.closeProfileMenu();
        this.settleDragOnCurrent(current, from);
        return false;
      }
      const index = nearestTab(from.position, this.data.items, this.data.publishSlot, current);
      if (!Number.isInteger(index) || !this.data.items[index] || index === current) {
        this.settleDragOnCurrent(current, from);
        return false;
      }
      this.triggerEvent('tabselect', { index });
      return true;
    },
    settleDragOnCurrent(index, from) {
      if (index < 0) {
        this.session().drag.reset();
        return;
      }
      this.stopIndicator(false);
      this.session().settleCurrentDrag(index, this.data.publishSlot, from);
      const { position } = this._selection.read(index);
      patchState(this, {
        selected: index,
        indicatorAnimating: false,
        indicatorPosition: position,
        indicatorTo: position,
        indicatorMotionStyle: '',
      });
      if (this._glCanvas?.isReady && this._lensLayout?.atlas) this.requestLensFrame();
    },
    clearGlassPress(releaseDelay = 0, releaseLens = true) {
      if (this._glassTouch?.lifted) this._ignoreDockTapUntil = this.clock() + TAP_SUPPRESSION_MS;
      this._glassTouch = null;
      if (this._dockPressTimer) { clearTimeout(this._dockPressTimer); this._dockPressTimer = null; }
      patchState(this, {
        glassPress: '',
        glassPressedIndex: -1,
        dockLensExpanded: releaseDelay > 0 && this.data.dockLensExpanded,
        dockPressExpanded: releaseDelay > 0,
      });
      if (releaseDelay > 0) {
        this._dockPressTimer = setTimeout(() => {
          this._dockPressTimer = null;
          if (this._indicatorDetached) return;
          if (releaseLens) this.setLensHeld(false);
          patchState(this, { dockPressExpanded: false, dockLensExpanded: false });
        }, releaseDelay);
      } else if (releaseLens) {
        this.setLensHeld(false);
      }
    },
    stopIndicator(resetView = true) {
      this._indicatorEpoch = (this._indicatorEpoch || 0) + 1;
      this._indicatorFlight = null;
      if (this._indicatorTimer) { clearTimeout(this._indicatorTimer); this._indicatorTimer = null; }
      if (resetView && this._indicatorVisible !== false && !this._indicatorDetached && (this.data.indicatorAnimating || this.data.dockHandoff))
        this.setData({ indicatorAnimating: false, dockHandoff: false });
    },
    paintSelection(index, patch = {}, onPaint) {
      if (!this._selection || this._indicatorDetached || !this.data.items[index]) return;
      const state = this._selection.read(index), key = `${index}:${state.id}${state.waiting ? ':waiting' : ''}`;
      // 交接首帧由来源底栏的尺寸决定，目标页缓存的缩小状态不能盖过它。
      if (state.waiting) patch = { ...patch, compact: false, dockScrollMotion: false };
      if (this._indicatorFlight === key) {
        if (onPaint) this.setData({ ...patch, indicatorPosition: state.position }, onPaint);
        else if (Object.keys(patch).length) this.setData(patch);
        if (this._glCanvas?.isReady && this._lensLayout?.atlas) this.refreshLensFrame();
        return;
      }
      this.stopIndicator(false);
      this._indicatorFlight = key;
      const epoch = this._indicatorEpoch;
      const dockScaleFrom = state.scaleFrom ?? 1;
      const dockHandoff = dockScaleFrom < 1;
      if (!state.active) {
        this.setData({
          ...patch, dockHandoff, dockScaleFrom, selected: index,
          indicatorScale: state.waiting ? `scale(${state.scaleX},${state.scaleY})` : 'scale(1,1)',
          indicatorMotionStyle: state.waiting ? state.motionStyle : '',
          indicatorAnimating: false, indicatorPosition: state.position,
        }, onPaint);
        if (this._glCanvas?.isReady && this._lensLayout?.atlas) this.refreshLensFrame(state.waiting);
        return;
      }
      this._indicatorTimer = setTimeout(() => {
        if (epoch !== this._indicatorEpoch || this._indicatorDetached || this._indicatorVisible === false) return;
        this._indicatorTimer = null;
        this.setData({
          indicatorAnimating: false,
          indicatorPosition: state.to, indicatorScale: 'scale(1,1)', indicatorMotionStyle: '', dockHandoff: false,
        });
        this._indicatorFlight = `${index}:0`;
      }, state.duration - state.elapsed);
      this.setData({
        ...patch, dockHandoff, dockScaleFrom, selected: index,
        indicatorAnimating: true, indicatorPosition: state.position, indicatorScale: 'scale(1,1)', indicatorMotionStyle: state.motionStyle,
        indicatorTo: state.to, indicatorDuration: state.duration, indicatorDelay: -state.elapsed || 0, indicatorVariant: !this.data.indicatorVariant,
      }, onPaint);
      if (this._glCanvas?.isReady && this._lensLayout?.atlas) this.startLensFrames(true);
    },
    initializeTab(index) {
      if (this.data.selected < 0) this.paintSelection(index);
    },
    syncFromPage(index, values) {
      this.initializeTab(index);
      if (this.data.selected === index) patchState(this, values);
    },
    selectTab(index, previous) {
      if (!this._selection || !this.data.items[index]) return;
      const optical = this.data.webglActive;
      const wasCompact = this.data.compact;
      // Only the CSS renderer needs CSS keyframes. The optical renderer uses the drawn pose.
      if (!optical) {
        const id = this._selection.begin(previous, index, wasCompact);
        this._selection.start(index, id);
      }
      const session = this.session();
      const lift = session.lift.read();
      const from = this.readLensFrame(lift);
      if (from.gesture === 'drag' || session.drag.isSnapping()) {
        session.beginDragSnapSwitch({ target: index, publishSlot: this.data.publishSlot, from });
      } else {
        session.beginTapSwitch({
          previous, target: index, publishSlot: this.data.publishSlot,
          itemCount: this.data.items.length, layout: this._lensLayout,
          displayed: this.data.webglActive ? this._displayedTap : null,
        });
      }
      this._clipCommit = null;
      this.stopLensFrames();
      const values = {
        compact: false, dockScrollMotion: wasCompact, authBlocked: false, commentsOpen: false,
        composerOpen: false, sheetCoversDock: false, menuOpen: false, menuInstant: true,
      };
      if (optical) {
        this.stopIndicator(false);
        this.setData({ ...values, selected: index, dockHandoff: false, indicatorAnimating: false,
          indicatorPosition: (index < this.data.publishSlot ? index : index + 1) * 100 });
        this.startLensFrames();
      } else this.paintSelection(index, values);
    },
    stopMenuTouch() {},
    closeProfileMenu() { this.triggerEvent('closemenu'); },
    openComposer() {
      if (this._indicatorVisible === false || this.data.previewBlur >= 0 || this.suppressDockTap() || this.data.authBlocked ||
          this.data.commentsOpen || this.data.composerOpen) return;
      if (this.data.menuOpen) return this.closeProfileMenu();
      this.triggerEvent('compose');
    },
    switchTab(event) {
      if (this._indicatorVisible === false || this.data.previewBlur >= 0 || this.suppressDockTap() || this.data.authBlocked ||
          this.data.commentsOpen || this.data.composerOpen) return;
      if (this.data.menuOpen) return this.closeProfileMenu();
      const index = Number(event.currentTarget.dataset.index);
      if (this.data.items[index] && index !== this.data.selected) this.triggerEvent('tabselect', { index });
    },
  },
});
