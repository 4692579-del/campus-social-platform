const { patchState } = require('../../utils/tab-page-layout');
const { defaultClock } = require('../../utils/liquid-glass-lens');
const { TRACK, KNOB, MARGIN, PAD, TRAVEL, CANVAS_WIDTH, CANVAS_HEIGHT, TOKENS } = require('./switch-settings');
const { createSwitchSession } = require('./switch-motion');
const { createSwitchWebgl } = require('./switch-renderer');

const TAP_SUPPRESSION_MS = 420;

function lightImpact() {
  try { wx.vibrateShort?.({ type: 'light', fail() {} }); } catch (_) { /* Optional on older hosts. */ }
}

Component({
  properties: {
    checked: { type: Boolean, value: false },
    initialized: { type: Boolean, value: true },
    disabled: { type: Boolean, value: false },
    deferred: { type: Boolean, value: false },
    blocked: { type: Boolean, value: false },
    activeColor: { type: String, value: TOKENS.accent },
    ariaLabel: { type: String, value: '' },
  },
  data: {
    webglActive: false,
    motionVisible: false,
    canvasMounted: true,
    visualChecked: false,
    restingChecked: false,
    offColor: TOKENS.track,
    trackStyle: `width:${TRACK.w}px;height:${TRACK.h}px;`,
    canvasStyle: `left:${-MARGIN.x}px;top:${-MARGIN.top}px;width:${CANVAS_WIDTH}px;height:${CANVAS_HEIGHT}px;`,
    thumbStyle: `top:${PAD}px;width:${KNOB.w}px;height:${KNOB.h}px;`,
    thumbLeft: PAD,
    thumbRight: (PAD + TRAVEL),
  },
  observers: {
    'checked, initialized'(next, initialized) {
      if (this._detached) return;
      const target = Boolean(next);
      const wasInitialized = this._initialized;
      this._initialized = initialized;
      if (!initialized || !wasInitialized) {
        this.cancelGesture();
        this.stopFrames();
        this.session().reset(target);
        patchState(this, { visualChecked: target, restingChecked: target, motionVisible: false });
        return;
      }
      if (this.data.visualChecked === target) return;
      this.cancelGesture();
      patchState(this, { visualChecked: target });
      if (this.data.webglActive && this.isVisible()) this.startFrames();
      else {
        this.session().reset(target);
        this.showResting();
      }
    },
    activeColor() {
      if (this.isVisible() && this._layout) this.draw(this.data.motionVisible);
    },
    disabled(next) {
      if (next) this.cancelGesture();
    },
    blocked(next) {
      if (next) this.cancelGesture();
    },
  },
  lifetimes: {
    attached() {
      const checked = Boolean(this.data.checked);
      this._pageVisible = true;
      this._initialized = this.data.initialized;
      this._session = createSwitchSession(checked, lightImpact);
      patchState(this, { visualChecked: checked, restingChecked: checked });
    },
    ready() { wx.nextTick(() => this.measure()); },
    detached() {
      this._detached = true;
      this.stopFrames();
      this.disposeWebgl(true);
    },
  },
  pageLifetimes: {
    show() {
      this._pageVisible = true;
      wx.nextTick(() => this.measure());
    },
    hide() {
      this._pageVisible = false;
      this.cancelGesture();
      this.stopFrames();
      this.session().reset(this.data.visualChecked);
      this.showResting();
    },
    resize() {
      this.cancelGesture();
      this.measure();
    },
  },
  methods: {
    session() {
      return (this._session ||= createSwitchSession(this.data.checked, lightImpact));
    },
    isVisible() {
      return !this._detached && this._pageVisible !== false;
    },
    measure() {
      if (!this.isVisible() || typeof this.createSelectorQuery !== 'function') return;
      const epoch = this._measureEpoch = (this._measureEpoch || 0) + 1;
      const query = this.createSelectorQuery();
      query.select('#switch-webgl').fields({ node: true });
      query.select('.lgs-root').fields({ rect: true });
      query.exec(rows => {
        if (!this.isVisible() || epoch !== this._measureEpoch) return;
        const [canvas, root] = rows || [];
        if (!canvas?.node || !root) return;
        this._rootRect = root;
        if (this._canvasNode !== canvas.node) {
          this.disposeWebgl(false);
          this._canvasNode = canvas.node;
          this._glCanvas = createSwitchWebgl(canvas.node);
          this._contextLost = event => {
            event?.preventDefault?.();
            this.cancelGesture();
            this.stopFrames();
            this.session().reset(this.data.visualChecked);
            patchState(this, { webglActive: false, motionVisible: false, restingChecked: this.data.visualChecked });
          };
          this._contextRestored = () => this.recoverContext();
          try {
            canvas.node.addEventListener?.('webglcontextlost', this._contextLost);
            canvas.node.addEventListener?.('webglcontextrestored', this._contextRestored);
          } catch (_) { /* Some Canvas nodes don't expose WebGL context events. */ }
        } else if (this._layout && this._glCanvas.isContextLost()) {
          this.recoverContext();
          return;
        }
        if (!this._glCanvas.isReady || !this._glCanvas.canAnimate) return;
        const pixelRatio = wx.getWindowInfo?.().pixelRatio;
        const dpr = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
        this.session().setScale(dpr);
        this._layout = { width: Math.round(CANVAS_WIDTH * dpr), height: Math.round(CANVAS_HEIGHT * dpr) };
        // Warm up the shader without replacing the resting switch on screen.
        this.draw(this.data.motionVisible);
      });
    },
    recoverContext() {
      if (this._detached || this._recoveringContext) return;
      this._recoveringContext = true;
      this.cancelGesture();
      this.stopFrames();
      this.disposeWebgl(false);
      this.session().reset(this.data.visualChecked);
      this.setData({ webglActive: false, motionVisible: false, restingChecked: this.data.visualChecked, canvasMounted: false }, () => {
        if (this._detached) return;
        this.setData({ canvasMounted: true }, () => {
          this._recoveringContext = false;
          this.measure();
        });
      });
    },
    disposeWebgl(release) {
      try {
        this._canvasNode?.removeEventListener?.('webglcontextlost', this._contextLost);
        this._canvasNode?.removeEventListener?.('webglcontextrestored', this._contextRestored);
      } catch (_) { /* Context events may be unavailable on this host. */ }
      this._glCanvas?.dispose(release);
      this._canvasNode = null;
      this._glCanvas = null;
      this._layout = null;
    },
    showResting() {
      patchState(this, { motionVisible: false, restingChecked: this.data.visualChecked });
    },
    draw(showMotion = false) {
      const { width, height } = this._layout;
      const result = this._glCanvas.draw(width, height, {
        accent: this.data.activeColor || TOKENS.accent,
        frame: this.session().frame(),
      });
      if (result.ok) patchState(this, { webglActive: true, motionVisible: showMotion });
      else {
        if (this.session().cancel()) this._ignoreTapUntil = defaultClock() + TAP_SUPPRESSION_MS;
        this.session().reset(this.data.visualChecked);
        patchState(this, { webglActive: false, motionVisible: false, restingChecked: this.data.visualChecked });
      }
      return result.ok;
    },
    startFrames() {
      if (!this.isVisible() || !this.data.webglActive || this._frame != null) return;
      const canvas = this._glCanvas;
      const tick = timestamp => {
        if (this._tick !== tick) return;
        this._frame = null;
        if (!this.isVisible() || !this.data.webglActive) return;
        const now = Number.isFinite(timestamp) ? timestamp : defaultClock();
        if (this._pressAt && defaultClock() < this._pressAt) {
          this._frame = canvas.requestFrame(tick);
          return;
        }
        this._pressAt = 0;
        const dt = this._lastFrame == null ? 0 : Math.max(0, (now - this._lastFrame) / 1000);
        this._lastFrame = Math.max(now, this._lastFrame ?? now);
        const { moving, held } = this.session().step(this.data.visualChecked, dt);
        if ((moving || held) && this.draw(true) && moving) {
          this._frame = canvas.requestFrame(tick);
        } else {
          this.stopFrames();
          // A stationary finger keeps the last lifted frame in the preserved buffer.
          if (!held) this.showResting();
        }
      };
      this._tick = tick;
      this._frame = canvas.requestFrame(tick);
    },
    stopFrames() {
      if (this._frame != null) this._glCanvas?.cancelFrame(this._frame);
      this._frame = null;
      this._tick = null;
      this._lastFrame = null;
      this._pressAt = 0;
    },
    point(touch) {
      if (!touch || !this._rootRect) return null;
      return { id: touch.identifier, x: touch.clientX - this._rootRect.left };
    },
    onTouchStart(event) {
      if (!this.isVisible() || this.data.blocked || this.data.disabled || !this.data.webglActive) return;
      const point = this.point(event.changedTouches?.[0] || event.touches?.[0]);
      if (!point || !this.session().down(point, this.data.visualChecked, this.data.deferred)) return;
      this._ignoreTapUntil = 0;
      if (this._frame == null) this._pressAt = defaultClock() + 10;
      this.startFrames();
    },
    onTouchMove(event) {
      const session = this.session();
      const touch = (event.changedTouches || event.touches || []).find(item => session.tracks(item.identifier));
      const point = this.point(touch);
      if (point && session.move(point)) this.startFrames();
    },
    onTouchEnd(event) {
      const session = this.session();
      const point = this.point(event.changedTouches?.find(item => session.tracks(item.identifier)));
      if (!point) return;
      const next = session.up(point);
      if (!next) return;
      this._ignoreTapUntil = defaultClock() + TAP_SUPPRESSION_MS;
      this.change(next.value, next.source);
      this.startFrames();
    },
    onTouchCancel(event) {
      if (!event.changedTouches?.length || event.changedTouches.some(item => this.session().tracks(item.identifier))) {
        this.cancelGesture();
      }
    },
    cancelGesture() {
      if (this._detached || !this._session?.cancel()) return;
      this._ignoreTapUntil = defaultClock() + TAP_SUPPRESSION_MS;
      this.startFrames();
    },
    onSwitchTap() {
      if (!this.isVisible() || this.data.blocked || defaultClock() < (this._ignoreTapUntil || 0)) return;
      if (this.data.disabled) { this.triggerEvent('disabledtap'); return; }
      if (!this.data.deferred) lightImpact();
      this.change(!this.data.visualChecked, 'tap');
    },
    change(value, source) {
      if (!this.isVisible() || this.data.disabled || this.data.blocked || this.data.visualChecked === value) return;
      if (!this.data.deferred) {
        patchState(this, { visualChecked: value });
        if (this.data.webglActive) this.startFrames();
        else {
          this.session().reset(value);
          this.showResting();
        }
      }
      this.triggerEvent('change', { value, source });
    },
  },
});
