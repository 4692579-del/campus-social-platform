// UiUi cc7b613f LiquidMorphAnimation / MorphAnimationSettings (MIT, regular-glass/NOTICE.txt).
// Sample once. WebView animates position, shell curvature and content separately.
const { regularGlass, backdrop } = require('./regular-glass/material');
const { contour } = require('./regular-glass/field');
const { edgeImage } = require('./regular-glass/renderer');
const { readBlur } = require('./dock-blur');
const { Spring } = require('./motion/spring');

const OPEN_MS = 500;
const RETURN_MS = 320;
const STEPS = 20;
const rise = Spring.fromResponse(.14, 1);
const eject = Spring.fromResponse(.35, .75);
const absorb = Spring.fromResponse(.49, .8);

function samples(spring, duration, delay) {
  const kick = { x: rise.value(1, delay), v: rise.velocity(1, delay) };
  return Array.from({ length: STEPS }, (_, i) => {
    const t = i * duration / (STEPS * 1000);
    const push = { ...kick };
    if (t > delay) spring.update(push, 0, t - delay);
    // Overrounded targets W, then retargets to the menu radius at the same
    // tick as the kick. By superposition the second step preserves velocity.
    const delayed = t > delay ? spring.value(1, t - delay) : 0;
    return [spring.value(1, t), t <= delay ? rise.value(1, t) : push.x, delayed];
  });
}

// Like UiUi, retarget the kick after the first tick crossing 70 ms at 60 Hz.
const opening = samples(eject, OPEN_MS, 5 / 60);
const closing = samples(absorb, RETURN_MS, 5 / 60);
const round = x => Math.round(x * 10000) / 10000;

function remaining(phase, start, end) {
  const t = Math.max(0, Math.min(1, (phase - start) / (end - start)));
  return 1 - t * t * (3 - 2 * t);
}

// Normalized from repeated openings in the 29.97 fps reference. Interleave
// the early observations at 60 Hz, then sample the much slower settling tail.
// Time (ms), width, centre travel, blend from round to final aspect,
// corner relaxation, apparent text size. Times match menu-unfold / menu-ink.
const unfold = [
  [0,   0,     0,     0,    0,    0],
  [17,  .055,  .037,  .02,  0,    0],
  [33,  .105,  .136,  .05,  0,    0],
  [50,  .19,   .313,  .1,   0,    0],
  [67,  .298,  .54,   .19,  0,    .65],
  [83,  .405,  .757,  .28,  0,    .81],
  [100, .504,  .94,   .38,  0,    .92],
  [117, .616,  1.09,  .5,   0,    .99],
  [133, .713,  1.22,  .59,  0,    1.04],
  [150, .794,  1.294, .73,  .02,  1.075],
  [167, .86,   1.32,  .848, .1,   1.095],
  [183, .915,  1.307, .916, .28,  1.1],
  [200, .958,  1.267, .974, .49,  1.096],
  [233, 1.006, 1.168, 1,    .82,  1.07],
  [267, 1.023, 1.087, 1,    .97,  1.043],
  [300, 1.025, 1.04,  1,    1,    1.022],
  [333, 1.02,  1.009, 1,    1,    1.009],
  [367, 1.013, .994,  1,    1,    1.002],
  [400, 1.007, .989,  1,    1,    1],
  [450, 1.002, .995,  1,    1,    1],
];

