// UiUi InsetGrouped / IPR continuousBoxValue, KitGalleryWebGL 0697734ad85c.
// MIT sources and attribution in utils/regular-glass/NOTICE.txt.
const { EXTENT, sat } = require('./regular-glass/material');
const CARD_RADIUS = 26;
const cornerExtent = (hx, hy, radius = CARD_RADIUS) => EXTENT * Math.min(radius, hx, hy);

function cardDistance(hx, hy, radius = CARD_RADIUS) {
  const r = Math.min(radius, hx, hy);
  const extent = cornerExtent(hx, hy, radius);
  const blendX = sat((extent - hx) / (extent - r));
  const blendY = sat((extent - hy) / (extent - r));
  return (x, y) => {
    const dx = Math.abs(x) - hx, dy = Math.abs(y) - hy;
    if (Math.min(dx, dy) <= -extent) return Math.max(dx, dy);
    const u = 1 + dx / extent, v = 1 + dy / extent;
    const t = Math.min(u, v) / Math.max(u, v);
    const k = (((.926054 * t - 3.15601) * t + 3.64122) * t - 1.26803) * t - .268531;
    const continuous = extent * (Math.hypot(u, v) - 1 / (1 + t * t * k));
    const weight = v > u ? blendX : blendY;
    if (!weight) return continuous;
    const circle = Math.hypot(Math.max(0, dx + r), Math.max(0, dy + r)) - r;
    return continuous + weight * (circle - continuous);
  };
}

// Sample the same zero contour for native views, including WebGL fallback.
function cardClip(width, height, fixedCorners = false, radius = CARD_RADIUS) {
  const hx = width / 2, hy = height / 2;
  const distance = cardDistance(hx, hy, radius);
  const extent = cornerExtent(hx, hy, radius);
  const a = Math.min(extent, hx), b = Math.min(extent, hy);
  const corner = [];
  for (let i = 0; i <= 32; i++) {
    const angle = Math.PI * i / 64;
    const x = a * Math.sin(angle), y = b * Math.cos(angle);
    let lo = 0, hi = Math.SQRT2;
    for (let j = 0; j < 15; j++) {
      const t = (lo + hi) / 2;
      if (distance(hx - a + t * x, hy - b + t * y) > 0) hi = t;
      else lo = t;
    }
    corner.push([hx - a + lo * x, hy - b + lo * y]);
  }
  // Pin corner samples to the four edges as cards vary in height.
  const inset = (sign, value) => {
    const offset = 'min(50%, ' + value.toFixed(3) + 'px)';
    return sign < 0 ? offset : 'calc(100% - ' + offset + ')';
  };
  const points = [];
  for (const [sx, sy] of [[1, -1], [1, 1], [-1, 1], [-1, -1]]) {
    for (const [x, y] of corner) {
      if (fixedCorners) {
        points.push(inset(sx, hx - x) + ' ' + inset(sy, hy - y));
        continue;
      }
      points.push((50 + sx * x * 50 / hx).toFixed(3) + '% ' + (50 + sy * y * 50 / hy).toFixed(3) + '%');
    }
    corner.reverse();
  }
  return 'polygon(' + points.join(',') + ')';
}

function fixedCardClip(radius = CARD_RADIUS) {
  const span = Math.ceil(radius * EXTENT) * 2;
  return cardClip(span, span, true, radius);
}

// Size-independent continuous-corner paths, never recomputed on animation ticks.
const listCardClip = fixedCardClip(CARD_RADIUS);
const photoCardClip = fixedCardClip(16);

module.exports = { listCardClip, photoCardClip, CARD_RADIUS, cornerExtent, cardDistance, cardClip, fixedCardClip };
