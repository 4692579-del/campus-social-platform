// The default pills motion from Liquid Glass UI (MIT). See the notice in
// ../liquid-glass-select/LICENSE.txt and its original glass-accordion.tsx.
const { stepSpring } = require('../liquid-glass-select/popup-motion');
const { PILL_RADIUS, EXPANDED_SIDE_EDGE_STRENGTH } = require('../liquid-glass-field/card-material');

const MORPH_SECONDS = 0.45;

function ease(progress) {
  if (progress <= 0 || progress >= 1) return Math.max(0, Math.min(progress, 1));
  const x1 = 0.645;
  const x2 = 0.355;
  let t = progress;
  for (let i = 0; i < 8; i++) {
    const rest = 1 - t;
    const slope = 3 * x1 * rest ** 2 + 6 * (x2 - x1) * t * rest + 3 * (1 - x2) * t ** 2;
    if (Math.abs(slope) < 1e-6) break;
    const x = 3 * x1 * t * rest ** 2 + 3 * x2 * t ** 2 * rest + t ** 3;
    t = Math.max(0, Math.min(1, t - (x - progress) / slope));
  }
  return 3 * 0.045 * t * (1 - t) ** 2 + 3 * t ** 2 * (1 - t) + t ** 3;
}

const tween = x => ({ from: x, to: x, x, t: 0, d: 0, k: 1 });

function head(side, to) {
  const back = side.t < side.d && Math.abs(to - side.from) < 0.5;
  const progress = side.d > 0 ? ease(Math.min(1, side.t / side.d)) : 1;
  side.k = back ? Math.min(1, Math.max(0, progress * side.k + (1 - side.k))) : 1;
  side.from = side.x;
  side.to = to;
  side.t = 0;
  side.d = MORPH_SECONDS * side.k;
}

function walk(side, dt) {
  side.t += dt;
  if (side.t >= side.d) {
    side.x = side.to;
    return false;
  }
  side.x = side.from + (side.to - side.from) * ease(side.t / side.d);
  return true;
}

function createPill(closed, open, expanded) {
  const size = expanded ? open : closed;
  return {
    closed, open, expanded,
    width: tween(size.width),
    height: tween(size.height),
    canvasWidth: Math.ceil(Math.max(closed.width, open.width)),
    canvasHeight: Math.ceil(Math.max(closed.height, open.height)),
    moving: false,
    lit: false,
    glow: { x: 0, v: 0 },
    spread: { x: 0, v: 0 },
    hold: 0,
    level: 0,
    lightHeight: 0,
  };
}

function aimPill(pill, expanded, still = false) {
  if (pill.expanded === expanded) return;
  const target = expanded ? pill.open : pill.closed;
  pill.expanded = expanded;
  if (still) {
    pill.width = tween(target.width);
    pill.height = tween(target.height);
    pill.moving = pill.lit = false;
    pill.glow.x = pill.glow.v = pill.spread.x = pill.spread.v = pill.hold = 0;
    return;
  }
  if (expanded) {
    if (pill.glow.x < 0.08) pill.spread.x = pill.spread.v = 0;
    pill.level = Math.min(Math.max(pill.glow.x, 0) + 0.45, 3);
    pill.lightHeight = pill.height.x;
    pill.hold = 0.2;
    pill.lit = true;
  }
  head(pill.width, target.width);
  head(pill.height, target.height);
  pill.moving = true;
}

function advancePill(pill, dt) {
  if (pill.moving) {
    const wide = walk(pill.width, dt);
    const tall = walk(pill.height, dt);
    pill.moving = wide || tall;
  }
  if (pill.lit) {
    const holding = pill.hold > 0;
    pill.hold = Math.max(0, pill.hold - dt);
    const glow = stepSpring(pill.glow, holding ? pill.level : 0, { omega: holding ? 60 : 5.5, zeta: 1 }, dt);
    const spread = stepSpring(pill.spread, holding || pill.glow.x > 0.004 ? 1 : 0, { omega: 5, zeta: 1 }, dt);
    pill.lit = holding || glow || (spread && pill.glow.x > 0.004);
  }
  return pill.moving || pill.lit;
}

function pillLight(pill) {
  if (pill.glow.x <= 0.004) return null;
  return {
    x: pill.width.x / 2,
    y: pill.height.x / 2,
    radius: pill.lightHeight * (1.6 + 1.2 * Math.min(1, Math.max(0, pill.spread.x))),
    intensity: pill.glow.x * 3.55,
  };
}

function pillSideEdgeStrength({ closed, open, height }) {
  const travel = open.height - closed.height;
  const progress = travel > 0 ? Math.min(1, Math.max(0, (height.x - closed.height) / travel)) : 0;
  return 1 - (1 - EXPANDED_SIDE_EDGE_STRENGTH) * progress;
}

module.exports = { MORPH_SECONDS, PILL_RADIUS, createPill, aimPill, advancePill, pillLight, pillSideEdgeStrength };
