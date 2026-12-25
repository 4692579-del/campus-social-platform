// UiUi cc7b613f VelocityIntegrator and FlexInteraction (MIT, see LICENSE-UiUi.txt).
// Timestamps in seconds, derivatives in coordinate units/s and units/s².
const DEFAULTS = {
  maximumSampleCount: 20,
  hysteresisTimeInterval: 0.05,
  positionSmoothing: 1,
  velocitySmoothing: 1,
  accelerationSmoothing: 1,
  directionlessAcceleration: false,
  useSampleWindowForDifferentiation: true,
};
const FLEX_MOVEMENT = Object.freeze({
  maximumSampleCount: 5,
  hysteresisTimeInterval: 0.05,
  positionSmoothing: 0.3,
  velocitySmoothing: 0.3,
  accelerationSmoothing: 0.3,
  directionlessAcceleration: true,
  useSampleWindowForDifferentiation: false,
});

function filter(x, y, previous, weight) {
  if (!previous) return { x, y };
  return { x: weight * x + (1 - weight) * previous.x, y: weight * y + (1 - weight) * previous.y };
}

class VelocityIntegrator {
  constructor(options) {
    const config = { ...DEFAULTS, ...options };
    const { maximumSampleCount, hysteresisTimeInterval, positionSmoothing, velocitySmoothing, accelerationSmoothing } = config;
    if (!Number.isSafeInteger(maximumSampleCount) || maximumSampleCount < 2 ||
        !Number.isFinite(hysteresisTimeInterval) || hysteresisTimeInterval <= 0 ||
        ![positionSmoothing, velocitySmoothing, accelerationSmoothing].every(w => Number.isFinite(w) && w > 0 && w <= 1)) {
      throw new RangeError('Invalid velocity integrator configuration');
    }
    this.config = Object.freeze(config);
    this.samples = [];
  }

  reset() { this.samples.length = 0; }
  sampleCount() { return this.samples.length; }

  sample(point, timestamp) {
    const entry = this._record(point?.x, point?.y, timestamp);
    return {
      velocity: entry ? { ...entry.velocity } : { x: 0, y: 0 },
      acceleration: entry ? { ...entry.acceleration } : { x: 0, y: 0 },
    };
  }

  // Don't allocate input points or copy two output vectors for single-axis drags.
  sampleX(x, timestamp) {
    return this._record(x, 0, timestamp)?.velocity.x ?? 0;
  }

  _record(x, y, timestamp) {
    const c = this.config;
    const entries = this.samples;
    let previous = entries[entries.length - 1];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(timestamp) ||
        (previous && timestamp - previous.timestamp < 0.0001)) return previous;
    if (previous && timestamp - previous.timestamp > c.hysteresisTimeInterval) {
      this.reset();
      previous = null;
    }
    const position = filter(x, y, previous?.position, c.positionSmoothing);
    const entry = { timestamp, position, dx: 0, dy: 0, velocity: null, acceleration: null };
    if (previous) {
      const base = c.useSampleWindowForDifferentiation ? entries[0] : previous;
      const dt = timestamp - base.timestamp;
      entry.dx = position.x - previous.position.x;
      entry.dy = position.y - previous.position.y;
      // The first sample has a zero result but does not seed either derivative filter.
      const prior = entries.length > 1 ? previous : null;
      const v = filter((position.x - base.position.x) / dt, (position.y - base.position.y) / dt,
        prior?.velocity, c.velocitySmoothing);
      entry.velocity = v;
      const vx = base.velocity.x;
      const vy = base.velocity.y;
      entry.acceleration = filter(
        (c.directionlessAcceleration ? Math.abs(v.x) - Math.abs(vx) : v.x - vx) / dt,
        (c.directionlessAcceleration ? Math.abs(v.y) - Math.abs(vy) : v.y - vy) / dt,
        prior?.acceleration, c.accelerationSmoothing);
    } else {
      entry.velocity = { x: 0, y: 0 };
      entry.acceleration = { x: 0, y: 0 };
    }
    // Window differentiation uses the oldest entry BEFORE expiring samples.
    while (entries.length && (timestamp - entries[0].timestamp > c.hysteresisTimeInterval ||
      entries.length >= c.maximumSampleCount)) entries.shift();
    entries.push(entry);
    return entry;
  }

  hasVelocity() {
    const v = this.samples[this.samples.length - 1]?.velocity;
    return !!v && (Math.abs(v.x) >= Number.EPSILON || Math.abs(v.y) >= Number.EPSILON);
  }

  position() {
    const last = this.samples[this.samples.length - 1];
    return last ? { ...last.position } : { x: 0, y: 0 };
  }

  offset() {
    const result = { x: 0, y: 0 };
    for (const entry of this.samples) {
      result.x += entry.dx;
      result.y += entry.dy;
    }
    return result;
  }
}

module.exports = { VelocityIntegrator, FLEX_MOVEMENT };
