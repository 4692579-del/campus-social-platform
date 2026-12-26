// The center sweep from bilalgursen/liquid-glass. See LICENSE-complete-sweep.txt.
const GATHER_MS = 1500;
const HOLD = 1.35;
const STRIKE = 1.8;
const SNAP_MS = 700 * (1 - HOLD / STRIKE);
const LAUNCH_MS = GATHER_MS + SNAP_MS;
const WAVE_SECONDS = 3.93;
const RIM_SOFTNESS = 205.8;
const MIN_LIGHT_ALPHA = 1 / 255;
const TAU = 2 * Math.PI;
const DOT_COUNT = 89;
const LUMP_COUNT = 7;
const themeBlue = [0, 136, 255];
const tint = opacity => themeBlue.map(channel => Math.round(255 + (channel - 255) * opacity));
const BLUE = [themeBlue, tint(.88), tint(.65), tint(.16)];

const clamp = x => Math.max(0, Math.min(1, x));
const mix = (a, b, t) => a + (b - a) * t;
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function bezier(x, x1, y1, x2, y2) {
  if (x <= 0 || x >= 1) return clamp(x);
  const axis = (t, a, b) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 24; i++) {
    const t = (low + high) / 2;
    if (axis(t, x1, x2) < x) low = t;
    else high = t;
  }
  return axis((low + high) / 2, y1, y2);
}

