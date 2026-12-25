// UiUi cc7b613f / Respring (MIT, see LICENSE-UiUi.txt). Time in seconds.
// Signed damped frequency: positive oscillates, zero is critical, negative is overdamped.
const TAU = 2 * Math.PI;

// Advance both outputs from the same input, reusing sin/cos/exp in the frame loop.
function advance(state, target, dt, w, decay) {
  const delta = target - state.x;
  const v = state.v;
  const b = delta * decay - v;
  if (w < 0) {
    const slow = -w - decay;
    const fast = w - decay;
    const e1 = Math.exp(slow * dt);
    const e2 = Math.exp(fast * dt);
    const factor = (decay - w) * e1 + slow * e2;
    const derivative = (decay - w) * (slow * e1) + slow * (fast * e2);
    state.x += delta * (factor / (2 * w) + 1) - v * ((e1 - e2) / (2 * w));
    state.v = delta * (derivative / (2 * w)) - v * ((slow * e1 - fast * e2) / (2 * w));
  } else {
    const e = Math.exp(-decay * dt);
    if (w > 0) {
      const sin = Math.sin(w * dt);
      const cos = Math.cos(w * dt);
      state.x += delta - (b * (sin / w) + delta * cos) * e;
      state.v = b * ((decay * sin - w * cos) * e / w) + delta * ((w * sin + decay * cos) * e);
    } else {
      state.x += delta - (delta + b * dt) * e;
      state.v = b * ((decay * dt - 1) * e) + delta * (decay * e);
    }
  }
}

// Preserve the two Newton searches and their stopping rules from Spring.cpp.
function settlingFrequency(duration, ratio, sine, epsilon) {
  function solve(initial, iterations) {
    let current = initial / duration;
    let previousStep = 0;
    for (let i = 0; i < iterations; i++) {
      const argument = duration * ratio * current;
      const e = Math.exp(-argument);
      const residual = ratio >= 1
        ? e * (argument + 1) - (current < 0 ? -epsilon : epsilon)
        : epsilon - Math.abs(ratio / sine * e);
      const derivative = ratio >= 1
        ? -duration * duration * current * e
        : ratio * ratio * duration / sine * e;
      const next = current - residual / derivative;
      if (!Number.isFinite(next)) return next;
      if (i >= 2 && Math.abs(next - current) <= epsilon) {
        return initial === 5 && previousStep > epsilon * 1e5 ? NaN : next;
      }
      previousStep = current - next;
      current = next;
    }
    return current;
  }
  const root = solve(5, 12);
  return Number.isFinite(root) ? root : solve(1, 20);
}

class Spring {
  constructor(duration = 0.5, bounce = 0, mass) {
    if (mass === undefined) {
      const ratio = bounce > -1 ? (bounce < 0 ? 1 / (1 + bounce) : Math.max(0, 1 - bounce)) : Infinity;
      this.angularFrequency = (ratio > 1 ? -TAU : TAU) * Math.sqrt(Math.abs(1 - ratio * ratio)) / duration;
      this.decayConstant = ratio * TAU / duration;
      this.mass = 1;
    } else {
      // Three arguments use UiUi's raw (angularFrequency, decayConstant, mass) constructor.
      this.angularFrequency = duration;
      this.decayConstant = bounce;
      this.mass = mass;
    }
    Object.freeze(this);
  }

  static fromResponse(response, ratio) {
    const w = (ratio > 1 ? -TAU : TAU) * Math.sqrt(Math.abs(1 - ratio * ratio)) / response;
    return new Spring(w, TAU * ratio / response, 1);
  }

  static fromPhysical(mass, stiffness, damping, allowOverdamping = false) {
    if (damping === undefined) return Spring.fromPhysical(1, mass, stiffness);
    const natural = Math.sqrt(stiffness / mass);
    const decay = damping / (2 * mass);
    if (decay > natural && !allowOverdamping) return new Spring(0, natural, mass);
    const w = Math.sqrt(Math.abs(stiffness / mass - decay * decay));
    return new Spring(decay > natural ? -w : w, decay, mass);
  }

