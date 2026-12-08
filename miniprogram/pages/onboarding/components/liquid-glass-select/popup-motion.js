// Stretch motion from Liquid Glass UI (MIT), glass-popup.tsx and engine.ts.
// See LICENSE.txt. Match the Default tempo of the Select demo.
const { mix } = require('../../../../utils/liquid-glass-lens');

const TUNE = {
  weight: 6, openSpeed: 11, openDamping: 1, closeSpeed: 26, detachAt: 0.1,
  snapSpeed: 5.6, neckSoftness: 50, neckPull: 11, kick: 6, recoilSpeed: 4,
  recoilDamping: 1, triggerSag: 6, itemsAt: 0.85, itemsGap: 0.06, itemsFade: 0.22,
  smallNeckSoftness: 14, smallEdgeFade: 1, smallEdgeReach: 0.5, smallNeck: 0.6, smallNeckWide: 1.2,
};
const ATTACH = { omega: 28, zeta: 1 };
const LET_GO = { omega: 16, zeta: 1 };
const PRESS = { omega: 16, zeta: 0.6 };
const HOVER_X = { omega: 17, zeta: 0.42 };
const HOVER_Y = { omega: 12, zeta: 0.34 };
const LIST_OUT = 0.07;
const GLOW = {
  stack: 3, hold: 0.2, rise: 60, fade: 5.5, spreadSpeed: 5,
  reach: 1.65, spread: 3, cover: 0.9, coverUntil: 0.1, coverFade: 10,
  select: 0.45, selectReach: 1.6, selectSpread: 1.2, selectLeave: 0.5,
};

const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const smooth = (start, end, value) => {
  const t = clamp((value - start) / (end - start));
  return t * t * (3 - 2 * t);
};
const spring = () => ({ x: 0, v: 0 });

function stepSpring(state, target, { omega, zeta }, dt) {
  const d = state.x - target;
  if (zeta > 0.9995) {
    const b = state.v + omega * d;
    const e = Math.exp(-omega * dt);
    state.x = target + (d + b * dt) * e;
    state.v = (state.v - omega * b * dt) * e;
  } else {
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const b = (state.v + zeta * omega * d) / wd;
    const e = Math.exp(-zeta * omega * dt);
    const cos = Math.cos(wd * dt);
    const sin = Math.sin(wd * dt);
    const x = (d * cos + b * sin) * e;
    state.x = target + x;
    state.v = e * wd * (b * cos - d * sin) - zeta * omega * x;
  }
  const scale = Math.max(1, Math.abs(target));
  const settled = Math.abs(state.x - target) < 5e-4 * scale && Math.abs(state.v) < 0.005 * scale;
  if (settled) {
    state.x = target;
    state.v = 0;
  }
  return !settled;
}

class PopupMotion {
  constructor(optionSlots = 0) {
    this.optionSlots = optionSlots;
    this.reset();
  }

  reset() {
    this.open = spring();
    this.bridge = spring();
    this.recoil = spring();
    this.press = spring();
    this.scale = { x: 1, v: 0 };
    this.hoverX = spring();
    this.hoverY = spring();
    this.glow = spring();
    this.spread = spring();
    this.light = { x: 0, y: 0, hold: 0, level: 0, wide: false, option: false };
    this.frames = [];
    this.time = 0;
    this.rewind = null;
    this.reveal = 0;
    this.out = 0;
    this.joined = false;
    this.wasJoined = false;
    this.pushed = false;
    this.snapped = false;
    this.wasShut = true;
    this.settle = 0;
  }

  lightAt(x, y, wide, option = false) {
    if (this.glow.x < 0.08) this.spread = spring();
    this.light = { x, y, wide, option, hold: GLOW.hold,
      level: Math.min(Math.max(this.glow.x, 0) + (option ? GLOW.select : 1), GLOW.stack) };
  }

  step(dt, goal, pressed, count, width, panelPresent) {
    if (goal && this.open.x === 0 && !this.pushed && !pressed && !this.light.hold && this.glow.x < 0.08) {
      this.lightAt(0, 0, true);
    }
    const moving = this.advance(dt, goal, count, panelPresent);
    const shut = !goal && this.open.x < 0.004;
    if (shut && !this.wasShut) this.settle = 0.16;
    this.wasShut = shut;
    const greeting = this.settle > 0;
    this.settle = Math.max(0, this.settle - dt);
    const pressMoving = stepSpring(this.press, pressed && shut ? 1 : 0, PRESS, dt);
    const maxScale = 1 + 12 / width;
    const targetScale = pressed && shut ? Math.min(1.08, maxScale) : greeting && shut ? Math.min(1.04, maxScale) : 1;
    const scaling = stepSpring(this.scale, targetScale, PRESS, dt);
    const hoverXMoving = stepSpring(this.hoverX, greeting && shut ? 1 : 0, HOVER_X, dt);
    const hoverYMoving = stepSpring(this.hoverY, greeting && shut ? 1 : 0, HOVER_Y, dt);
    const openingLight = this.light.wide && goal;
    const lit = openingLight ? this.open.x < GLOW.coverUntil : pressed || this.light.hold > 0;
    this.light.hold = Math.max(0, this.light.hold - dt);
    const glowMoving = stepSpring(this.glow, lit ? this.light.level : 0,
      { omega: lit ? GLOW.rise : openingLight ? GLOW.coverFade : GLOW.fade, zeta: 1 }, dt);
    const lightSpreading = stepSpring(this.spread, lit || this.glow.x > 0.004 ? 1 : 0,
      { omega: GLOW.spreadSpeed, zeta: 1 }, dt);
    return moving || pressMoving || scaling || hoverXMoving || hoverYMoving || greeting || this.light.hold > 0 || glowMoving || (lightSpreading && this.glow.x > 0.004);
  }

