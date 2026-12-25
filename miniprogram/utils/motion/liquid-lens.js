// UiUi cc7b613f LiquidLensView + horizontal FlexInteraction (MIT, see LICENSE-UiUi.txt).
const { Spring } = require('./spring');
const { VelocityIntegrator, FLEX_MOVEMENT } = require('./velocity');

const clamp = x => Math.max(0, Math.min(1, x));
const smallUp = Spring.fromResponse(0.27, 0.625);
const smallDown = Spring.fromResponse(0.5, 0.7);
const large = Spring.fromResponse(0.25, 1);
const materialDown = Spring.fromResponse(0.4, 1);
const HANG = 0.22;

function channel(x) {
  return { x, v: 0, target: x, spring: large };
}

function aim(state, target, spring, impulse = 0) {
  state.v += (target - state.target) * spring.frequencySquared * impulse;
  state.target = target;
  state.spring = spring;
}

function advance(state, dt) {
  state.spring.update(state, state.target, dt);
  if (Math.abs(state.x - state.target) >= 1e-5 || Math.abs(state.v) >= 1e-4) return true;
  state.x = state.target;
  state.v = 0;
  return false;
}

function flexSpec({ w, h }) {
  const t = clamp((Math.min(w, h) - 37) / 33);
  const movement = 10 + 90 * t;
  const bounds = length => ({
    low: Math.max(0.9 - 0.15 * t, 1 - movement / length),
    high: Math.min(1.1 + 0.05 * t, 1 + movement / length),
  });
  return {
    x: bounds(w), y: bounds(h), normalization: 2000 + 500 * t,
    active: Spring.fromResponse(0.444 + 0.056 * t, 0.56 + 0.34 * t),
    idle: Spring.fromResponse(0.444 + 0.056 * t, 0.56 + 0.44 * t),
  };
}

function limit(value, { low, high }) {
  if (value >= low && value <= high) return value;
  const edge = value < low ? low : high;
  const tail = (high - low) / 3;
  return edge + tail * Math.tanh(0.55 * (value - edge) / tail);
}

// Public sizes and centers use logical points. All times are in seconds.
function createLiquidLens(rest, raised, small = true) {
  const specs = [flexSpec(rest), flexSpec(raised)];
  const tracker = new VelocityIntegrator(FLEX_MOVEMENT);
  const size = channel(0), lift = channel(0);
  const sx = channel(1), sy = channel(1), tx = channel(0);
  let lifted = false, held = false, time = 0, deadline = 0, sampledAt = -Infinity;

  function retarget(up) {
    lifted = up;
    const spring = small ? (up ? smallUp : smallDown) : large;
    const impulse = small ? (up ? 0.032 : 0.016) : 0;
    aim(size, Number(up), spring, impulse);
    aim(lift, Number(up), up ? spring : materialDown, up ? impulse : 0);
  }

  function setLifted(up) {
    if (held === up) return;
    held = up;
    if (up) deadline = time + HANG;
    if (up !== lifted && (up || time >= deadline)) retarget(up);
  }

  function flex(center, active, dt) {
    const spec = specs[Number(lifted)];
    const spring = active ? spec.active : spec.idle;
    // The source samples the presented center, including the preceding flex transform.
    const x = center + tx.x * sx.x;
    const movingX = advance(sx, dt), movingY = advance(sy, dt), movingT = advance(tx, dt);
    if (!active) {
      tracker.reset();
      sampledAt = -Infinity;
      aim(sx, 1, spring);
      aim(sy, 1, spring);
      aim(tx, 0, spring);
    } else if (time - sampledAt >= 0.4 / 120) {
      const { velocity, acceleration } = tracker.sample({ x, y: 0 }, time);
      sampledAt = time;
      const a = Math.abs(acceleration.x) < 1e-3 ? 0 : acceleration.x / spec.normalization;
      const xx = limit(1 + a * (spec.x.high - 1), spec.x);
      const xy = limit(1 + a * (spec.y.low - 1), spec.y);
      aim(sx, xx, spring);
      aim(sy, xy, spring);
      aim(tx, (1 - xx) * (lifted ? raised : rest).w * 0.5 * (velocity.x <= -1e-3 ? -1 : 1), spring);
    }
    return movingX || movingY || movingT || sx.x !== 1 || sy.x !== 1 || tx.x !== 0 || sx.target !== 1;
  }

  function step(dt, center) {
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    const end = time + dt;
    let remaining = dt;
    if (lifted && !held && end >= deadline) {
      const before = Math.max(0, deadline - time);
      advance(size, before);
      advance(lift, before);
      retarget(false);
      remaining -= before;
    }
    time = end;
    const resizing = advance(size, remaining), fading = advance(lift, remaining);
    const flexing = flex(center, lifted || resizing || fading, dt);
    return resizing || fading || flexing || (lifted && !held);
  }

  function frame(center) {
    return {
      x: center + tx.x * sx.x,
      w: rest.w + (raised.w - rest.w) * size.x,
      h: rest.h + (raised.h - rest.h) * size.x,
      expansion: size.x, lift: clamp(lift.x), scaleX: sx.x, scaleY: sy.x,
    };
  }

  return { setLifted, step, frame };
}

module.exports = { createLiquidLens };
