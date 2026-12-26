// UiUi cc7b613f GlassMaterialProvider / GlassLayers, IPR 76ece46c
// GlassBackgroundRender and uikit.even.how WebGL (see NOTICE.txt).
const { clampBlur, DEFAULT_BLUR } = require('../dock-blur');
const sat = x => Math.max(0, Math.min(1, x));
const mix = (a, b, t) => a + (b - a) * t;
const luma = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
const EXTENT = 1.528665;

function captureScale(blur, fill, dpr) {
  const buckets = dpr >= 3 ? [.125, .25, 1 / 3, .5] : [.125, .25, .5];
  const leak = x => Math.exp(-(Math.PI ** 2) * x * x / 4);
  return buckets.find(k => .4 * (leak(blur * k) + leak(fill * k)) <= .05) || .5;
}

function regularGlass(width, height, dpr, blur, radius = 32) {
  const m = Math.min(width, height);
  const t = sat((m - 64) / 96);
  const r = Math.min(m / 2, radius);
  const extent = r * EXTENT;
  const blend = half => sat((extent - half) / (extent - r));
  const bx = blend(width / 2), by = blend(height / 2);
  const spread = (80 + 10 * sat((m - 96) / 96)) * Math.PI / 180;
  const pixel = 1 / (dpr > 0 ? dpr : 1);
  const fill = clampBlur(blur), base = 5 * fill / DEFAULT_BLUR;
  const shadow = 4 + 20 * t;
  return {
    width, height, m, t, r, extent, bx, by, inset: mix(extent, r, Math.max(bx, by)),
    pixel, rim: pixel < .5 ? 1.6 * pixel : pixel, bias: pixel < .5 ? -.3 : -.25,
    side: Math.cos(106 * Math.PI / 180), key: Math.cos(spread), diffuse: Math.cos(.65 * spread),
    oval: t > 0 ? .5 : 0, shadow, opacity: .3 * (.04 + .36 * t), pad: Math.ceil(2 * shadow + 8),
    base, fill, scale: captureScale(base * .8 * t, fill, dpr),
    bleed: t > 0 ? Math.min(.35 * m, 160) : 0,
  };
}

// Use the website's piecewise linear blur ramps, including its coincident last two knots.
function blurRadius(g, distance) {
  const a = .8 * g.t, b = .4 * g.t;
  const inner = mix(a, b, sat((distance + g.m / 2) / Math.max(1e-6, g.m / 2 - 1)));
  return g.base * (distance >= 0 ? 1 : mix(inner, .5, sat(distance + 1)));
}

// Centered Rec.709 YCbCr composite. UiUi premultiplies the white fill.
function transfer(rgb, white, black, saturation, fill) {
  const [r, g, b] = rgb;
  const y = mix(black, white, luma(rgb));
  const cb = (-.1146 * r - .3854 * g + .5 * b) * saturation;
  const cr = (.5 * r - .4542 * g - .0458 * b) * saturation;
  return [y + 1.5748 * cr, y - .187324 * cb - .468124 * cr, y + 1.8556 * cb]
    .map(c => mix(c, 1, fill));
}

function faceColor(g, primary, fill, bleed, distance) {
  const combined = primary.map((c, i) => mix(mix(c, Math.max(c, fill[i]), .9), fill[i], .5));
  const y = luma(combined), s = sat(1 - .06 * y);
  const face = transfer(combined.map(c => s * (c + .3 * (1 - s) * (c - y))), 1.03, .4, 1.2, .2);
  const edge = transfer(bleed, 1, .9, 1.2, 0);
  const tone = sat(.2125 * face[0] + .7154 * face[1] + .0721 * face[2]);
  const weight = .5 * g.t * tone ** 4 * sat(1 - distance) ** 2;
  return face.map((c, i) => mix(c, edge[i], weight));
}

// Native views cannot bind the live page as a texture. Project the non-linear
// transfer onto the native filter's RGB basis. Leave clipping until after saturation.
function backdrop(g) {
  const gray = v => [v, v, v];
  const sample = c => faceColor(g, c, c, c, -1);
  const primary = c => faceColor(g, c, c, c, 1);
  const black = primary(gray(0))[0], white = primary(gray(1))[0];
  const mid = primary(gray(.8)), red = primary([.9, .8, .8]);
  const chroma = (red[0] - red[1] - mid[0] + mid[1]) * 10;
  const gain = white - black, brightness = gain + 2 * black;
  const radius = blurRadius(g, -g.m / 4);
  const sigma = Math.hypot(radius, g.fill, .5 / g.scale);
  // The gallery samples an undimmed page. Undo the black modal scrim
  // before the colour matrix while leaving the rest of the page dimmed.
  const filter = 'blur(' + sigma.toFixed(2) + 'px) var(--glass-input, brightness(1)) contrast(' + (gain / brightness).toFixed(5)
    + ') brightness(' + brightness.toFixed(5) + ') saturate(' + (chroma / gain).toFixed(4) + ')';
  // The second backdrop samples the first, already transformed layer. Undo
  // its luminance scale before applying the bleed matrix's .9..1 range.
  const bleedGain = .1 / gain, bleedBias = .9 - black * bleedGain;
  const level = bleedGain + 2 * bleedBias;
  const bleedFilter = 'blur(' + g.bleed.toFixed(2) + 'px) contrast(' + (bleedGain / level).toFixed(5)
    + ') brightness(' + level.toFixed(5) + ') saturate(' + (1.2 / (chroma * bleedGain)).toFixed(4) + ')';
  return { filter, bleedFilter, weight: .5 * g.t * luma(sample(gray(.8))) ** 4 };
}

module.exports = { EXTENT, sat, mix, regularGlass, blurRadius, faceColor, backdrop };
