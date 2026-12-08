const { TRACK, KNOB, MARGIN, PAD, TRAVEL, UNIT } = require('./switch-settings');

// Liquid Glass UI, controls/glass/physics.ts, draw.ts and engine.ts (MIT).
// The analytic springs and lens math are unchanged from the upstream switch.
/** Damped spring toward `target` (omega = speed, zeta = damping ratio; 1 = critical). */
function stepSpring(s, target, omega, zeta, dt) {
  const d = s.x - target
  if (zeta > 0.9995) {
    const b = s.v + omega * d
    const e = Math.exp(-omega * dt)
    s.x = target + (d + b * dt) * e
    s.v = (s.v - omega * b * dt) * e
  } else {
    const wd = omega * Math.sqrt(1 - zeta * zeta)
    const b = (s.v + zeta * omega * d) / wd
    const e = Math.exp(-zeta * omega * dt)
    const cos = Math.cos(wd * dt)
    const sin = Math.sin(wd * dt)
    const x = (d * cos + b * sin) * e
    s.x = target + x
    s.v = e * wd * (b * cos - d * sin) - zeta * omega * x
  }
  const settled = Math.abs(s.x - target) < 5e-4 * Math.max(1, Math.abs(target)) && Math.abs(s.v) < 0.005
  if (settled) {
    s.x = target
    s.v = 0
  }
  return !settled
}

/** The slider's press spring: pressSpeed 16, pressBounce 0.4. */
const PRESS = { omega: 16, zeta: 0.6 }

const lerp = (a, b, t) => a + (b - a) * t
const saturate = (v) => Math.max(0, Math.min(1, v))

/** Defaults of the hero slider (params.ts). */
const sliderOptics = {
  refraction: 37,
  restRefraction: 6,
  bevelWidth: 62,
  cornerRadius: 126,
  magnification: 0,
  dispersion: 0.12,
  blurCenter: 0.35,
  blurEdge: 2.2,
  frostBlur: 4,
  rimIntensity: 0.55,
  topReflection: 0.3,
  innerShading: 0.1,
  causticStrength: 0.08,
  shadowOpacity: 0.12,
  shadowSoftness: 34,
  shadowOffset: 22,
}

/**
 * Morph between a small resting pill and the big pressed lens (engine applyPress).
 * `press` may overshoot 0…1 with the spring; `frost` is the resting frost amount.
 */
function pressedLens(press, rest, lens, frostAtRest, o = sliderOptics) {
  const p = Math.max(-0.12, Math.min(1.15, press))
  const pc = saturate(press)
  const hx = lerp(rest.w / 2, lens.w / 2, p)
  const hy = lerp(rest.h / 2, lens.h / 2, p)
  const frost = frostAtRest * (1 - pc)
  const clear = 1 - frost
  return {
    hx,
    hy,
    radius: Math.min(lerp(rest.h / 2, o.cornerRadius, pc), Math.min(hx, hy) - 1),
    bevel: Math.max(lerp(rest.h * 0.42, o.bevelWidth, pc), 2),
    refract: lerp(o.restRefraction, o.refraction, pc) * lerp(0.06, 1, clear),
    mag: o.magnification * pc,
    disp: o.dispersion * clear,
    blurCenter: lerp(o.blurCenter, o.frostBlur, frost),
    blurEdge: lerp(o.blurEdge, o.frostBlur, frost),
    frost,
    rim: o.rimIntensity * lerp(0.04, 1, clear),
    caustic: o.causticStrength * clear,
    // A fully frosted (white) pill is flat: no inner shading bands or top dimming.
    inner: o.innerShading * clear,
    topRefl: o.topReflection * clear,
    // Only clear glass casts a shadow; a frosted pill sits flat.
    shadowOpacity: o.shadowOpacity * lerp(0.55, 1, pc) * clear,
    shadowSoftness: o.shadowSoftness * lerp(0.6, 1, pc),
    shadowOffset: o.shadowOffset * lerp(0.5, 1, pc),
  }
}

function scaleOptics(o, k) {
  return {
    ...o,
    refraction: o.refraction * k,
    restRefraction: o.restRefraction * k,
    bevelWidth: o.bevelWidth * k,
    shadowSoftness: o.shadowSoftness * k,
    shadowOffset: o.shadowOffset * k,
  }
}

const LIGHT = {
  on: true,
  /** How white the glass is under the pointer at full light (0–1): on a light page, and on a dark one. */
  strength: 0.3,
  strengthDark: 0.16,
  /** How much of the full light a press brings. */
  press: 1,
  /** The light's radius: `size ×` the glass's longer side, between `sizeMin` and `sizeMax` px. */
  size: 0.9,
  sizeMin: 36,
  sizeMax: 180,
  /** A press comes up in about `rise` seconds, overshooting a little (`riseBounce`: 0 = none), and sinks back in `fade` seconds, without bounce. */
  rise: 0.24,
  riseBounce: 0.2,
  fade: 0.42,
}

const LENS_SCALE = 1.55;
const OPTICS = { ...scaleOptics(sliderOptics, (KNOB.h * LENS_SCALE) / 120), refraction: 26, cornerRadius: 999 };
const FLICK = { speed: 0.11, window: 80 };
const LENS_Y = MARGIN.top + TRACK.h / 2;

function switchLens(position, pressure) {
  const lens = pressedLens(pressure, KNOB, { w: KNOB.w * LENS_SCALE, h: KNOB.h * LENS_SCALE }, 1, OPTICS);
  return {
    ...lens,
    x: MARGIN.x + PAD + KNOB.w / 2 + position * TRAVEL,
    y: LENS_Y,
    stretchX: 1,
    stretchY: 1,
    shiftX: 0,
    frostCenter: '#ffffff',
    frostEdge: '#e9ebef',
  };
}

