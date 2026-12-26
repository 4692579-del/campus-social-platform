// UiUi LiquidLensView (Large / Control), IPR WebGL Glass + SDFEffect.
// MIT sources in utils/motion/LICENSE-UiUi.txt and utils/regular-glass/NOTICE.txt.
const { controlFragment } = require('../utils/motion/lens-optics');

// MaterialView.cpp: sample backgroundWarp through the inner refraction field.
// dock-clip.js uses the same formula (and units) for the live backdrop.
const WARP_HEIGHT = 36;
const WARP_AMOUNT = 9;

const DOCK_FRAG = controlFragment(`
uniform sampler2D uBg;
uniform sampler2D uActive;
uniform sampler2D uOutline;
uniform float uSlots;
uniform vec4 uGlow;
uniform float uDiameter;
vec2 uv(vec2 p) {
  vec2 t = (p + uCanvas.zw) / (uCanvas.xy * vec2(textureSize(uBg, 0)));
  return vec2(t.x, 1.-t.y);
}
vec4 track(vec2 p) {
  vec4 rim = textureLod(uOutline, uv(p), 0.);
  if (uGlow.x + uGlow.y <= 0.) return rim;
  // Project the two backdrop-aware Flex highlights onto the live native
  // face. Keep them inside the sampled track, never across the clear cut.
  float cov = sat(.5 - capsule(p - .5*uLayout.xy,uLayout.xy)/uCanvas.y);
  vec2 delta = (p - uGlow.zw) / uDiameter;
  float spot = .39347 * exp(-1.56*dot(delta,delta));
  float alpha = cov*(.16*uGlow.x + uGlow.y*spot);
  return over(rim,vec4(alpha));
}
vec4 backdrop(vec2 p) { return over(textureLod(uBg, uv(p), 0.), track(p)); }
vec4 selectedIcon(vec2 p) {
  float inset = 10.*uLayout.w;
  float slot = (uLayout.x - 2.*inset)/uSlots;
  float i = floor((p.x-inset)/slot);
  vec2 center = vec2(inset + (i+.5)*slot, .5*uLayout.y);
  // ItemView::setLift scales each template around its own centre.
  float zoom = 1. + .16*sat(uFlex.z);
  return textureLod(uActive, uv(center + (p-center)/zoom), 0.);
}
vec4 selection(vec2 p, float lift) {
  // Neutral-axis projection of the resting matrix 1.13Y - .20 at Y=.90.
  return over(vec4(0.,0.,0.,.09222*(1.-lift)), track(p));
}
vec4 resting(vec2 p) { return over(selectedIcon(p), selection(p, 0.)); }

vec2 ovalNormal(vec2 q, vec2 n) {
  return unitVector(n + unitVector(q * vec2(1.,uLens.z/uLens.w)));
}
vec4 portal(vec2 q) {
  vec2 size = uLens.zw;
  float m = min(size.x, size.y);
  float depth = -capsule(q, size);
  vec2 n = unitVector(spine(q, size));
  vec2 p = uLens.xy + q*uFlex.xy;
  if (depth < 0.) return backdrop(p);
  float lift = uFlex.w;
  // Background and material maps are evaluated in the coordinate system
  // produced by the previous pass, including at the five dispersion taps.
  vec2 bg = q - n * min(.15*m,60.) * lift * bevel(depth,min(.1*m,20.)*lift);
  vec2 axis = ovalNormal(bg,unitVector(spine(bg,size)));
  vec2 warp = axis * (${WARP_AMOUNT}. * uFlex.z * bevel(-capsule(bg,size),${WARP_HEIGHT}.));
  vec2 src = uLens.xy + (bg+warp*lift)*uFlex.xy;
  vec4 surface = selection(src, lift);

  vec2 local = q - n * (.2*m*lift*bevel(depth,.16*m));
  vec2 bend = ovalNormal(local,unitVector(spine(local,size))) *
    (17.5*lift*bevel(-capsule(local,size),11.2));
  return over(selectedIcon(uLens.xy + (local-bend)*uFlex.xy), surface);
}

vec4 material(vec2 p, vec2 q, vec2 normal, float shift, float depth, float m, float lift) {
  vec4 mid = portal(q);
  float edge = lift * sat(1. - depth/(14.*lift));
  if (edge <= 0.) return mid;
  float angle = radians(mix(90.,-15.,lift));
  vec2 axis = vec2(-normal.y,normal.x)*cos(angle) + normal*sin(angle);
  vec2 offset = axis*(m/19.)*lift*bevel(depth-m/1.8*lift,6.6*(1.-lift));
  vec4 b = portal(q-offset), bg = portal(q-.5*offset);
  vec4 rg = portal(q+.5*offset), r = portal(q+offset);
  // IPR's spectral weights over an unknown live page. Accumulate coverage
  // per channel so transparent taps cannot introduce black or white seams.
  vec3 rgb = vec3(.65*r.r+.35*rg.r, .25*bg.g+.50*mid.g+.25*rg.g, .65*b.b+.35*bg.b);
  vec3 a = vec3(.65*r.a+.35*rg.a, .25*bg.a+.50*mid.a+.25*rg.a, .65*b.a+.35*bg.a);
  float alpha = max(a.r,max(a.g,a.b));
  return mix(mid, vec4(rgb + (alpha-a)*.9,alpha), edge);
}`, true);

module.exports = { DOCK_FRAG, WARP_HEIGHT, WARP_AMOUNT };