  static fromSettlingDuration(seconds, dampingRatio, epsilon = 0.001) {
    const ratio = Math.min(1, Math.max(Number.EPSILON, dampingRatio));
    const duration = Math.min(10, Math.max(0.01, seconds));
    const sine = Math.sqrt(1 - ratio * ratio);
    const root = settlingFrequency(duration, ratio, sine, epsilon);
    return new Spring(root * sine, root * ratio, 1);
  }

  static smooth(duration, extraBounce = 0) { return new Spring(duration, extraBounce); }
  static snappy(duration, extraBounce = 0) { return new Spring(duration, 0.15 + extraBounce); }
  static bouncy(duration, extraBounce = 0) { return new Spring(duration, 0.3 + extraBounce); }

  get frequencySquared() {
    return this.angularFrequency * Math.abs(this.angularFrequency) + this.decayConstant ** 2;
  }
  get stiffness() { return this.mass * this.frequencySquared; }
  get damping() { return this.decayConstant * 2 * this.mass; }
  get response() { return TAU / Math.sqrt(this.frequencySquared); }
  get duration() { return this.response; }
  get dampingRatio() { return this.decayConstant * this.response / TAU; }
  get bounce() { return this.angularFrequency < 0 ? 1 / this.dampingRatio - 1 : 1 - this.dampingRatio; }

  // Caller owns { x, v }. Changing target preserves both, including mid-flight reversals.
  update(state, target, dt) {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    advance(state, target, dt, this.angularFrequency, this.decayConstant);
  }

  value(target, velocity, time) {
    if (time === undefined) return this.value(target, 0, velocity);
    const state = { x: 0, v: velocity };
    advance(state, target, time, this.angularFrequency, this.decayConstant);
    return state.x;
  }

  velocity(target, velocity, time) {
    if (time === undefined) return this.velocity(target, 0, velocity);
    const state = { x: 0, v: velocity };
    advance(state, target, time, this.angularFrequency, this.decayConstant);
    return state.v;
  }

  force(target, position, velocity) {
    return (target - position) * this.stiffness - velocity * this.damping;
  }

  // UiUi's duration estimate is separate from each control's actual stop thresholds.
  settlingDuration(target = 1, velocity = 0.001, epsilon) {
    if (epsilon === undefined) return this.settlingDuration(target, 0, velocity);
    if (this.decayConstant === 0) return Infinity;
    if (this.angularFrequency <= 0) {
      let bestTime = -1;
      let best = Infinity;
      for (let i = 0, t = 0; i < 1024; i++, t += 0.1) {
        const distance = Math.abs(this.value(target, velocity, t) - target);
        if (!Number.isFinite(distance)) break;
        if (best >= epsilon) {
          if (distance < best) { bestTime = t; best = distance; }
        } else if (distance >= epsilon) best = Infinity;
        else if (t - bestTime > 1) return bestTime;
      }
      return 0;
    }
    const magnitude = Math.abs(target * this.decayConstant - velocity) + Math.abs(target);
    const time = -Math.log(epsilon / magnitude) / this.decayConstant;
    return time > 0 ? time : 0;
  }
}

// Existing Cui controls specify natural angular speed, not response time.
// Keep their local snap thresholds outside the unquantized UiUi integrator.
function stepSpring(state, target, omega, ratio, dt, velocityTolerance = 0.005) {
  const w = (ratio > 1 ? -omega : omega) * Math.sqrt(Math.abs(1 - ratio * ratio));
  advance(state, target, dt, w, omega * ratio);
  if (Math.abs(state.x - target) < 0.0005 * Math.max(1, Math.abs(target)) && Math.abs(state.v) < velocityTolerance) {
    state.x = target;
    state.v = 0;
    return false;
  }
  return true;
}

module.exports = { Spring, stepSpring };
