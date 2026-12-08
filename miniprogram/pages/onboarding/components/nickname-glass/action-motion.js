// Adapts the single droplet in GlassLayer (MIT, ../liquid-glass-select/LICENSE.txt).
// https://github.com/bilalgursen/liquid-glass/blob/main/src/components/liquid-glass/glass-layer.tsx
const { stepSpring } = require('../liquid-glass-select/popup-motion');

const OUT = { omega: 5, zeta: 0.72 };
const IN = { omega: 13, zeta: 0.7 };
const HOVER_X = { omega: 17, zeta: 0.42 };
const HOVER_Y = { omega: 12, zeta: 0.34 };
const SCALE = { omega: 16, zeta: 0.6 };
const WIDTH_TIME = 0.3;
const clamp = (x, max = 1) => Math.max(0, Math.min(max, x));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const spring = (x = 0) => ({ x, v: 0 });

// The lg Action Button's spacer changes by 36px at a height of 48px.
// Evaluate its cubic-bezier(.2,.8,.2,1) at the same time as the glass spring.
function spacerEase(progress) {
  if (progress === 0 || progress === 1) return progress;
  const coordinate = (t, a, b) => 3 * t * (1 - t) * (a * (1 - t) + b * t) + t ** 3;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 18; i++) {
    const t = (low + high) / 2;
    if (coordinate(t, 0.2, 0.2) < progress) low = t;
    else high = t;
  }
  return coordinate((low + high) / 2, 0.8, 1);
}

class ActionMotion {
  constructor(apart) {
    this.apart = apart;
    this.drop = spring(apart ? 1 : 0);
    this.closing = apart ? 0 : 1;
    this.growX = spring();
    this.growY = spring();
    this.scale = spring(1);
    this.nod = 0;
    this.nodDue = false;
    this.spacer = apart ? 1 : 0;
    this.spacerFrom = this.spacer;
    this.spacerTime = WIDTH_TIME;
    this.spacerFactor = 1;
    this.spacerElapsed = WIDTH_TIME;
  }

  aim(apart) {
    if (this.apart === apart) return;
    this.apart = apart;
    this.nodDue = !apart && this.drop.x >= 0.15;
    if (!this.nodDue) this.nod = 0.16;
    // CSS shortens a running transition when it reverses toward its start.
    this.spacerFactor = this.spacerElapsed < this.spacerTime
      ? 1 - this.spacerFactor * (1 - spacerEase(this.spacerElapsed / this.spacerTime))
      : 1;
    this.spacerFrom = this.spacer;
    this.spacerTime = this.spacerFactor * WIDTH_TIME;
    this.spacerElapsed = this.spacer === Number(apart) ? this.spacerTime : 0;
  }

  visualWidth(width, spacerTravel) {
    return width + spacerTravel * this.spacer;
  }

  step(dt, width, spacerTravel) {
    this.spacerElapsed = Math.min(this.spacerElapsed + dt, this.spacerTime);
    const widthMoving = this.spacerElapsed < this.spacerTime;
    this.spacer = widthMoving
      ? mix(this.spacerFrom, Number(this.apart), spacerEase(this.spacerElapsed / this.spacerTime))
      : Number(this.apart);
    const nodding = this.nod > 0;
    this.nod = Math.max(0, this.nod - dt);
    const hover = nodding ? 1 : 0;
    const x = stepSpring(this.growX, hover, HOVER_X, dt);
    const y = stepSpring(this.growY, hover, HOVER_Y, dt);
    const scale = stepSpring(this.scale, nodding ? Math.min(1.04, 1 + 12 / this.visualWidth(width, spacerTravel)) : 1, SCALE, dt);
    const drop = stepSpring(this.drop, this.apart ? 1 : 0, this.apart ? OUT : IN, dt);
    this.closing = clamp(this.closing + (this.apart ? -1 : 1) * dt * 12);
    if (this.nodDue && (this.apart || this.drop.x < 0.15)) {
      this.nodDue = false;
      this.nod = 0.16;
    }
    return x || y || scale || drop || widthMoving || this.nod > 0 || this.nodDue;
  }

  shape(width, height, padding, spacerTravel) {
    const t = clamp(this.drop.x, 1.06);
    const pull = height * 1.25 * t;
    const center = padding + width / 2;
    const y = padding + height / 2;
    const visualWidth = this.visualWidth(width, spacerTravel);
    // The source divides its shape by the host scale before painting. Work in
    // screen pixels here, leaving the native input and the canvas box fixed.
    const scale = Math.max(0.5, this.scale.x);
    const grow = height * 0.08;
    const hy = height / 2 + grow * this.growY.x;
    const hx = (visualWidth - pull) / 2 + grow * this.growX.x;
    const dropX = center + (visualWidth - height) / 2 +
      grow * mix(this.growX.x - this.growY.x, this.growX.x * 0.5, smooth(0, 0.15, t));
    const bridge = height * 0.34 * smooth(0, 0.15, t) * (1 - smooth(0.8, 1, t));
    const dip = Math.hypot(hy, pull / 2) - hy;
    const softness = Math.max(0.001 * scale, mix(bridge * scale, Math.min(bridge * scale, 4 * dip), this.closing));

    return {
      body: { x: center - pull / 2, y, hx, hy, radius: Math.max(0, Math.min(hx, hy) - 0.5 * scale) },
      droplet: t > 0.001 ? { x: dropX, radius: hy, softness } : null,
      outside: 0,
      separateFill: true,
      iconAlpha: smooth(0.12, 0.8, t),
      canClear: this.apart && t >= 0.7,
    };
  }
}

module.exports = { ActionMotion };