function menuMotion({ width, height, originX, originY, vertical = true }, anchor) {
  const pivot = anchor.bottom - anchor.top || anchor.height || anchor.width || 24;
  const start = pivot * .5 / Math.max(width, height);
  const lift = width > 3 * height ? height * .28 : 80 * Math.max(.5, Math.min(1, (height - 60) / 140));
  const kick = originY > height / 2 ? -lift : lift;
  const radius = Math.min(32, width / 2, height / 2);
  const offset = originX - width / 2;
  const edge = vertical && Math.abs(offset) > .01;
  const free = Math.max(0, width / 2 - Math.abs(offset));
  const edgeShift = scale => Math.sign(offset) * Math.min(Math.abs(offset) * scale, (free + 8) * (1 - scale));
  function unfoldFrame([ms, size, travel, aspect, relax, ink], i) {
    // Keep the vertical lead at a screen edge without delaying the whole
    // expansion. At 167ms all placements share the same measured width.
    const lead = edge ? Math.min(1, Math.abs(offset) * 3 / width) * remaining(ms, 50, 167) : 0;
    const seed = Math.min(start, .09);
    const sx = seed + (1 - seed) * Math.max(0, (size - .04) / .96) * (1 - .55 * lead);
    const h = width + (height - width) * aspect;
    const sy = sx * h / height;
    const r = Math.min(width, h) / 2 * (1 - relax) + radius * relax;
    const x = edge ? edgeShift(sx) : offset * (sx - travel);
    const y = (originY - height / 2) * (sy - travel);
    // Reveal near-full-size, proportional rows through the moving clip.
    // Bound the inverse scale while the ink is still completely hidden.
    const zoom = ink ? Math.min(3.5, ink / sx) : 1;
    const name = '--in' + i;
    return name + ':translate3d(' + round(x) + 'px,' + round(y) + 'px,0) scale(' + round(sx) + ',' + round(sy) + ');'
      + name + 'r:' + round(r) + 'px / ' + round(r * height / h) + 'px;'
      + name + 'ink:scale(' + round(zoom) + ',' + round(zoom * height / h) + ');';
  }
  function frame([p, push, delayed], returning, i) {
    const progress = returning ? 1 - p : p;
    // Edge menus narrow before returning to their vertical axis.
    const growth = edge && progress < 1 ? Math.pow(progress, 4) * (4 - 3 * progress) : progress;
    const sx = start + (1 - start) * growth;
    // A one-row toolbar can be five times wider than it is tall.
    // Keep its ball within the row's vertical clearance while it unfurls.
    const naturalHeight = width + (height - width) * progress;
    const h = width > 3 * height
      ? Math.min(naturalHeight, height / Math.min(1, sx))
      : naturalHeight;
    const sy = h * sx / height;
    // LiquidMorphAnimation::shape clamps before the layer scale. Compensate
    // for our non-uniform Y scale so corners remain circular in screen space.
    const raw = returning ? radius + (width / 2 - radius) * p
      : width / 2 * (1 + p) + (radius - width) * delayed;
    const r = Math.max(0, Math.min(raw, width / 2, h / 2));
    const name = '--' + (returning ? 'out' : 'in') + i;
    // Draw the centre into the pivot while the rim flattens into the label.
    const phase = returning ? i / STEPS : 0;
    const tail = remaining(phase, .25, 1);
    const flatten = tail * tail;
    // Meet the soft first strokes before the trigger comes into focus.
    const approach = remaining(phase, edge ? .26 : .16, .56);
    const travel = progress * approach;
    // Hold the centre on the trigger for as long as the scaled panel fits.
    // Near the edge use up to 8px of the 12px gutter, then expand inward.
    const scaleX = sx * tail;
    const x = edge ? edgeShift(scaleX) : offset * (sx - travel) * tail;
    const y = (originY - height / 2) * (sy - travel) + kick * push * (start + (1 - start) * progress) * approach;
    return name + ':translate3d(' + round(x) + 'px,' + round(y * flatten) + 'px,0) scale('
      + round(scaleX) + ',' + round(sy * flatten) + ');'
      + name + 'r:' + round(r) + 'px / ' + round(r * height / h) + 'px;'
      + name + 'y:' + round(height / h) + ';';
  }
  const entry = vertical ? '--menu-entry:menu-unfold;--menu-text:menu-ink;--menu-form:menu-form 500ms linear backwards;'
    + '--menu-rim-in:menu-rim-in;--menu-stretch:menu-stretch;--menu-cut:menu-cut 208ms ease-out both;' : '';
  return entry + opening.map((sample, i) =>
    (vertical ? unfoldFrame(unfold[i], i) : frame(sample, false, i)) + frame(closing[i], true, i)).join('');
}

// A visible circular source must keep its full diameter at both ends.
// Transform around the menu centre, independently of the source position.
function circleMenuMotion({ width, height, originX, originY, diameter }, elapsed) {
  const returning = elapsed !== undefined;
  const radius = Math.min(32, width / 2, height / 2);
  const dx = originX - width / 2, dy = originY - height / 2;
  const start = diameter / width;
  const kick = Math.min(80, height * .28);
  function pose([p, push, delayed]) {
    const scale = start + (1 - start) * p;
    const h = width + (height - width) * p;
    const r = Math.min(width / 2, h / 2, width / 2 * (1 + p) + (radius - width) * delayed);
    return [dx * (1 - p), dy * (1 - p) + kick * push * scale, scale, h * scale / height, r, r * height / h];
  }
  const rest = pose([1, 0, 1]), circle = pose(opening[0]);
  const mix = (a, b, p) => a.map((v, i) => v + (b[i] - v) * p);
  function transform([x, y, sx, sy]) {
    return 'translate3d(' + round(x) + 'px,' + round(y) + 'px,0) scale(' + round(sx) + ',' + round(sy) + ')';
  }
  // Sample the backdrop in screen space. Only the text and dots scale.
  function lens(i, [x, y, sx, sy, rx, ry]) {
    const w = width * (1 - sx) / 2, h = height * (1 - sy) / 2;
    const inset = [h + y, w - x, h - y, w + x].map(v => round(v) + 'px').join(' ');
    return '--box' + i + ':' + inset + ';--curve' + i + ':' + round(rx * sx) + 'px / ' + round(ry * sy) + 'px;';
  }
  function frame(i, values) {
    const name = (returning ? '--out' : '--in') + i;
    return name + ':' + transform(values) + ';' + name + 'r:' + round(values[4]) + 'px / ' + round(values[5]) + 'px;'
      + lens(i, values);
  }
  if (!returning) return opening.map((sample, i) => frame(i, pose(sample))).join('') + lens(STEPS, rest);

  // A tap outside during entry starts from the interpolated on-screen frame.
  const index = Math.max(0, elapsed / OPEN_MS * STEPS);
  const n = Math.floor(index);
  const from = n >= STEPS ? rest : mix(pose(opening[n]), n + 1 < STEPS ? pose(opening[n + 1]) : rest, index - n);
  return '--out-end:' + transform(circle) + ';' + lens(STEPS, circle) + closing.map(([p, push], i) => {
    const values = mix(from, circle, Math.min(1, p));
    values[1] += kick * push * values[2];
    return frame(i, values);
  }).join('');
}