  advance(dt, goal, count, panelPresent) {
    if (goal && this.open.x === 0 && !this.pushed) {
      this.frames = [];
      this.time = 0;
    }
    const shown = Math.max(count, this.optionSlots) * TUNE.itemsGap + TUNE.itemsFade;
    if (!goal && this.rewind === null && this.frames.length > 1 && this.open.x > 0.004) {
      let i = this.frames.length - 1;
      while (i > 0 && this.frames[i].open >= 0.995 && this.frames[i].bridge <= 0.02 && this.frames[i].reveal >= shown) i--;
      this.rewind = this.frames[Math.min(i + 1, this.frames.length - 1)].t;
    }
    if (goal && this.rewind !== null) {
      this.time = this.rewind;
      this.frames = this.frames.filter(frame => frame.t <= this.time);
      this.rewind = null;
      this.open.v = this.bridge.v = this.recoil.v = 0;
      this.pushed = this.open.x > 0.02;
    }
    if (this.rewind !== null) return this.playBackward(dt);

    const kick = TUNE.kick / TUNE.weight;
    const opening = stepSpring(this.open, goal ? 1 : 0,
      goal ? { omega: TUNE.openSpeed, zeta: TUNE.openDamping } : { omega: TUNE.closeSpeed, zeta: 0.7 }, dt);
    const attached = panelPresent && (!goal || this.open.x < TUNE.detachAt);
    const bridging = stepSpring(this.bridge, attached ? 1 : 0,
      attached ? ATTACH : this.snapped ? LET_GO : { omega: TUNE.snapSpeed, zeta: 1 }, dt);
    if (goal && !this.pushed && this.open.x > 0.02) {
      this.pushed = true;
      this.recoil.v += kick * 0.5;
    }
    if (!goal) this.pushed = this.snapped = false;
    if (this.wasJoined && !this.joined && goal && !this.snapped) {
      this.snapped = true;
      this.recoil.v += kick;
    }
    if (!this.wasJoined && this.joined && !goal) this.recoil.v += kick * 0.5;
    this.wasJoined = this.joined;
    let recoiling = stepSpring(this.recoil, 0,
      { omega: TUNE.recoilSpeed / Math.sqrt(TUNE.weight), zeta: Math.min(TUNE.recoilDamping, 0.999) }, dt);
    if (recoiling && Math.abs(this.recoil.x) < 0.006 && Math.abs(this.recoil.v) < 0.02) {
      this.recoil = spring();
      recoiling = false;
    }
    if (goal) {
      this.out = 1;
      if (this.open.x > TUNE.itemsAt) this.reveal = Math.min(99, this.reveal + dt);
    } else {
      this.out = Math.max(0, this.out - dt / LIST_OUT);
      if (!this.out) this.reveal = 0;
    }
    const moving = opening || bridging || recoiling || (goal ? this.reveal < shown : this.out > 0);
    if (goal && moving && this.frames.length < 1500) {
      this.time += dt;
      this.frames.push({ t: this.time, open: this.open.x, bridge: this.bridge.x, rc: this.recoil.x, reveal: this.reveal, snapped: this.snapped });
    }
    return moving;
  }

  playBackward(dt) {
    this.rewind -= dt * TUNE.closeSpeed / TUNE.openSpeed;
    if (this.rewind <= 0) {
      this.rewind = null;
      this.frames = [];
      this.open = spring();
      this.bridge = spring();
      this.recoil = spring();
      this.joined = this.wasJoined = this.pushed = this.snapped = false;
      this.reveal = this.out = 0;
      return false;
    }
    let i = this.frames.length - 2;
    while (i > 0 && this.frames[i].t > this.rewind) i--;
    const a = this.frames[i];
    const b = this.frames[i + 1];
    const t = clamp((this.rewind - a.t) / Math.max(b.t - a.t, 1e-4));
    this.open.x = mix(a.open, b.open, t);
    this.bridge.x = mix(a.bridge, b.bridge, t);
    this.recoil.x = mix(a.rc, b.rc, t);
    this.open.v = this.bridge.v = this.recoil.v = 0;
    this.snapped = a.snapped;
    this.wasJoined = this.joined;
    this.reveal = mix(a.reveal, b.reveal, t);
    this.out = Math.max(0, this.out - dt / LIST_OUT);
    return true;
  }

