const { createRenderer } = require('./renderer');

const mountedCards = new Set();
let pendingFrame;

function requestFrame() {
  if (pendingFrame || !mountedCards.size) return;
  const node = mountedCards.values().next().value._node;
  const frame = pendingFrame = { node };
  frame.handle = node.requestAnimationFrame(() => {
    if (pendingFrame !== frame) return;
    pendingFrame = null;
    const now = Date.now();
    for (const card of mountedCards) card.drawBackground(now);
    requestFrame();
  });
}

function stopFrames(card) {
  mountedCards.delete(card);
  card._lastFrame = undefined;
  if (pendingFrame && pendingFrame.node === card._node) {
    pendingFrame.node.cancelAnimationFrame(pendingFrame.handle);
    pendingFrame = null;
    requestFrame();
  }
}

Component({
  properties: { theme: String },
  data: { mounted: false },
  observers: {
    theme(theme) {
      if (!this._renderer) return;
      this._renderer.setTheme(theme);
      this._renderer.draw(this._time);
    },
  },
  lifetimes: {
    ready() {
      this._observer = this.createIntersectionObserver({ thresholds: [0] });
      this._observer.relativeToViewport().observe('.campus-background', entry => {
        if (this._detached || this._hidden) return;
        this._visible = entry.intersectionRatio > 0;
        this.updatePlayback();
      });
    },
    detached() {
      this._detached = true;
      this._observer?.disconnect();
      this.clearBackground(true);
    },
  },
  pageLifetimes: {
    hide() {
      this._hidden = true;
      // Keep the visible framebuffer and animation phase while the next page covers this one.
      clearTimeout(this._releaseTimer);
      stopFrames(this);
    },
    show() { this._hidden = false; this.updatePlayback(); },
    resize() { this.measureCanvas(); },
  },
  methods: {
    updatePlayback() {
      if (this._detached) return;
      clearTimeout(this._releaseTimer);
      if (this._hidden) return;
      if (!this._visible) {
        stopFrames(this);
        if (this.data.mounted) this._releaseTimer = setTimeout(() => {
          this.clearBackground(true);
          this.setData({ mounted: false });
        }, 420);
        return;
      }
      if (!this.data.mounted) this.setData({ mounted: true }, () => this.measureCanvas());
      else if (!this._renderer && !this._query) this.measureCanvas();
      else if (this._renderer) {
        mountedCards.add(this);
        requestFrame();
      }
    },
    measureCanvas() {
      if (this._detached || this._hidden || !this._visible || !this.data.mounted) return;
      const query = this._query = {};
      this.createSelectorQuery().select('#campus-background').fields({ node: true, size: true }).exec(([box] = []) => {
        if (this._query !== query) return;
        this._query = null;
        if (this._detached || this._hidden || !this._visible || !this.data.mounted || !box?.node || !(box.width > 0 && box.height > 0)) return;
        const scale = wx.getWindowInfo().pixelRatio || 1;
        if (this._node === box.node && this._width === box.width && this._height === box.height && this._scale === scale) return;
        this.clearBackground();
        try {
          const node = box.node;
          if (!node.requestAnimationFrame || !node.cancelAnimationFrame) throw new Error('Campus background frame timing unavailable');
          this._renderer = createRenderer(node, box.width, box.height, scale);
          this._node = node;
          this._width = box.width;
          this._height = box.height;
          this._scale = scale;
          this._renderer.setTheme(this.data.theme);
          this._time ??= 0;
          this._renderer.draw(this._time);
          this.updatePlayback();
        } catch (error) {
          this.clearBackground();
          console.warn('[campus-card-background]', error.message);
        }
      });
    },
    clearBackground(releaseContext = false) {
      clearTimeout(this._releaseTimer);
      this._query = null;
      stopFrames(this);
      this._renderer?.dispose(releaseContext);
      this._renderer = null;
      this._node = null;
    },
    drawBackground(now) {
      if (this._lastFrame !== undefined) this._time += Math.max(0, now - this._lastFrame) / 1000;
      this._lastFrame = now;
      if (!this._renderer?.draw(this._time)) {
        this.clearBackground(true);
        this.setData({ mounted: false }, () => this.updatePlayback());
      }
    },
  },
});