// The native backdrop and edge are present from the first layout to dismissal.
function menuMaterial(api, { width, height, radius = 32, stretch = false }) {
  let dpr = 2;
  try { dpr = api.getWindowInfo().pixelRatio || dpr; } catch (_) { /* Older clients. */ }
  const glass = regularGlass(width, height, dpr, readBlur(api), radius);
  const { filter, bleedFilter, weight } = backdrop(glass);
  // Compact menus (including the five report reasons) fit a single texture.
  // For a large panel only compress the straight spans of the sampling grid.
  // Normals, light spread and the backdrop still use the actual panel bounds.
  const packed = glass.m >= 160 && (glass.r === 32 || glass.r === 34) && Math.max(width, height) > 224;
  const corner = Math.ceil(glass.extent) + 8; // include the shifted shadow
  const source = packed ? { ...glass, atlas: 160, span: 80 - corner } : glass;
  const image = edgeImage(api, source);
  // Each background crops the same PNG. The middle of a straight edge is
  // centred in its strip; only that axis stretches. Keep the corner pitch.
  const cut = glass.pad + Math.min(packed ? corner : Math.ceil(glass.extent), glass.m / 2 - 1);
  let slices = '';
  if ((stretch || packed) && image) {
    const w = (source.atlas || width) + 2 * glass.pad;
    const h = (source.atlas || height) + 2 * glass.pad;
    const span = size => (100 * size / (size - 2 * cut)).toFixed(5) + '%';
    slices = '--cut:' + cut + 'px;--edge-background:none;--tile-display:block;'
      + '--atlas-w:' + w + 'px;--atlas-h:' + h + 'px;'
      + '--span-x:' + span(w) + ';--span-y:' + span(h) + ';';
  }
  return '--radius:' + glass.r + 'px;--transfer:' + filter + ';--bleed:' + bleedFilter
    + ';--weight:' + weight + ';--shadow:' + glass.shadow * Math.SQRT2 + 'px;--alpha:' + glass.opacity
    + ';--rim:' + glass.rim + 'px;--rim-alpha:' + (-glass.bias * (3 - 2 * .92)) + ';'
    + '--contour:' + contour(glass, stretch) + ';' + slices + '--edge-pad:-' + glass.pad + 'px;'
    + (image ? '--edge-image:url("' + image + '");--edge-ready:1;' : '');
}

// Stagger the two common sizes after the page opens. A cold tap
// still produces the complete material in its first and only opening patch.
function prepareMenuEdges(api, page) {
  if (!api?.createOffscreenCanvas || !api.getWindowInfo) return;
  let timer, cancelled = false;
  function warm(rows) {
    if (cancelled || page._unloaded || page._visible === false || page._postPopover) return;
    let info;
    try { info = api.getWindowInfo(); } catch (_) { return; }
    const unit = (info.windowWidth || 375) / 750;
    edgeImage(api, regularGlass(286 * unit, (18 + rows * 72) * unit, info.pixelRatio || 2));
    if (rows === 2) schedule(3);
  }
  function schedule(rows) {
    timer = setTimeout(() => warm(rows), rows === 2 ? 900 : 350);
  }
  schedule(2);
  return () => { cancelled = true; clearTimeout(timer); };
}

// The trigger sits 16px after the 70rpx back button at 34rpx.
function navMenuLayout(api, {navTop,navButtonHeight,navHeight,windowWidth}, fullHeight, preferredWidth = 250){
  const info=api.getWindowInfo();
  const screen=windowWidth || info.windowWidth || 375;
  const unit=screen/750, diameter=70*unit;
  const x=139*unit+16, y=(navTop ?? navHeight-40)+(navButtonHeight || 32)/2;
  let right=screen-12;
  try{right=Math.min(right,(api.getMenuButtonBoundingClientRect().left || screen)-8);}catch(_){/* Older clients. */}
  const width=Math.min(preferredWidth,Math.max(190,right-12),screen-24);
  const left=Math.max(12,Math.min(x-diameter/2-8,right-width));
  const top=Math.max(info.statusBarHeight || 0,y-diameter/2);
  const available=(info.windowHeight || 667)-top-16;
  const height=Math.min(fullHeight,Math.max(120,available));
  return {width,height,left,top,originX:x-left,originY:y-top,diameter,dotScale:width/diameter,compact:width<234,scroll:height<fullHeight};
}

module.exports = { navMenuLayout, menuMotion, circleMenuMotion, menuMaterial, prepareMenuEdges, OPEN_MS, RETURN_MS };
