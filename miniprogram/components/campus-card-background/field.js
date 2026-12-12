const ROUND_MASK = `
uniform float uRadius;
float cardMask(vec2 px) {
  float r = uRadius;
  vec2 q = abs(px - uSize * .5) - (uSize * .5 - r);
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  return 1.0 - smoothstep(-.7, .7, d);
}`;

const PERLIN = `
vec4 permute(vec4 x) { return mod((x * 34.0 + 1.0) * x, 289.0); }

// Four hashed lattice gradients for each z slice of improved 3D Perlin noise.
vec4 gradient(vec4 hash, vec4 x, vec4 y, float z) {
  vec4 h = mod(hash, 16.0);
  vec4 first = mix(y, x, 1.0 - step(8.0, h));
  vec4 alternate = mix(vec4(z), x, 1.0 - step(.5, min(abs(h - 12.0), abs(h - 14.0))));
  vec4 second = mix(y, alternate, step(4.0, h));
  return first * (1.0 - 2.0 * mod(h, 2.0)) + second * (1.0 - 2.0 * mod(floor(h * .5), 2.0));
}

float perlin(vec3 p) {
  vec3 cell = mod(floor(p), 289.0), f = fract(p);
  vec3 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec4 x = vec4(0.0, 1.0, 0.0, 1.0), y = vec4(0.0, 0.0, 1.0, 1.0);
  vec4 xy = permute(permute(cell.x + x) + cell.y + y);
  vec4 near = gradient(permute(xy + cell.z), f.x - x, f.y - y, f.z);
  vec4 far = gradient(permute(xy + cell.z + 1.0), f.x - x, f.y - y, f.z - 1.0);
  vec4 mid = mix(near, far, w.z);
  return mix(mix(mid.x, mid.y, w.x), mix(mid.z, mid.w, w.x), w.y);
}`;

const MESH_VERTEX = `
attribute vec2 aPosition;
uniform float uTime;
varying vec2 vUV;
varying vec2 vFlow;
${PERLIN}

void main() {
  vUV = aPosition * .5 + .5;
  // Broad currents bend the cloud shapes, while the smaller eddies pull their edges apart.
  float t = uTime * .63;
  vec2 p = vUV * vec2(2.2, 1.65);
  vec2 current = vec2(perlin(vec3(p + vec2(3.4, 7.2), t + 2.6)),
                      perlin(vec3(p + vec2(19.1, 4.9), t * .74 + 8.3)));
  vec2 q = p * 2.1 + current * 1.15;
  vec2 eddy = vec2(perlin(vec3(q + vec2(11.2, 4.5), t * 1.07 + 1.7)),
                   perlin(vec3(q + vec2(8.5, 16.7), t * .91 + 6.2)));
  vFlow = current * vec2(.47, .67) + eddy * vec2(.14, .24);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const MESH = `
precision highp float;
varying vec2 vUV;
varying vec2 vFlow;
uniform vec2 uSize;
uniform vec3 uLow;
uniform vec3 uHigh;
uniform vec4 uLobes[4];
uniform vec2 uAngles[4];
${ROUND_MASK}

float lobe(vec2 p, vec4 shape, vec2 angle) {
  vec2 q = p - shape.xy;
  q = mat2(angle.x, angle.y, -angle.y, angle.x) * q / shape.zw;
  return exp(-1.8 * dot(q, q));
}

void main() {
  vec2 p = vUV + vFlow;
  float a = lobe(p, uLobes[0], uAngles[0]);
  float b = lobe(p, uLobes[1], uAngles[1]);
  float c = lobe(vUV - vFlow * .58, uLobes[2], uAngles[2]);
  float d = lobe(p, uLobes[3], uAngles[3]);
  float shade = 1.0 - exp(-2.6 * (a * .90 + b * .83 + d * .64));
  float light = 1.0 - exp(-2.1 * c);
  // Let the light cloud pass through the denser clouds, then blend over the original card color.
  float cover = shade * .84;
  float opening = light * .79;
  float alpha = cover * (1.0 - opening) + opening;
  vec3 color = uLow * cover * (1.0 - opening) + uHigh * opening;
  gl_FragColor = vec4(color, alpha) * cardMask(vUV * uSize);
}`;

const FIELD = `
attribute vec2 aPosition;
uniform vec2 uSize;
uniform float uTime;
uniform float uPixelScale;
varying float vAlpha;
${PERLIN}