function oklab(rgb) {
  const [r, g, b] = rgb.map(value => {
    const x = value / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const [deep, vivid, light, pale] = BLUE;
const middle = (a, b) => a.map((value, i) => mix(value, b[i], 0.5));
const PALETTE = [vivid, light, deep, pale, vivid, middle(light, pale), middle(vivid, deep)];
const PALETTE_LAB = new Float32Array(PALETTE.flatMap(oklab));

function createSweepMotion(width, height, source) {
  const scale = Math.min(2.2, Math.max(0.6, Math.sqrt(width * height / (393 * 852))));
  const w = width / scale;
  const h = height / scale;
  const x = (source.left + source.width / 2) / scale;
  const y = (source.top + source.height / 2) / scale;
  const startRadius = Math.min(source.width, source.height) / (2 * scale);
  const reach = Math.hypot(Math.max(x, w - x), Math.max(y, h - y));
  const span = Math.max(120, Math.min(width, height, y * scale / 1.15)) / scale;
  const perimeter = 2 * (w + h);
  const lumps = new Float32Array(LUMP_COUNT * 3);
  const dots = new Float32Array(DOT_COUNT * 3);
  const particles = Array.from({ length: DOT_COUNT }, (_, index) => {
    const scatter = step => ((index + 1) * step) % 1;
    const heading = scatter(0.7548776662) * TAU;
    return {
      cos: Math.cos(heading),
      sin: Math.sin(heading),
      pace: 0.35 + 0.72 * Math.sqrt(scatter(0.8191725134)),
      drift: 15 + 50 * scatter(0.6710436067),
      sway: 3 + 11 * scatter(0.4142135624),
      swayRate: 2.5 + 3.5 * scatter(0.7320508076),
      twinkleRate: 8 + 12 * scatter(0.2360679775),
      phase: scatter(0.6180339887) * TAU,
      life: WAVE_SECONDS * (0.4 + 0.6 * scatter(0.6457513111)),
      size: 1.8 * (0.55 + 0.45 * scatter(0.5497004779) ** 2) / Math.sqrt(scale),
      brightness: 0.3 + 0.7 * scatter(0.6055512755),
    };
  });
  const hash = (i, a, b) => {
    const v = Math.sin(i * a + b) * 43758.5453;
    return v - Math.floor(v);
  };
  const rimSeeds = Array.from({ length: LUMP_COUNT }, (_, i) => [
    hash(i, 12.9898, 1.3), hash(i, 78.233, 4.1), hash(i, 39.425, 2.7),
  ]);
  const frame = { time: 0, radius: startRadius, gather: 0, energy: 0, swell: 0,
    glow: 0, rim: 0, clearRadius: 0, count: 0, finished: false };

  function sample(elapsed) {
    const t = Math.max(0, (elapsed - LAUNCH_MS) / 1000);
    const progress = clamp(t / 3.43);
    const moved = bezier(progress, 0.22, 1, 0.36, 1);
    const snap = clamp((elapsed - GATHER_MS) / SNAP_MS);
    const returning = (1 - clamp((elapsed - LAUNCH_MS) / 240)) ** 2;
    const pull = clamp(elapsed / GATHER_MS);
    const settled = 1 - smooth(0.2, 0.55, progress);
    frame.gather = elapsed < LAUNCH_MS
      ? HOLD * smooth(0, 1, pull) * pull + (STRIKE - HOLD) * (1 - (1 - snap) ** 3)
      : STRIKE * returning;
    frame.time = t;
    frame.radius = mix(startRadius, reach + 13.2 + 60 + 100, moved);
    frame.energy = smooth(0, 0.05, progress) * settled;
    frame.swell = 13.2 * smooth(0, 0.3, moved);
    frame.glow = smooth(0, 0.07, progress) * settled;
    frame.rim = 0.6 * smooth(0, 0.1, progress) * (1 - smooth(0.9, 1, t / WAVE_SECONDS));
    frame.clearRadius = mix(startRadius - RIM_SOFTNESS, reach + 219,
      bezier((t + 0.35) / 2.51, 0.42, 0, 0.58, 1));

    // The farthest corner bounds the light still on screen after the crest passes.
    const farthest = reach + frame.swell;
    const band = frame.glow * 0.6 * (1 - clamp((frame.radius - farthest) / (180 * 1.3))) ** 2.3;
    const rim = frame.rim * smooth(-RIM_SOFTNESS, RIM_SOFTNESS, farthest - frame.clearRadius);
    const light = Math.min(1, band + rim * 1.9); // Include the fine edge highlight.
    const tailFade = frame.radius > farthest ? smooth(MIN_LIGHT_ALPHA, 0.08, light) : 1;
    frame.count = 0;
    frame.finished = t > 0 && frame.gather === 0 && frame.energy === 0 && light <= MIN_LIGHT_ALPHA;
    if (frame.finished) return frame;

    for (let i = 0; i < LUMP_COUNT; i++) {
      const [a, b, c] = rimSeeds[i];
      lumps[i * 3] = perimeter * (i + 0.35 * a) / LUMP_COUNT + t * (-22 + 44 * b) * 2.2;
      lumps[i * 3 + 1] = perimeter / LUMP_COUNT * (0.2 + 0.25 * c);
      lumps[i * 3 + 2] = (0.2 + 2.6 * b) * (1 + 0.43 * Math.sin(t * (1.1 + 1.2 * a) * 1.6 + i * 2.4));
    }
    if (t <= 0) return frame;
    for (const p of particles) {
      const twinkle = 0.5 + 0.5 * Math.sin(t * p.twinkleRate + p.phase);
      const alpha = (1 - smooth(p.life * 0.55, p.life, t)) * p.brightness * (0.7 + 0.3 * twinkle) * tailFade;
      if (alpha <= 0.002) continue;
      const distance = startRadius + ((frame.radius - startRadius) * p.pace + p.drift * t) * 0.64;
      const sway = p.sway * Math.sin(p.swayRate * t + p.phase) * Math.min(t / 0.25, 1);
      const at = frame.count++ * 3;
      dots[at] = x + p.cos * distance - p.sin * sway;
      dots[at + 1] = y + p.sin * distance + p.cos * sway;
      dots[at + 2] = Math.floor(p.size * 10) + Math.min(alpha, 0.999);
    }
    return frame;
  }

  return { x, y, w, h, span, scale, startRadius, reach, lumps, dots, sample };
}

module.exports = { BLUE, PALETTE, PALETTE_LAB, PALE_LAB: oklab(pale), DEEP_LAB: oklab(deep), createSweepMotion };
