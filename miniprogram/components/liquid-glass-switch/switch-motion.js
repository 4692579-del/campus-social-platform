// UiUi SwitchModernVisualElement + SwitchMVEGestureTrackingSession (MIT, utils/motion/LICENSE-UiUi.txt).
const { Spring } = require('../../utils/motion/spring');
const { createLiquidLens } = require('../../utils/motion/liquid-lens');
const { rubberBandOffset } = require('../../utils/motion/rubber-band');
const { KNOB, RAISED, PAD, TRAVEL } = require('./switch-settings');

const centerSpring = Spring.fromResponse(0.3, 1);
const wellSprings = [0.4, 0.68].map(response => {
  const spring = Spring.fromResponse(response, 1);
  return { spring, duration: spring.settlingDuration(1, 0, 0.001) };
});
const left = PAD + KNOB.w / 2;
const right = left + TRAVEL;
const side = on => on ? right : left;

function createSwitchSession(initial, feedback) {
  let lens, center, well, gesture;
  let dpr = 1;

  function reset(on) {
    center = { x: side(on), v: 0 };
    well = { x: Number(on), v: 0, target: Number(on), remaining: 0 };
    gesture = null;
    lens = createLiquidLens(KNOB, RAISED);
  }
  reset(initial);

  function setWell(on, restart = false) {
    const target = Number(on);
    if (well.target === target && !restart) return;
    well.target = target;
    well.v = 0;
    well.remaining = well.x === target ? 0 : wellSprings[target].duration;
  }

  function down(point, on, deferred = false) {
    if (gesture || !Number.isFinite(point.x)) return false;
    gesture = { id: point.id, start: point.x, anchor: point.x, dx: 0, on, preview: on,
      deferred, crossed: false, dragged: false };
    setWell(on, true);
    lens.setLifted(true);
    return true;
  }

  function tracks(id) { return !!gesture && gesture.id === id; }

  function move(point) {
    if (!tracks(point.id) || !Number.isFinite(point.x)) return false;
    const g = gesture;
    g.dx = point.x - g.start;
    if (Math.abs(g.dx) >= 3) g.dragged = true;
    if ((point.x - g.anchor) * (g.preview ? -1 : 1) > 25) {
      g.preview = !g.preview;
      g.anchor = point.x;
      g.crossed = true;
      if (!g.deferred) {
        setWell(g.preview);
        feedback?.();
      }
    }
    return true;
  }

  function cancel() {
    if (!gesture) return false;
    gesture = null;
    lens.setLifted(false);
    return true;
  }

  function up(point) {
    if (!move(point)) return null;
    const { on, preview, crossed, dragged, deferred } = gesture;
    const value = crossed ? preview : !on;
    cancel();
    setWell(deferred ? on : value, true);
    if (!crossed && !deferred) feedback?.();
    return { value, source: dragged ? 'drag' : 'tap' };
  }

  function step(on, dt) {
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    let target = side(on);
    if (gesture) {
      const raw = side(gesture.on) + gesture.dx;
      const origin = (rubberBandOffset(raw, left, right, 12) - RAISED.w / 2) * dpr;
      target = Math.sign(origin) * Math.round(Math.abs(origin)) / dpr + RAISED.w / 2;
    }
    centerSpring.update(center, target, dt);
    const sliding = Math.abs(center.x - target) > 0.0001 || Math.abs(center.v) > 0.001;
    if (!sliding) { center.x = target; center.v = 0; }

    setWell(gesture && !gesture.deferred ? gesture.preview : on);
    if (well.remaining > 0) {
      wellSprings[well.target].spring.update(well, well.target, Math.min(dt, well.remaining));
      well.remaining -= dt;
      if (well.remaining <= 0) { well.x = well.target; well.v = 0; }
    }
    const changing = lens.step(dt, center.x);
    return { moving: sliding || changing || well.remaining > 0, held: !!gesture };
  }

  return {
    reset, down, tracks, move, up, cancel, step,
    setScale(scale) { dpr = scale; },
    frame: () => ({ center: center.x, well: well.x, lens: lens.frame(center.x) }),
  };
}

module.exports = { createSwitchSession };