void main() {
  vec2 p = aPosition;
  float depth = clamp(p.y, 0.0, 1.0);
  float swell = perlin(vec3(p * vec2(2.3, 1.45) + vec2(13.4, 5.1), uTime * .22));
  float current = perlin(vec3(p * vec2(3.7, 2.05) + vec2(5.7, 18.8), uTime * .31 + 7.1));
  // Warp a common surface before sampling three travelling waves at different scales.
  vec2 q = p + vec2(swell * .09, current * .16);
  float bend = swell * .72;
  vec2 flow = mat2(cos(bend), sin(bend), -sin(bend), cos(bend)) * (q - .5);
  float phase = dot(flow, vec2(14.1, -7.6)) - uTime * 1.72 + current * 1.5;
  float crossPhase = dot(q, vec2(10.4, 14.7)) - uTime * 1.21 + swell * 1.9;
  float ripplePhase = dot(q, vec2(22.8, 5.6)) - uTime * 2.34 + (swell + current) * 1.7;
  float swellWeight = .57 + .17 * swell;
  float crossWeight = .29 - .11 * swell;
  float rippleWeight = 1.0 - swellWeight - crossWeight;
  float wave = sin(phase) * swellWeight + sin(crossPhase) * crossWeight + sin(ripplePhase) * rippleWeight;
  float slope = cos(phase) * swellWeight + cos(crossPhase) * crossWeight + cos(ripplePhase) * rippleWeight;
  float crest = smoothstep(-.55, .85, wave);
  float presence = .43 + .57 * smoothstep(-.45, .50, .63 * swell + .48 * current + .18 * slope);
  float edge = smoothstep(-.02, .22, p.y) * (1.0 - smoothstep(.86, 1.10, p.y));
  vAlpha = (.13 + .52 * crest + .13 * max(0.0, slope)) * presence * edge;

  // Project the sampled wave surface, rather than moving dots independently.
  p.x = .5 + (p.x - .5) * mix(.94, 1.025, depth) + .009 * slope + .014 * current;
  p.y += wave * mix(.044, .093, depth) * (1.0 + .39 * current) + .021 * swell;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = (1.55 + .66 * depth + .52 * crest) * uPixelScale;
}`;

const DOT = `
precision highp float;
uniform vec2 uSize;
varying float vAlpha;
${ROUND_MASK}
void main() {
  float d = length(gl_PointCoord * 2.0 - 1.0);
  float alpha = vAlpha * (1.0 - smoothstep(.25, 1.0, d)) * cardMask(gl_FragCoord.xy);
  gl_FragColor = vec4(vec3(alpha), alpha);
}`;

const lobes = new Float32Array(16), angles = new Float32Array(8);
const { sin, cos } = Math;
let lastTime;

// Smooth, deterministic variation in the cloud paths, with independent axes and radii.
function drift(time, seed) {
  const i = Math.floor(time), f = time - i;
  const weight = f * f * f * (f * (f * 6 - 15) + 10);
  const hash = sample => {
    const h = Math.imul(sample ^ seed, 0x45d9f3b);
    return ((Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0) / 0xffffffff) * 2 - 1;
  };
  const a = hash(i), b = hash(i + 1);
  return a + (b - a) * weight;
}

function updateLobes(time) {
  if (time === lastTime) return;
  lastTime = time;
  const t = time * .93;
  lobes.set([
    .31 + .31 * sin(t * .69) + .19 * drift(t * .63 + .4, 17), .70 + .25 * drift(t * .66 + 1.1, 29), .34 + .09 * drift(t * .48 + .8, 71), .62 + .25 * drift(t * .59 + 2.3, 54),
    .78 + .28 * cos(t * .55 + 1.7) + .16 * drift(t * .71 + 3.4, 81), .32 + .31 * drift(t * .67 + .9, 19), .28 + .09 * drift(t * .60 + 1.6, 36), .55 + .20 * drift(t * .78 + .5, 97),
    .53 + .37 * sin(t * .83 + 1) + .23 * drift(t * .73 + 4.8, 51), .48 + .33 * drift(t * .70 + 3.6, 93), .29 + .10 * drift(t * .69 + .8, 48), .69 + .22 * drift(t * .55 + 2.2, 76),
    .56 + .33 * drift(t * .72 + 6.8, 39), .87 + .25 * drift(t * .59 + .5, 64), .26 + .09 * drift(t * .65 + 5.1, 25), .54 + .23 * drift(t * .65 + 1.4, 56),
  ]);
  for (let i = 0; i < 4; i++) {
    const angle = .7 * drift(t * (.35 + i * .07) + i * 1.7, 12 + i * 29);
    angles[i * 2] = cos(angle);
    angles[i * 2 + 1] = sin(angle);
  }
}

module.exports = { MESH_VERTEX, MESH, FIELD, DOT, updateLobes, lobes, angles };
