// UiUi cc7b613f GlassMaterialProvider + IPR 76ece46c Glass and SDFEffect.
// MIT, see LICENSE-UiUi.txt and components/liquid-glass-switch/LICENSE-IPR.txt.
// Distances and widths use logical points, with +y downward. Colors are premultiplied.
const SDF = `
float sat(float x) { return clamp(x, 0., 1.); }
vec2 unitVector(vec2 v) { return v * inversesqrt(max(1e-10, dot(v, v))); }
vec2 spine(vec2 p, vec2 size) {
  float halfLine = max(0., (size.x - size.y) * .5);
  return p - vec2(clamp(p.x, -halfLine, halfLine), 0.);
}
float capsule(vec2 p, vec2 size) { return length(spine(p, size)) - .5 * size.y; }
float bevel(float depth, float h) {
  float t = sat(depth / max(h, 1e-4));
  return 1. - sqrt(max(0., t * (2. - t)));
}
// Gaussian tail approximation for the ring and inset shadows.
float tail(float x) {
  float a = abs(x);
  float t = 1. / (1. + .2316419 * a);
  float y = .39894228 * exp(-.5*x*x) * t * (.31938153 + t * (-.356563782 +
    t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x < 0. ? 1. - y : y;
}`;

const RIM = `
  float depth = -d + (2./3.) * lift;
  float t = 1. - sat(depth/lift);
  float spread = cos(radians(mix(75.,120.,lift)));
  float lobe = sat((abs(normal.x)-spread)/(1.-spread));
  float rim = t*t*(3.-2.*t) * sat(.5+depth/aa) * sat(.5+(lift-depth)/aa)
    * pow(lobe, 1.4 + .1*lift);
  color = mix(color, vec4(0.,0.,0.,1.), 1. - exp(-.6*rim));
  float inset = 1. - tail(capsule(q - vec2(0.,7.*lift),size)/(3.*lift));
  color = mix(color, vec4(0.,0.,0.,1.), coverage * .06 * lift * inset);
  float key = sat((abs(normal.y)-.17364818)/.82635182);
  float white = key * coverage * sat(.5+(1.+d)/aa) * (1. - .75*sat(-d));
  color = mix(color, vec4(1.), white * lift);`;

// Each host supplies its local background and foreground. The slider deliberately
// disables the displacement underneath the glass (setWarpsContentBelow(false)).
function controlFragment(source, large) {
  return `#version 300 es
precision highp float;
uniform vec4 uCanvas; // logical units per framebuffer pixel, logical inset
uniform vec4 uLayout; // width, height, pixel height, rpx
uniform vec4 uLens;
uniform vec4 uFlex;
out vec4 color;
${SDF}

vec4 over(vec4 front, vec4 back) { return front + (1. - front.a) * back; }
${source}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uLayout.z - gl_FragCoord.y) * uCanvas.xy - uCanvas.zw;
  vec2 q = (p - uLens.xy) / uFlex.xy;
  vec2 size = uLens.zw;
  float d = capsule(q, size);
  float aa = max(fwidth(d), 1e-4);
  float coverage = sat(.5 - d / aa);
  float lift = uFlex.w;
  vec4 base = backdrop(p);
  if (size.x <= 0. || d > 24.) { color = base; return; }
  ${large ? '' : `float restShadow = .14 * (1. - lift) * tail(capsule(q - vec2(0.,1.),size)/5.);
  base = mix(base, vec4(0.,0.,0.,1.), restShadow * (1.-coverage));`}
  if (lift < 1. / 512.) {
    color = mix(base, resting(p), coverage);
    return;
  }
  float ringD = capsule(q - vec2(0.,8.*lift), size);
  float radius = 1. + 2. * lift;
  float ring = ${large ? '.10' : '.15'} * lift * mix(coverage, 1., lift) *
    sat(tail(ringD/radius) - tail((ringD + 4.*lift)/radius));
  float shadowD = capsule(q - vec2(0., 8. - lift), size);
  float shadow = ${large ? '.001' : '.0018'} * lift * tail(shadowD / (8.*lift));
  base = mix(base, vec4(vec3(.45),1.), shadow);
  if (d > aa + 1.) {
    color = mix(base, vec4(0.,0.,0.,1.), ring);
    return;
  }
  vec2 normal = unitVector(spine(q, size));
  float m = min(size.x, size.y);
  float shift = max(-${large ? '.15' : '.30'}*m, -60.) * lift *
    bevel(-d, min(${large ? '.10' : '.18'}*m, 20.) * lift);
  vec4 face = material(p, q, normal, shift, -d, m, lift);
  color = mix(base, face, coverage);
  color = mix(color, vec4(0.,0.,0.,1.), ring);
${RIM}
}`;
}

function setLensUniforms(gl, u, width, height, scene) {
  const { lens } = scene.frame;
  gl.uniform4f(u.uCanvas, scene.canvasWidth / width, scene.canvasHeight / height, scene.padX, scene.padY);
  gl.uniform4f(u.uLayout, scene.layoutWidth, scene.layoutHeight, height, scene.rpx);
  gl.uniform4f(u.uLens, lens.x, scene.layoutHeight / 2, scene.selected === false ? 0 : lens.w, lens.h);
  gl.uniform4f(u.uFlex, lens.scaleX, lens.scaleY, lens.expansion, lens.lift);
}

module.exports = { SDF, RIM, controlFragment, setLensUniforms };
