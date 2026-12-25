// UiUi small LiquidLens (Slider material), IPR Glass/SDF effects.
// See utils/motion/LICENSE-UiUi.txt and LICENSE-IPR.txt.
// Reconstruct the local well analytically. A WebGL canvas cannot sample sibling WXML.
const { CANVAS_WIDTH, CANVAS_HEIGHT } = require('./switch-settings');
const { SDF, RIM } = require('../../utils/motion/lens-optics');
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 uCanvas; // width, height, logical left and top in canvas points
uniform vec4 uLens;   // center and untransformed dimensions
uniform vec4 uFlex;   // scale, expansion, lift
uniform vec4 uTrack;  // tint and animated position
out vec4 color;

${SDF}
float trackAlpha(float column) {
  // Track@3x.png: all 1890 alpha samples follow this quantized linear profile.
  return floor(255. * sat((1700.5 - column) / 1512.) + .5) / 255.;
}
vec4 well(vec2 p, float aa, float blur) {
  float d = capsule(p - vec2(31.5, 14.), vec2(63., 28.));
  float mask = blur > .05 ? tail(d / blur) : sat(.5 - d / aa);
  float column = 3. * (p.x + 567. * (1. - uTrack.w)) - .5;
  float i = floor(column);
  float t = mix(trackAlpha(i), trackAlpha(i + 1.), fract(column));
  float grey = (1. - t) * (76. / 255.);
  return mask * vec4(uTrack.rgb * t + vec3(60.,60.,67.) * (grey / 255.), t + grey);
}

// Leave uncovered pixels premultiplied so the host composites the real settings
// or chat panel behind the well. This reproduces a locally uniform backdrop.
vec4 material(vec2 q, vec2 size, float aa, float lift) {
  float depth = -capsule(q, size);
  vec2 radial = unitVector(q * vec2(1., size.x / size.y));
  vec2 gradient = unitVector(mix(unitVector(spine(q, size)), radial, .5));
  float expansion = uFlex.z;
  float warp = (50. - 41. * expansion) * bevel(depth, 36.);
  vec2 p = uLens.xy + q * uFlex.xy;
  vec4 source = well(p, aa, 0.);
  vec4 warped = well(p + gradient * warp * uFlex.xy, aa, max(0., 6. * (1. - expansion)));
  vec4 base = mix(source, warped, lift);
  float solid = 1. - lift < 1. / 512. ? 0. : 1. - lift;
  return mix(base, vec4(1.), solid);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uCanvas.y - gl_FragCoord.y) * vec2(${CANVAS_WIDTH}.,${CANVAS_HEIGHT}.) / uCanvas.xy - uCanvas.zw;
  vec2 q = (p - uLens.xy) / uFlex.xy;
  vec2 size = uLens.zw;
  float d = capsule(q, size);
  float aa = max(fwidth(d), 1e-4);
  float trackAA = max(fwidth(capsule(p - vec2(31.5,14.), vec2(63.,28.))), 1e-4);
  float coverage = sat(.5 - d / aa);
  float lift = uFlex.w;
  vec4 base = well(p, trackAA, 0.);
  if (lift < 1. / 512.) {
    color = mix(base, vec4(1.), coverage);
    return;
  }
  float ringD = capsule(q - vec2(0.,8.*lift), size);
  float radius = 1. + 2. * lift;
  float ring = .15 * lift * mix(coverage, 1., lift) *
    sat(tail(ringD/radius) - tail((ringD + 4.*lift)/radius));
  float shadowD = capsule(q - vec2(0., 8. - lift), size);
  float shadow = .0018 * lift * tail(shadowD / (8.*lift));
  base = mix(base, vec4(vec3(.45),1.), shadow);
  if (d > aa + 1.) {
    color = mix(base, vec4(0.,0.,0.,1.), ring);
    return;
  }
  vec2 normal = unitVector(spine(q, size));
  float m = min(size.x, size.y);
  float shift = max(-.3*m, -60.) * lift * bevel(-d, min(.18*m, 20.) * lift);
  vec4 face = material(q + normal * shift, size, trackAA, lift);
  face = mix(face, vec4(1.), .1*lift*lift);
  color = mix(base, face, coverage);
  color = mix(color, vec4(0.,0.,0.,1.), ring);

${RIM}
}`;

module.exports = { FRAGMENT };