function createSwitchSession(checked) {
  const pos = { x: checked ? 1 : 0, v: 0 };
  const press = { x: 0, v: 0 };
  const glow = { x: 0, v: 0 };
  const cursor = { x: 0, y: 0, active: false, moved: false, mix: 0 };
  let drag = null;
  let dragPos = null;
  let lightPoint = null;
  let light = [0, 0, 1, 0];
  let beam = null;
  let lens = switchLens(pos.x, press.x);
  let aim = 0;

  function tracks(id) {
    return !!drag && drag.id === id;
  }

  function down(point, on) {
    if (drag) return false;
    drag = { id: point.id, startX: point.x, startPos: on ? 1 : 0, moved: false, trail: [point] };
    beam = point;
    return true;
  }

  function move(point) {
    if (!tracks(point.id)) return false;
    drag.trail.push(point);
    while (drag.trail.length > 2 && point.time - drag.trail[0].time > FLICK.window) drag.trail.shift();
    const dx = point.x - drag.startX;
    Object.assign(cursor, { x: point.x, y: point.y, active: true, moved: true });
    beam = point;
    if (!drag.moved && Math.abs(dx) < 3) return true;
    drag.moved = true;
    dragPos = saturate(drag.startPos + dx / (TRAVEL * UNIT));
    return true;
  }

  function cancel() {
    if (!drag) return false;
    drag = null;
    dragPos = null;
    beam = null;
    cursor.active = false;
    if (lightPoint) lightPoint.held = false;
    return true;
  }

  function up(point, on) {
    if (!tracks(point.id)) return null;
    const first = drag.trail[0];
    const span = point.time - first.time;
    const speed = span > 0 && span <= FLICK.window * 2 ? (point.x - first.x) / span : 0;
    const source = drag.moved ? 'drag' : 'tap';
    const next = !drag.moved ? !on : Math.abs(speed) >= FLICK.speed ? speed > 0 : (dragPos ?? 0) > 0.5;
    cancel();
    return { value: next, source };
  }

  function step(on, dt) {
    // Switch.tsx advances the position before the separate press spring.
    const target = dragPos ?? (on ? 1 : 0);
    const travelling = dragPos === null && Math.abs(pos.x - target) > 0.08;
    const a = dragPos !== null ? stepSpring(pos, target, 40, 1, dt) : stepSpring(pos, target, 15, 1 - 0.3, dt);
    const b = stepSpring(press, drag || travelling ? 1 : 0, PRESS.omega, PRESS.zeta, dt);

    // controls/glass/runtime.ts measures the held point against the last drawn lens.
    if (beam && !lightPoint?.held) {
      const dx = beam.x - (lens.x - MARGIN.x) * UNIT;
      const dy = beam.y - (lens.y - MARGIN.top) * UNIT;
      if (Math.abs(dx) <= lens.hx * UNIT && Math.abs(dy) <= lens.hy * UNIT) {
        lightPoint = { x: dx, y: dy, held: true };
      }
    }
    const held = lightPoint?.held;
    const lightMoving = stepSpring(glow, held ? LIGHT.press : 0,
      (2 * Math.PI) / Math.max(held ? LIGHT.rise : LIGHT.fade, 0.01),
      held ? Math.min(1, Math.max(0.05, 1 - LIGHT.riseBounce)) : 1, dt);
    const shine = saturate(glow.x);
    const span = Math.min(Math.max(LIGHT.sizeMin, LIGHT.sizeMax),
      Math.max(LIGHT.sizeMin, LIGHT.size * 2 * Math.max(lens.hx, lens.hy) * UNIT));
    const nextLight = shine > 0 ? [lightPoint.x / UNIT, lightPoint.y / UNIT, span / UNIT, shine * LIGHT.strength] : [0, 0, 1, 0];
    const lightChanged = nextLight.some((value, index) => value !== light[index]);
    light = nextLight;
    const mixTarget = cursor.active ? 1 : 0;
    const mixBefore = cursor.mix;
    cursor.mix += (mixTarget - cursor.mix) * Math.min(1, dt * 6);
    if (Math.abs(cursor.mix - mixTarget) < 0.002) cursor.mix = mixTarget;
    const redraw = a || b || lightChanged || cursor.moved || cursor.mix !== mixBefore;
    cursor.moved = false;
    lens = switchLens(pos.x, press.x);
    return { moving: a || b || lightMoving || cursor.mix !== mixTarget, redraw };
  }

  function frame() {
    const dx = cursor.x - (lens.x - MARGIN.x) * UNIT;
    const dy = cursor.y - (lens.y - MARGIN.top) * UNIT;
    if (Math.hypot(dx, dy) > 0.5) aim = Math.round(Math.atan2(dy, dx) * (360 / Math.PI));
    const angle = (aim * Math.PI) / 360;
    return {
      lens,
      position: pos.x,
      fillOpacity: saturate(pos.x),
      light,
      lightDir: cursor.mix ? [Math.cos(angle), Math.sin(angle)] : [0, -1],
      lightMix: cursor.mix,
    };
  }

  function reset(on) {
    cancel();
    Object.assign(pos, { x: on ? 1 : 0, v: 0 });
    Object.assign(press, { x: 0, v: 0 });
    Object.assign(glow, { x: 0, v: 0 });
    Object.assign(cursor, { x: 0, y: 0, active: false, moved: false, mix: 0 });
    lightPoint = null;
    light = [0, 0, 1, 0];
    lens = switchLens(pos.x, press.x);
  }

  return { down, move, up, cancel, tracks, step, frame, reset };
}

module.exports = { createSwitchSession, switchLens };
