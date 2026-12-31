const { patchState } = require('../../utils/tab-page-layout');
const { createTabsWebgl } = require('./tabs-renderer');
const { createTabsSession, frameMethods } = require('./tabs-motion');

const TAP_SUPPRESSION_MS = 420;

const DEFAULT_TABS = [
  { key: 'square', label: '动态广场' },
  { key: 'campus', label: '校园圈' },
  { key: 'following', label: '关注' },
];

Component({
  properties: {
    compact: { type: Boolean, value: false },
    leftRpx: { type: Number, value: -1 },
    glassTrack: { type: Boolean, value: false },
    tabs: { type: Array, value: DEFAULT_TABS },
    activeKey: { type: String, value: 'square' },
    activeIndex: { type: Number, value: 0 },
    active: { type: Boolean, value: true },
    blocked: { type: Boolean, value: false },
  },
  data: {
    webglActive: false,
    canvasMounted: true,
    trackWidth: 0,
    trackLeft: 0,
    pageHidden: false,
  },
  observers: {
    activeIndex(index) {
      if (this._detached || !this._lensLayout) return;
      if (this._internalIndexTarget === index) {
        this._internalIndexTarget = -1;
        return;
      }
      this._internalIndexTarget = -1;
      if (this._glassTouch) this.cancelTouchPress();
      if (!this.isInteractiveVisible() || !this.data.tabs[index]) {
        this.session().reset(this._lensLayout, index);
      } else {
        this.session().select(index);
      }
      this.requestLensFrame();
    },
    tabs() {
      if (this._detached || !this._lensLayout) return;
      const previous = this._lensLayout.tabs;
      if (previous.length === this.data.tabs.length &&
          previous.every((t, i) => t.key === this.data.tabs[i].key && t.label === this.data.tabs[i].label)) return;
      const updatingValues = previous.length === this.data.tabs.length &&
        previous.every((t, i) => t.dynamic && t.key === this.data.tabs[i].key);
      if (!updatingValues) this.cancelTouchPress();
      this._lensLayout = { ...this._lensLayout, tabs: this.data.tabs };
      if (!updatingValues) this.session().reset(this._lensLayout, this.data.activeIndex);
      this._glCanvas?.invalidate();
      this.refreshLensFrame(true);
    },
    active(isActive) {
      if (this._detached) return;
      if (!isActive) {
        this.onDeactivated();
        // 个人主页只为当前板块保留画布，离场的板块用原生胶囊完成横移。
        if (this.data.compact) {
          this.disposeWebgl(true);
          this._lensLayout = null;
          patchState(this, { webglActive: false });
        }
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
      this.stopLensFrames();
      this.disposeWebgl(true);
    },
  },
  pageLifetimes: {
    show() {
      this._pageVisible = true;
      patchState(this, { pageHidden: false });
      if (this.data.active) this.onActivated();
    },
    hide() {
      this._pageVisible = false;
      patchState(this, { pageHidden: true });
      this.onDeactivated();
    },
    resize() {
      if (this._glassTouch) this.cancelTouchPress();
      this._rootRect = null;
      if (this.isInteractiveVisible()) this.measureCanvas(true);
    },
  },
  methods: {
    ...frameMethods,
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
      if (this._glassTouch) this._ignoreTapUntil = this.clock() + TAP_SUPPRESSION_MS;
      this._glassTouch = null;
      this._internalIndexTarget = -1;
      if (this._lensLayout) this.session().reset(this._lensLayout, this.data.activeIndex);
    },
    ensureCanvasHealthy() {
      if (!this.isInteractiveVisible() || typeof this.createSelectorQuery !== 'function') return;
      if (this._lensLayout && this._glCanvas?.isContextLost()) {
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
      query.select('.hgt-root').boundingClientRect();
      query.exec(rows => {
        if (!this.isInteractiveVisible() || version !== this._measureVersion || !rows) return;
        const [canvasBox, rootBox] = rows;
        // Both the view-layer pill and the canvas use logical screen pixels.
        const layoutWidth = parseFloat(rootBox?.width);
        const layoutHeight = parseFloat(rootBox?.height);
        let left = parseFloat(rootBox?.left);
        const top = parseFloat(rootBox?.top);
        let dpr = 1, windowWidth = 375;
        try {
          const info = wx.getWindowInfo();
          dpr = info.pixelRatio || 1;
          windowWidth = info.windowWidth || info.screenWidth || 375;
          // 首页和消息页的标签栏都在窗口水平居中。首次测量可能包含切页动画的 25vw 位移。
          if (this.data.leftRpx >= 0) left = windowWidth * this.data.leftRpx / 750;
          else if (info.windowWidth >= layoutWidth) left = (info.windowWidth - layoutWidth) / 2;
        } catch (_) {}
        if (!(layoutWidth > 0 && layoutHeight > 0 && Number.isFinite(left) && Number.isFinite(top))) return;
        this._rootRect = { left, top, width: layoutWidth, height: layoutHeight };
        patchState(this, { trackWidth: layoutWidth, trackLeft: left });
        if (!canvasBox?.node) return;

        if (!this._glCanvas || this._canvasNode !== canvasBox.node) {
          this.disposeWebgl(false);
          this._canvasNode = canvasBox.node;
          this._glCanvas = createTabsWebgl(canvasBox.node, typeof wx !== 'undefined' ? wx : null);
          if (typeof canvasBox.node.addEventListener === 'function') {
            this._onContextLost = event => {
              event?.preventDefault?.();
              if (this._detached) return;
              this.onDeactivated();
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
        if (!this._glCanvas.isReady || !this._glCanvas.canAnimate) {
          patchState(this, { webglActive: false });
          return;
        }

        const width = parseFloat(canvasBox.width);
        const height = parseFloat(canvasBox.height);
        if (!(width >= 1 && height >= 1)) return;
        const buffer = [Math.round(width * dpr), Math.round(height * dpr)];
        if (resize || !this._lensLayout || this._lensLayout.layoutWidth !== layoutWidth) {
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
          this.session().reset(this._lensLayout, this.data.activeIndex);
        }
        this.refreshLensFrame(true);
      });
    },
    setWebglActive(webglActive) {
      patchState(this, { webglActive });
    },
    drawPose() {
      const frame = this.session().read();
      const layout = this._lensLayout;
      const scene = { ...layout, frame, glassTrack: this.data.glassTrack, selected: !!this.data.tabs[this.data.activeIndex] };
      const result = this._glCanvas.draw(...layout.buffer, scene);
      this.setWebglActive(result.ok);
      if (result.lost) this.recoverLostContext();
      return result.ok && frame.active;
    },
    finishFallbackDrag({ index, from }) {
      if (this.data.webglActive || from !== this.data.activeIndex) return;
      this._ignoreTapUntil = this.clock() + TAP_SUPPRESSION_MS;
      this.choose(index, 'drag', false);
    },
    onTabTouchStart(event) {
      if (!this.isInteractiveVisible() || this.data.blocked) return;
      if (!this.data.webglActive) { this._ignoreTapUntil = 0; return; }
      if (event.touches?.length !== 1) {
        this.cancelTouchPress();
        return;
      }
      this._ignoreTapUntil = 0;
      const tab = Number(event.currentTarget.dataset.index);
      const point = event.touches[0];
      const rect = this._rootRect;
      const start = point.clientX ?? point.pageX;
      if (!rect || !this.data.tabs[tab] || !Number.isFinite(start)) return;
      const touch = this._glassTouch = {
        tab, id: point.identifier, start, startY: point.clientY, target: tab,
        scale: this._lensLayout.layoutWidth / rect.width,
        lifted: tab === this.data.activeIndex, moved: false,
      };
      if (touch.lifted) this.trackFinger(touch, point);
    },
    trackFinger(touch, point) {
      const clientX = point.clientX ?? point.pageX;
      if (!Number.isFinite(clientX)) return;
      const dx = (clientX - touch.start) * touch.scale;
      const x = (clientX - this._rootRect.left) * touch.scale;
      touch.moved ||= Math.abs(dx) >= 4;
      // 点按以实际命中的按钮为准，只有拖动才按落点重新选栏。
      touch.target = touch.moved ? this.session().indexAt(x) : touch.tab;
      if (touch.lifted) {
        this.session().drag(touch.tab, dx, x);
        this.requestLensFrame();
      } else {
        const rect = this._rootRect;
        touch.outside = x < -70 || x > this._lensLayout.layoutWidth + 70 ||
          // 吸顶后初始测量的 top 已失效，以本次触摸的起点为准。
          (this.data.compact ? Math.abs(point.clientY - touch.startY) > 70 :
            point.clientY < rect.top - 70 || point.clientY > rect.top + rect.height + 70);
      }
    },
    onTabTouchMove(event) {
      const touch = this._glassTouch;
      if (!touch) return;
      const finger = event.touches?.[0];
      if (event.touches?.length !== 1 || finger.identifier !== touch.id) return this.cancelTouchPress();
      this.trackFinger(touch, finger);
    },
    onTabTouchEnd(event) {
      const touch = this._glassTouch;
      if (!touch || event.touches?.some(t => t.identifier === touch.id)) return;
      const end = event.changedTouches?.find(t => t.identifier === touch.id);
      if (end) this.trackFinger(touch, end);
      this._glassTouch = null;
      this._ignoreTapUntil = this.clock() + TAP_SUPPRESSION_MS;
      const target = touch.outside ? this.data.activeIndex : touch.target;
      this.choose(target, touch.moved ? 'drag' : 'tap', touch.lifted);
    },
    onTabTouchCancel() { this.cancelTouchPress(); },
    cancelTouchPress() {
      if (!this._glassTouch) return;
      this._ignoreTapUntil = this.clock() + TAP_SUPPRESSION_MS;
      this._glassTouch = null;
      this.session().select(this.data.activeIndex);
      this.requestLensFrame();
    },
    onTabTap(event) {
      if (this._glassTouch || this.clock() < (this._ignoreTapUntil || 0)) return;
      this.choose(Number(event.currentTarget.dataset.index), 'tap', false);
    },
    choose(index, source, lifted) {
      if (!this.isInteractiveVisible() || this.data.blocked || !this.data.tabs[index]) return;
      const changed = index !== this.data.activeIndex;
      if (this.data.webglActive && (changed || lifted)) {
        this.session().select(index, !lifted && changed);
        this.requestLensFrame();
      }
      if (!changed) return;
      this._internalIndexTarget = index;
      this.triggerEvent('change', { key: this.data.tabs[index].key, index, source });
    },
  },
});
