// The formal spring expresses x as a percentage of one slot width.
// Return a dock-local rectangle in CSS pixels, also usable by touch input.
function dockSlotWidth(layout) {
  const inset = 10 * layout.rpx;
  return (layout.layoutWidth - 2 * inset) / (layout.items.length + 1);
}

function lensGeometry(layout, frame, lift = 0) {
  const inset = 10 * layout.rpx;
  const slot = dockSlotWidth(layout);
  const scaleX = (frame.scaleX ?? 1) * (1 + .36 * lift);
  const scaleY = (frame.scaleY ?? 1) * (1 + .38 * lift);
  return {
    x: inset + slot * (.5 + frame.position / 100),
    y: layout.layoutHeight / 2,
    width: slot * scaleX,
    height: (layout.layoutHeight - 2 * inset) * scaleY,
    scaleX,
    scaleY,
  };
}

function containsLensPoint(rect, box, layout, touch) {
  if (!(box?.width > 0 && box.height > 0)) return false;
  const x = Math.abs((touch.clientX - box.left) * layout.layoutWidth / box.width - rect.x) / rect.scaleX;
  const y = Math.abs((touch.clientY - box.top) * layout.layoutHeight / box.height - rect.y) / rect.scaleY;
  const halfWidth = rect.width / rect.scaleX / 2, halfHeight = rect.height / rect.scaleY / 2;
  const radius = Math.min(halfWidth, halfHeight);
  const dx = Math.max(0, x - halfWidth + radius);
  const dy = Math.max(0, y - halfHeight + radius);
  return Math.hypot(dx, dy) <= radius;
}

const DOCK_PRESS_RISE_MS = 300;
const DOCK_PRESS_RELEASE_MS = 380;
const REFLECTION_RELEASE_MS = 460;
const HANDOFF_WAIT_LIMIT_MS = 1000;

function createLensLift(now) {
  let target = 0, motion = null;
  function read(time = now()) {
    if (!motion) return { value: target, velocity: 0, moving: false };
    if (motion.start === null) {
      if (time - motion.queuedAt < HANDOFF_WAIT_LIMIT_MS) {
        return { value: motion.from, velocity: 0, moving: false, waiting: true };
      }
      motion = null;
      return { value: target, velocity: 0, moving: false };
    }
    const progress = Math.max(0, (time - motion.start) / motion.duration);
    if (progress >= 1) {
      motion = null;
      return { value: target, velocity: 0, moving: false };
    }
    // Invert the time coordinate of the dock's cubic-bezier(.35, 0, .35, 1).
    let u = progress;
    for (let i = 0; i < 4; i++) {
      const x = u * (1.05 + u * (u - 1.05));
      u -= (x - progress) / (1.05 + u * (3 * u - 2.1));
    }
    const delta = target - motion.from;
    const ease = u * u * (3 - 2 * u);
    const slope = 6 * u * (1 - u) / (1.05 + u * (3 * u - 2.1));
    return {
      value: motion.from + delta * ease,
      velocity: delta * slope * 1000 / motion.duration,
      moving: true,
    };
  }
  return {
    read,
    set(held, waiting = false) {
      const next = held ? 1 : 0;
      const start = now(), current = read(start);
      if (next === target && !(waiting && motion)) return false;
      target = next;
      const distance = Math.abs(target - current.value);
      const duration = (held ? DOCK_PRESS_RISE_MS : DOCK_PRESS_RELEASE_MS) * distance;
      motion = distance ? { start: waiting ? null : start, queuedAt: start, from: current.value, duration } : null;
      return true;
    },
    resume(time = now()) {
      if (!motion || motion.start !== null) return false;
      motion.start = time;
      return true;
    },
    reset() { target = 0; motion = null; },
  };
}

function createLensReflection(now) {
  let motion = null;
  const ease = t => t * t * (3 - 2 * t);

  function read(time = now()) {
    if (!motion) return { value: 0, moving: false };
    if (motion.start === null) {
      if (time - motion.queuedAt < HANDOFF_WAIT_LIMIT_MS) {
        return { value: motion.from, moving: false, waiting: true };
      }
      motion = null;
      return { value: 0, moving: false };
    }
    const elapsed = Math.max(0, time - motion.start);
    if (elapsed >= motion.duration) {
      motion = null;
      return { value: 0, moving: false };
    }
    if (motion.attack === 0) {
      return { value: motion.from * (1 - ease(elapsed / motion.duration)), moving: true };
    }
    const rise = motion.from + (1 - motion.from) * ease(Math.min(1, elapsed / motion.attack));
    const fall = ease(Math.min(1, (motion.duration - elapsed) / motion.release));
    return { value: rise * fall, moving: elapsed < motion.attack || Number.isFinite(motion.duration) };
  }

  return {
    read,
    activate(duration = Infinity) {
      const start = now(), from = read(start).value;
      motion = { start, queuedAt: start, from, duration, attack: Math.min(105, duration / 3), release: Math.min(220, duration / 2) };
    },
    release(waiting = false) {
      const start = now(), from = read(start).value;
      motion = from ? { start: waiting ? null : start, queuedAt: start, from, duration: REFLECTION_RELEASE_MS, attack: 0 } : null;
    },
    resume(time = now()) {
      if (!motion || motion.start !== null) return false;
      motion.start = time;
      return true;
    },
    reset() { motion = null; },
  };
}

function createFrameStats(now) {
  let frames = 0, start = 0, end = 0, maxGap = 0, sum = 0, max = 0;
  return {
    record(ms) {
      const time = now();
      if (frames) maxGap = Math.max(maxGap, time - end);
      else start = time;
      end = time;
      frames++;
      sum += ms;
      max = Math.max(max, ms);
    },
    report() {
      const round = value => Number(value.toFixed(2));
      return {
        frames,
        drawFps: end > start ? round((frames - 1) * 1000 / (end - start)) : null,
        meanSubmitMs: frames ? round(sum / frames) : null,
        maxSubmitMs: frames ? round(max) : null,
        maxFrameGapMs: frames > 1 ? round(maxGap) : null,
      };
    },
  };
}

module.exports = {
  DOCK_PRESS_RISE_MS, DOCK_PRESS_RELEASE_MS, REFLECTION_RELEASE_MS,
  dockSlotWidth, lensGeometry, containsLensPoint,
  createLensLift, createLensReflection, createFrameStats,
};
