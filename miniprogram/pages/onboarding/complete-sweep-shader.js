// Adapted from glass-wave-renderer.ts and glass-gather.ts. See LICENSE-complete-sweep.txt.
const QUAD_VERTEX = `
attribute vec2 aPosition;
varying vec2 vUV;
void main() {
  vUV = aPosition * vec2(0.5, -0.5) + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const SWEEP_FRAGMENT = `
precision highp float;
varying vec2 vUV;
uniform sampler2D uPage;
uniform vec2 uTexel;
uniform vec2 uSize;
uniform vec2 uOrigin;
uniform float uStartRadius;
uniform float uSpan;
uniform float uScale;
uniform float uPull;
uniform vec4 uFront;
uniform vec3 uLight;
uniform vec3 uPalette[7];
uniform vec3 uPale;
uniform vec3 uDeep;
uniform vec3 uLumps[7];
const float PI = 3.14159265;
const float TAU = 6.28318530;

vec3 labToSRGB(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  vec3 rgb = clamp(vec3(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  ), 0.0, 1.0);
  return mix(12.92 * rgb, 1.055 * pow(rgb, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), rgb));
}

vec3 palette(float angle) {
  float index = fract(angle) * 7.0;
  float t = fract(index);
  t = t * t * (3.0 - 2.0 * t);
  vec3 color = mix(uPalette[6], uPalette[0], t);
  for (int i = 0; i < 6; i++) {
    if (floor(index) == float(i)) color = mix(uPalette[i], uPalette[i + 1], t);
  }
  return color;
}

float gaussian(float x) { return exp(-x * x); }

vec3 scene(vec2 point, float crest) {
  vec2 uv = point / uSize;
  vec3 color = texture2D(uPage, uv).rgb;
  if (crest > 0.002) {
    // One texture pixel in each direction, only across the bright crest.
    vec2 dx = vec2(uTexel.x, 0.0);
    vec2 dy = vec2(0.0, uTexel.y);
    vec3 neighbors = texture2D(uPage, uv - dx).rgb + texture2D(uPage, uv + dx).rgb
      + texture2D(uPage, uv - dy).rgb + texture2D(uPage, uv + dy).rgb;
    color = mix(color, neighbors * 0.25, crest * 0.20);
  }
  return color;
}

