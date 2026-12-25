// UiUi cc7b613f. Advance only on display frames. Hit tests and retargets read the
// last presented pose so several input callbacks in one refresh don't add time.
const { createLiquidLens } = require('./liquid-lens');

function createLensDriver(clock, initial, rest, raised, small, geometry) {
  const lens = createLiquidLens(rest, raised, small);
  const state = { x: initial, v: 0 };
  let target = initial, spring, last, held = false;
  const tolerance = small ? 1e-5 : 0.001;

  function aim(next, nextSpring, press) {
    if (last == null) last = clock();
    target = next;
    spring = nextSpring;
    held = press;
    lens.setLifted(press);
  }

  function read() {
    const now = clock();
    const dt = last == null ? 0 : Math.max(0, (now - last) / 1000);
    if (last != null) last = Math.max(now, last);
    spring?.update(state, target, dt);
    const moving = Math.abs(state.x - target) >= tolerance ||
      Math.abs(state.v) >= (small ? 1e-4 : 0.001);
    if (!moving) { state.x = target; state.v = 0; }

    const model = geometry(state.x, held || moving, dt);
    const changing = lens.step(dt, model.center);
    const active = moving || changing || !!model.resizing;
    if (!active) last = null;
    const visual = lens.frame(model.center);
    if (model.widthDelta) visual.w += model.widthDelta;
    return { ...model, lens: visual, value: state.x, active };
  }

  return { aim, read, position: () => state.x };
}

// Both controls drive their own preserved WebGL canvas. No per-frame setData.
const frameMethods = {
  stopLensFrames() {
    if (this._lensRaf != null) {
      try { this._glCanvas?.cancelFrame(this._lensRaf); } catch (_) { /* context lost */ }
    }
    this._lensRun = null;
    this._lensRaf = null;
  },
  refreshLensFrame(immediate = false) {
    if (!this.isInteractiveVisible() || !this._glCanvas?.isReady || !this._lensLayout) return;
    if (!immediate) return this.requestLensFrame();
    this.stopLensFrames();
    if (this.drawPose()) this.requestLensFrame();
  },
  requestLensFrame() {
    const canvas = this._glCanvas;
    if (this._lensRun || !this.isInteractiveVisible() || !canvas?.isReady || !this._lensLayout) return;
    const tick = () => {
      if (this._lensRun !== tick) return;
      this._lensRun = null;
      this._lensRaf = null;
      if (this.isInteractiveVisible() && this.drawPose()) this.requestLensFrame();
    };
    this._lensRun = tick;
    try { this._lensRaf = canvas.requestFrame(tick); }
    catch (_) {
      this.stopLensFrames();
      this.setWebglActive(false);
    }
  },
};

module.exports = { createLensDriver, frameMethods };
