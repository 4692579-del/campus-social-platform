const tabSelection = require('../utils/tab-selection');
const { glassMaterialStyle } = require('../utils/dock-transparency');
const { DEFAULT_BLUR, readBlur, observeBlur } = require('../utils/dock-blur');
const { patchState } = require('../utils/tab-page-layout');
const { GLASS_DEFAULTS, settingsForBlur, backdropStyle } = require('./glass-settings');
const { loadDockTexture, getCachedDockAtlas } = require('./dock-texture');
const { createDockWebgl } = require('./liquid-glass-renderer');
const { backdropClip } = require('./dock-clip');
const { dockMetrics } = require('./dock-motion');
const { createDockSession } = require('./dock-session');

const TAP_SUPPRESSION_MS = 450;

Component({
  properties: {
    metrics: { type: Array, value: [] },
    inline: Boolean,
    metricIndex: { type: Number, value: 0 },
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
    dockTransform: 'none',
    dockLensExpanded: false,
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
      { label: '通知', path: '/pages/messages/index', icon: 'bell' },
      { label: '搜索', path: '/pages/search/index', icon: 'search' },
    ],
  },
  observers: {
    'metrics, metricIndex'() {
      if (this._metricMode && !this._indicatorDetached) this.syncMetrics();
    },
    sheetCoversDock(covered) {
      if (covered && (this._glassTouch || this._lensRun || this._clipCommit)) this.resetDockMotion();
    },
    'authBlocked, commentsOpen, composerOpen, menuOpen'() {
      if (this.data.authBlocked || this.data.commentsOpen || this.data.composerOpen || this.data.menuOpen) {
        this.resetDockMotion();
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
      if (this.data.metrics?.length) {
        this._metricMode = true;
        this._indicatorVisible = true;
        this._session = createDockSession();
        this.syncMetrics();
        this.updateGlassStyle(readBlur(wx));
        this._stopObservingBlur = observeBlur(value => this.updateGlassStyle(value));
        return;
      }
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
      this.resetDockMotion();
      this.stopIndicator(false);
    },
    resize() {
      this.resetDockMotion();
      this.measureCanvas(true);
    },
  },
  methods: {
    syncMetrics() {
      const { metrics, metricIndex:index, selected } = this.data;
      if (!metrics[index]) return;
      const key = JSON.stringify(metrics.map(({label,value,icon})=>[label,value,icon]));
      const changed = this._dockAtlas !== key;
      if (!changed && index === selected) return;
      this._dockAtlas = key;
      const patch = { selected:index, indicatorPosition:index*100 };
      if (changed) {
        const items = metrics.map(m => ({ ...m, path:m.label }));
        // The sentinel after the last cell leaves no gap for the publish button.
        Object.assign(patch, { items, publishSlot:items.length, dockSlotCount:items.length });
        // Keep the layout identity so a data refresh cannot reset a live drag.
        if (this._lensLayout) Object.assign(this._lensLayout, { items, atlas:key, metricKey:key });
      }
      if (this._lensLayout && index !== selected) {
        this.session().select(this._lensLayout, selected, index);
      }
      this.setData(patch);
      if (this._lensLayout) this.refreshLensFrame(true);
    },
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
    abandonLens() {
      this._clipCommit = null;
      this.stopLensFrames();
      this.clearGlassPress();
      this.session().reset(this._lensLayout, this.data.selected);
      patchState(this, { webglActive: false, backdropClipStyle: '', dockTracksLens: false, dockTransform: 'none' });
    },
    recoverLostContext() {
      if (this._recoveringContext || this._indicatorDetached) return;
      this._recoveringContext = true;
      this.abandonLens();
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
      query.select('.tab-bar').fields({ computedStyle: ['width', 'height', 'animationDuration'] });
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
              this.abandonLens();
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
            metricKey: this._metricMode ? this._dockAtlas : undefined,
            buffer,
            reduced: ['0.001s', '1ms'].includes(barBox.animationDuration) || !this._glCanvas.canAnimate,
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
        patchState(this, { labBackdropStyle: backdropStyle(this._glassSettings, this._lensLayout) });
        if (this._dockAtlas) {
          this._lensLayout.atlas = this._dockAtlas;
          this.refreshLensFrame(true);
        }
      });
    },
    resetDockMotion() {
      this._clipCommit = null;
      this.stopLensFrames();
      this.clearGlassPress();
      this.session().reset(this._lensLayout, this.data.selected);
      if (this._indicatorVisible !== false && this._glCanvas?.isReady && this._lensLayout?.atlas) {
        this.refreshLensFrame(true);
      } else patchState(this, { backdropClipStyle: '', dockTracksLens: false, dockTransform: 'none' });
    },
    refreshLensFrame(immediate = false) {
      if (this._indicatorDetached || this._indicatorVisible === false || !this.canDrawLens()) return;
      if (immediate) {
        this._clipCommit = null;
        this.stopLensFrames();
      } else if (this._lensRun || this._clipCommit) return;
      const layout = this._lensLayout;
      const frame = this.session().read(layout, this.data.selected);
      const selected = this.data.selected >= 0;
      const scene = { ...layout, selected, frame };
      const path = selected ? backdropClip(scene) : '';
      const style = path ? `--lab-glass-clip:${path};` : '';
      const sx = frame.scale.toFixed(4), sy = frame.scaleY.toFixed(4);
      const tx = frame.tx.toFixed(2), ty = frame.ty.toFixed(2);
      const transformed = Number(sx) !== 1 || Number(sy) !== 1 || Number(tx) !== 0 || Number(ty) !== 0;
      const transform = transformed ? `translate(${tx}px,${ty}px) scale(${sx},${sy})` : 'none';
      const changes = {};
      if (style !== this.data.backdropClipStyle) changes.backdropClipStyle = style;
      if (transform !== this.data.dockTransform) changes.dockTransform = transform;
      if (transformed !== this.data.dockTracksLens) changes.dockTracksLens = transformed;
      const draw = () => {
        if (!this.canDrawLens()) return;
        const result = this._glCanvas.draw(...layout.buffer, selected ? 'lens' : 'reference', scene);
        if (!result.ok) {
          if (result.lost) this.recoverLostContext();
          else this.abandonLens();
          return;
        }
        this._displayedFrame = frame;
        if (!this.data.webglActive) changes.webglActive = true;
        if (immediate || !this.data.webglActive) patchState(this, changes);
        if (frame.active && !layout.reduced) this.requestLensFrame();
      };
      if (immediate || !Object.keys(changes).length) return draw();
      // One native commit at most. The mask must have landed before painting
      // its matching GL pose. Keep an intervening retarget on the same spring.
      const commit = this._clipCommit = {};
      this.setData(changes, () => {
        if (this._clipCommit !== commit || this._indicatorDetached || this._indicatorVisible === false) return;
        this._clipCommit = null;
        draw();
        if (commit.resume) this.requestLensFrame();
      });
    },
    stopLensFrames() {
      if (this._lensRaf != null && this._glCanvas) {
        try { this._glCanvas.cancelFrame(this._lensRaf); } catch (_) {}
      }
      this._lensRaf = null;
      this._lensRun = null;
    },
    requestLensFrame() {
      if (this._indicatorDetached || this._indicatorVisible === false || this._lensRun || !this.canDrawLens()) return;
      if (this._clipCommit) { this._clipCommit.resume = true; return; }
      if (this._lensLayout.reduced || !this._glCanvas.canAnimate) return this.refreshLensFrame(true);
      const run = this._lensRun = {};
      try {
        this._lensRaf = this._glCanvas.requestFrame(() => {
          if (this._lensRun !== run) return;
          this._lensRun = this._lensRaf = null;
          this.refreshLensFrame();
        });
      } catch (_) {
        this.abandonLens();
      }
    },
    updatePreviewBlur(value) {
      if (value >= 0) this.updateGlassStyle(value);
    },
    updateGlassStyle(value) {
      const dockGlassStyle = glassMaterialStyle(value);
      const nextSettings = settingsForBlur(value);
      const nextBackdropStyle = backdropStyle(nextSettings, this._lensLayout);
      this._glassSettings = nextSettings;
      patchState(this, { dockGlassStyle, labBackdropStyle: nextBackdropStyle });
      if (this._glCanvas?.isReady && this._lensLayout?.atlas) {
        this.refreshLensFrame(this.data.previewBlur >= 0);
      }
    },
    setDockScrollCompact(compact) {
      if (this._indicatorDetached || this._indicatorVisible === false ||
          (compact && (this._glassTouch || this.session().isMoving())) ||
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
      if (this.data.sheetCoversDock || this.data.previewBlur >= 0 || this._indicatorDetached || this._indicatorVisible === false ||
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
      const layout = this._lensLayout;
      const lifted = !!(this.data.items[tab] && this.data.selected >= 0 && this.data.webglActive && this.canDrawLens());
      const touch = this._glassTouch = { identifier, clientX, clientY, tab, lifted };
      if (this._metricMode && !lifted) {
        const query = this.createSelectorQuery();
        query.select('.tab-items').boundingClientRect(rect => {
          if (this._glassTouch !== touch || !rect?.width) return;
          touch.slot = rect.width / this.data.items.length;
          touch.left = rect.left;
        });
        query.exec();
      }
      patchState(this, {
        glassPress: glass, glassPressedIndex: tab,
        dockPressExpanded: tab >= 0 && !lifted,
        dockLensExpanded: !lifted && tab >= 0 && tab === this.data.selected,
      });
      if (!lifted) return;
      this.session().start(layout, this.data.selected, tab);
      this.requestLensFrame();
      touch.layoutPixelsPerScreenPixel = this.data.compact ? 1.25 : 1;
      touch.anchor = dockMetrics(layout).center(tab);
      touch.anchorY = layout.layoutHeight / 2;
      const query = this.createSelectorQuery();
      if (!query) return;
      query.select('.tab-bar').boundingClientRect(box => {
        if (this._glassTouch !== touch || !box?.width || this._indicatorDetached) return;
        touch.layoutPixelsPerScreenPixel = layout.layoutWidth / box.width;
        touch.anchor = (clientX - box.left) * touch.layoutPixelsPerScreenPixel;
        if (box.height) touch.anchorY = (clientY - box.top) * layout.layoutHeight / box.height;
        this.moveLens(touch, touch.latest || touch);
      });
      query.exec();
    },
    moveLens(start, point) {
      const x = point.clientX;
      if (!Number.isFinite(x) || !this._lensLayout) return;
      const dx = (x - start.clientX) * start.layoutPixelsPerScreenPixel;
      const dy = ((point.clientY ?? start.clientY) - start.clientY) * start.layoutPixelsPerScreenPixel;
      if (start !== point) start.latest = point;
      this.session().contactPoint(start.anchor + dx, start.anchorY + dy, dx, dy);
      if (start.dragged || Math.abs(dx) >= 4) {
        start.dragged = true;
        this.session().drag(dx, start.anchor + dx);
      }
      this.requestLensFrame();
    },
    moveGlassPress(event) {
      const start = this._glassTouch;
      if (!start) return;
      const touch = event.touches && event.touches.length === 1 && event.touches[0];
      if (!touch || touch.identifier !== start.identifier) return this.cancelGlassPress();
      if (start.lifted) return this.moveLens(start, touch);
      if (this._metricMode && !start.slot) return;
      if (start.slot && Math.abs(touch.clientY - start.clientY) < 32) {
        if (Math.abs(touch.clientX - start.clientX) >= 4) start.dragged = true;
        if (start.dragged) {
          const index = Math.max(0, Math.min(this.data.items.length-1, Math.floor((touch.clientX-start.left)/start.slot)));
          patchState(this, { indicatorPosition:index*100 });
        }
        return;
      }
      if (Math.abs(touch.clientY - start.clientY) > 12 || Math.abs(touch.clientX - start.clientX) > 12) {
        this.cancelGlassPress();
      }
    },
    releaseGlass(event) {
      const start = this._glassTouch;
      if (!start || (event.touches || []).some(touch => touch.identifier === start.identifier)) return;
      if (!start.lifted) {
        if (start.slot && start.dragged) {
          this._ignoreDockTapUntil = this.clock() + TAP_SUPPRESSION_MS;
          const index = this.data.indicatorPosition/100;
          if (index !== this.data.selected) this.triggerEvent('tabselect', { index });
        }
        return this.clearGlassPress();
      }
      const last = event.changedTouches?.find(touch => touch.identifier === start.identifier);
      if (last) this.moveLens(start, last);
      const blocked = this.data.authBlocked || this.data.commentsOpen || this.data.composerOpen ||
        this.data.menuOpen || this.data.sheetCoversDock || this._indicatorVisible === false;
      const index = this.session().finish(blocked);
      this.clearGlassPress();
      if (!blocked && this.data.items[index] && index !== this.data.selected) {
        this.triggerEvent('tabselect', { index });
      } else if (!blocked && this.data.compact) this.expandCompactDockFromTouch();
      this.requestLensFrame();
    },
    cancelGlassPress() {
      if (this._glassTouch?.slot) patchState(this, { indicatorPosition:this.data.selected*100 });
      if (this._glassTouch) this._ignoreDockTapUntil = this.clock() + TAP_SUPPRESSION_MS;
      if (this._glassTouch?.lifted) {
        this.session().finish(true);
        this.requestLensFrame();
      }
      this.clearGlassPress();
    },
    clearGlassPress() {
      if (this._glassTouch?.lifted) this._ignoreDockTapUntil = this.clock() + TAP_SUPPRESSION_MS;
      this._glassTouch = null;
      patchState(this, { glassPress: '', glassPressedIndex: -1, dockLensExpanded: false, dockPressExpanded: false });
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
      if (this._glCanvas?.isReady && this._lensLayout?.atlas) this.requestLensFrame();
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
      if (optical) this.session().select(this._lensLayout, previous, index);
      else this.session().reset(this._lensLayout, index);
      const values = {
        compact: false, dockScrollMotion: wasCompact, authBlocked: false, commentsOpen: false,
        composerOpen: false, sheetCoversDock: false, menuOpen: false, menuInstant: true,
      };
      if (optical) {
        this.stopIndicator(false);
        this.setData({ ...values, selected: index, dockHandoff: false, indicatorAnimating: false,
          indicatorPosition: (index < this.data.publishSlot ? index : index + 1) * 100 });
        this.requestLensFrame();
      } else this.paintSelection(index, values);
    },
    stopMenuTouch() {},
    closeProfileMenu() { this.triggerEvent('closemenu'); },
    openComposer() {
      if (this._indicatorDetached || this.data.sheetCoversDock || this._indicatorVisible === false || this.data.previewBlur >= 0 || this.suppressDockTap() || this.data.authBlocked ||
          this.data.commentsOpen || this.data.composerOpen) return;
      if (this.data.menuOpen) return this.closeProfileMenu();
      this.triggerEvent('compose');
    },
    switchTab(event) {
      if (this._indicatorDetached || this.data.sheetCoversDock || this._indicatorVisible === false || this.data.previewBlur >= 0 || this.suppressDockTap() || this.data.authBlocked ||
          this.data.commentsOpen || this.data.composerOpen) return;
      if (this.data.menuOpen) return this.closeProfileMenu();
      const index = Number(event.currentTarget.dataset.index);
      if (this.data.items[index] && index !== this.data.selected) this.triggerEvent('tabselect', { index });
    },
  },
});