void main() {
  vec2 p = vUV * uSize;
  vec2 delta = p - uOrigin;
  float dist = length(delta);
  vec2 dir = delta / max(dist, 0.001);
  float angle = atan(delta.y, delta.x + 0.0001);
  float time = uFront.x;
  float radius = uFront.y;
  float swell = uFront.z * (0.62 * sin(2.0 * angle + time * 1.1) + 0.38 * sin(3.0 * angle - time * 1.5 + 1.7));
  float d = dist - radius + swell;
  float energy = uFront.w;
  float lightSpread = smoothstep(uStartRadius * 0.9, uStartRadius * 1.8, dist);

  // The title is part of the scene. Soften the lens direction only at the point of origin.
  float reach = uSpan * 1.15;
  float within = 1.0 - smoothstep(0.6 * reach, reach, dist);
  float near = exp(-dist / (0.45 * uSpan));
  vec2 lean = delta * uPull * 0.16 * near * within;
  float center = smoothstep(0.0, 24.0, dist);
  vec2 lens = dir * energy * 20.4 * gaussian(d / (90.0 * (d > 0.0 ? 0.85 : 1.5))) * center;
  vec2 displacement = lean - lens;
  float crest = energy * (1.0 - smoothstep(0.0, 14.0, abs(d) * uScale)) * lightSpread;
  float displacementPixels = length(displacement / (uTexel * uSize));
  float own = smoothstep(0.05, 0.8, displacementPixels);

  // The tint rides the irregular wavefront, then the rim and its fine highlight linger.
  vec2 edge = min(p, uSize - p);
  float inset = min(edge.x, edge.y);
  float lobes = 0.5 + 0.5 * sin(2.0 * angle + time * 1.4) * cos(angle - time * 0.7 + 1.2);
  float k = clamp(1.0 - d / 78.0, 0.0, 1.0);
  float band = d >= 0.0 ? k * k * k * (k * (k * 6.0 - 15.0) + 10.0)
    : pow(1.0 - clamp(-d / (180.0 * mix(0.6, 1.3, lobes)), 0.0, 1.0), 2.3);
  band *= uLight.x * 0.6 * mix(0.6, 1.0, exp(-inset / 140.0)) * lightSpread;

  float rim = 0.0;
  float hair = 0.0;
  float shimmer = 0.0;
  if (uLight.y > 0.0 && inset < 90.0) {
    float outline = 2.0 * (uSize.x + uSize.y);
    float along = p.x - uSize.x * 0.5;
    if (edge.x < edge.y) {
      along = p.x > uSize.x * 0.5 ? uSize.x * 0.5 + p.y : outline - uSize.x * 0.5 - p.y;
    } else if (p.y > uSize.y * 0.5) {
      along = uSize.x * 1.5 + uSize.y - p.x;
    }
    float thickness = 0.08;
    for (int i = 0; i < 7; i++) {
      vec3 lump = uLumps[i];
      float ds = along - lump.x;
      ds -= outline * floor(ds / outline + 0.5);
      thickness += lump.z * gaussian(ds / lump.y);
    }
    thickness = max(0.04, thickness / 1.0498);
    float reached = (1.0 - smoothstep(-54.6, 39.0, d)) * uLight.y;
    shimmer = 0.5 + 0.5 * sin(time * 3.4 - along / outline * 4.0 * PI);
    float edgeFade = smoothstep(-205.8, 205.8, d + radius - uLight.z);
    rim = gaussian(inset / (14.0 * thickness)) * reached
      * edgeFade * mix(1.0, 0.7 + 0.3 * shimmer, 0.6);
    float hairWidth = 0.75 / sqrt(uScale);
    hair = (1.0 - smoothstep(hairWidth, hairWidth + 0.75, inset)) * reached * 0.9
      * edgeFade
      * mix(0.5, 1.0, smoothstep(0.1, 1.5, thickness)) * mix(1.0, 0.55 + 0.45 * shimmer, 0.6);
  }
  float colorAlpha = 1.0 - (1.0 - band) * (1.0 - rim);
  float lightAlpha = 1.0 - (1.0 - colorAlpha) * (1.0 - hair);
  if (own < 0.0005 && lightAlpha < 0.0005) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 content = vec3(0.0);
  if (own > 0.0) content = scene(p + displacement, crest) * own;
  vec3 light = vec3(0.0);
  if (lightAlpha > 0.0) {
    vec3 lab = palette(0.62 + angle / TAU + time * 0.13 + d * 0.0015);
    lab = mix(lab, uPale, 0.5 * gaussian((d - 30.0) / 50.0));
    lab = mix(lab, uDeep, 0.5 * gaussian((d + 84.0) / 72.0));
    lab.yz *= 1.22;
    lab = mix(lab, vec3(0.99, 0.0, 0.0), 0.7 * gaussian((d + 8.0) / 26.0));
    vec3 rimLab = palette(atan((p.y - uSize.y * 0.5) / uSize.y, (p.x - uSize.x * 0.5) / uSize.x)
      / TAU + time * 0.27 + inset * 0.0012);
    rimLab.yz *= 1.1;
    lab = mix(lab, rimLab, rim / (rim + band + 0.0001));
    vec3 hairColor = mix(labToSRGB(rimLab), vec3(1.0), 0.95 * (0.5 + 0.5 * shimmer));
    light = labToSRGB(lab) * colorAlpha * (1.0 - hair) + hairColor * hair;
  }
  gl_FragColor = vec4(content * (1.0 - lightAlpha) + light, 1.0 - (1.0 - own) * (1.0 - lightAlpha));
}`;

const DOT_VERTEX = `
attribute vec3 aPosition;
uniform vec2 uSize;
uniform mediump float uPixelScale;
varying mediump float vAlpha;
varying mediump float vSize;
void main() {
  vec2 clip = aPosition.xy / uSize * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  gl_PointSize = ceil(4.0 * uPixelScale);
  vAlpha = fract(aPosition.z);
  vSize = floor(aPosition.z) / 10.0 * uPixelScale;
}`;

const DOT_FRAGMENT = `
precision mediump float;
uniform mediump float uPixelScale;
varying mediump float vAlpha;
varying mediump float vSize;
void main() {
  float radius = length(gl_PointCoord - 0.5) * ceil(4.0 * uPixelScale);
  float alpha = vAlpha * clamp(vSize * 0.5 - radius + 0.5, 0.0, 1.0);
  gl_FragColor = vec4(alpha);
}`;

module.exports = { QUAD_VERTEX, SWEEP_FRAGMENT, DOT_VERTEX, DOT_FRAGMENT };