  shape({ width, triggerY, triggerHeight, panelY, panelHeight, panelRadius, direction, pad }, panelPresent) {
    const bridge = clamp(this.bridge.x, 0, 1.1);
    const recoil = Math.round(this.recoil.x * 128) / 128;
    const hold = panelPresent ? bridge * smooth(0, 0.6, clamp(this.open.x)) : 0;
    const sag = direction * TUNE.triggerSag * hold;
    const scale = mix(1, Math.min(1.08, 1 + 12 / width), clamp(this.press.x, -0.12, 1.15));
    const body = {
      x: pad + width / 2,
      y: triggerY + triggerHeight / 2 + sag,
      hx: width / 2 * scale + triggerHeight * 0.08 * this.hoverX.x - 1.5 * hold + 3.2 * recoil,
      hy: triggerHeight / 2 * scale + triggerHeight * 0.08 * this.hoverY.x + hold - 2 * recoil,
    };
    body.radius = Math.min(body.hx, body.hy);
    const sway = { y: sag, sx: this.scale.x * (1 + (3.2 * recoil - 1.5 * hold) / (width / 2)), sy: this.scale.x * (1 + (hold - 2 * recoil) / (triggerHeight / 2)) };
    this.joined = false;
    if (!panelPresent) return { body, sway, blob: null, outside: 0, light: this.lightShape(body, null, triggerHeight, sag, 0) };

    const y = clamp(this.open.x, -0.04, 1.08);
    const t = clamp(y);
    const edge = direction < 0 ? triggerY : triggerY + triggerHeight;
    const panelNear = direction < 0 ? panelY + panelHeight : panelY;
    const panelFar = direction < 0 ? panelY : panelY + panelHeight;
    const near = mix(edge - direction * 6, panelNear - direction * TUNE.neckPull * bridge, smooth(0, 0.3, t));
    const far = mix(edge - direction, panelFar, y);
    const hx = mix(width * 0.3, width / 2, y) * (1 - 0.012 * recoil);
    const hy = Math.max(Math.abs(far - near) / 2, 0.5);
    const small = 1 - smooth(2, 2.4, width / triggerHeight);
    const softness = Math.max(mix(TUNE.neckSoftness, TUNE.smallNeckSoftness, small) * bridge * smooth(0, 90, direction * (far - edge)), 0.05);
    this.joined = softness > 2 * Math.max(direction * (near - (body.y + direction * body.hy)), 0);
    const blob = {
      x: body.x, y: (near + far) / 2, hx, hy,
      radius: Math.min(mix(panelRadius, panelRadius * 1.8, bridge), hx, hy),
      softness,
      neck: Math.max(width * mix(0.2, 0.6, clamp(bridge)), small * triggerHeight * mix(TUNE.smallNeck, TUNE.smallNeckWide, clamp(bridge))),
      fade: small * TUNE.smallEdgeFade, reach: TUNE.smallEdgeReach,
    };
    const card = (1 - smooth(0, 0.35, clamp(bridge))) * smooth(0.35, 0.8, t);
    return {
      body, sway, blob, parted: card > 0 && !this.joined,
      outside: smooth(0, 48, direction * (far - edge)),
      light: this.lightShape(body, blob, triggerHeight, sag, t),
    };
  }

  lightShape(body, blob, triggerHeight, sag, open) {
    const light = this.light;
    if (this.glow.x <= 0.004) return null;
    const wide = light.wide && blob ? smooth(0, 1, open) : 0;
    const spread = clamp(this.spread.x);
    const reach = triggerHeight * (light.option ? GLOW.selectReach + GLOW.selectSpread * spread : GLOW.reach + GLOW.spread * spread);
    return {
      x: mix(body.x + light.x, blob?.x ?? body.x, wide),
      y: mix(body.y + light.y - sag, blob?.y ?? body.y, wide),
      radius: mix(reach, blob ? Math.max(reach, 2 * GLOW.cover * Math.hypot(blob.hx, blob.hy)) : reach, wide),
      intensity: this.glow.x * 3.55 * (light.option ? smooth(GLOW.selectLeave, 1, open) : 1),
      reachesPanel: light.wide || light.option,
    };
  }

  option(index, count = 1) {
    const elapsed = Number(this.reveal.toFixed(3));
    const slot = index * (Math.max(count, this.optionSlots) - 1) / Math.max(1, count - 1);
    const reveal = clamp((elapsed - slot * TUNE.itemsGap) / TUNE.itemsFade);
    return { opacity: Number(this.out.toFixed(3)) * reveal, y: 6 * (1 - reveal) };
  }
}

module.exports = { PopupMotion, stepSpring };
