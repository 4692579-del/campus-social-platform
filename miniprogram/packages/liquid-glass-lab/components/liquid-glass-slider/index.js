const { patchState } = require('../../../../utils/tab-page-layout');
const { createSliderWebgl } = require('./slider-renderer');
const { createSliderSession, frameMethods } = require('./slider-motion');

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
    position(next) {
      if (this._detached || !this._lensLayout) return;
      this.session().sync(next);
      this.requestLensFrame();
    },
    snapped() { this.requestLensFrame(); },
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
      this.stopLensFrames();
      if (this._lensLayout) this.session().reset(this._lensLayout, this.data.position);
    },
    resize() {
      this.stopLensFrames();
      if (!this._detached && this._pageVisible !== false) this.measureCanvas(true);
    },
  },
  methods: {
    ...frameMethods,
    isInteractiveVisible() { return !this._detached && this._pageVisible !== false; },
    session() {
      return (this._session ||= createSliderSession());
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
        if (!this.isInteractiveVisible() || version !== this._measureVersion || !rows) return;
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
        if (!this._glCanvas.isReady || !this._glCanvas.canAnimate) {
          this.setWebglActive(false);
          return;
        }

        const width = parseFloat(canvasBox.width);
        const height = parseFloat(canvasBox.height);
        const layoutWidth = parseFloat(rootBox.width);
        const layoutHeight = parseFloat(rootBox.height);
        if (!(width >= 1 && height >= 1 && layoutWidth > 0 && layoutHeight > 0)) return;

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
          };
          this.session().reset(this._lensLayout, this.data.position);
        }
        this.refreshLensFrame(true);
      });
    },
    drawPose() {
      const layout = this._lensLayout;
      const frame = this.session().read();
      const result = this._glCanvas.draw(...layout.buffer, { ...layout, frame, snapped: this.data.snapped });
      if (result.ok) this._presented = frame;
      this.setWebglActive(result.ok);
      if (result.lost) this.recoverLostContext();
      return result.ok && frame.active;
    },
    hitsThumb(x) {
      const frame = this._presented;
      return !!frame && Math.abs(x - frame.center) <= Math.max(48, frame.lens.w) / 2;
    },
    presentedValue() {
      return this.data.webglActive ? this.session().presented() : undefined;
    },
    onPressStart({ position, targetPosition = position, grabbedThumb }) {
      if (!this.isInteractiveVisible() || !this.data.webglActive) return;
      this.session().aim(targetPosition, grabbedThumb, true);
      this.requestLensFrame();
    },
    onDragMove({ position, rawPosition }) {
      if (!this.isInteractiveVisible() || !this.data.webglActive) return;
      this.session().aim(position, true, true, rawPosition);
      this.requestLensFrame();
    },
    onPressEnd({ position, dragged, grabbedThumb }) {
      if (!this.isInteractiveVisible() || !this.data.webglActive) return;
      this.session().aim(position, dragged || grabbedThumb, false);
      this.requestLensFrame();
    },
    onPressCancel({ position, immediate }) {
      if (this._detached || !this._lensLayout) return;
      if (immediate === true || !this.isInteractiveVisible()) {
        this.session().reset(this._lensLayout, position);
        this.refreshLensFrame(true);
      } else {
        this.session().aim(position, true, false);
        this.requestLensFrame();
      }
    },
    onTapJump({ to }) {
      if (!this.isInteractiveVisible() || !this.data.webglActive) return;
      this.session().aim(to, false, false);
      this.requestLensFrame();
    },
  },
});
