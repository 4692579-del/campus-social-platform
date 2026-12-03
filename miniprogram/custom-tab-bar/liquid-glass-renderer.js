const { VERT, GLASS_FRAG } = require('./liquid-glass-shader');
const { buildDockTexture, SIDE_STOPS, EDGE_STOPS, INSET_SHADOW_COLOR, INSET_SHADOWS } = require('./dock-texture');
const { lensOptics, IDLE_ICON_BEVEL_PCT } = require('./dock-optics');
const { defaults } = require('./glass-settings');

const CONTEXT_OPTIONS = {
  alpha: true,
  premultipliedAlpha: true,
  preserveDrawingBuffer: true,
  antialias: false,
  depth: false,
  stencil: false,
};

const REFERENCE_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uBg;
uniform sampler2D uOutline;
uniform vec2 uRes;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 icon = textureLod(uBg, uv, 0.0);
  outColor = icon + textureLod(uOutline, uv, 0.0) * (1.0 - icon.a);
}`;

function makeProgram(gl, fragment, report) {
  const shaders = [];
  let program;
  try {
    for (const [name, type, source] of [['vertex', gl.VERTEX_SHADER, VERT], ['fragment', gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error(name + ' createShader 返回空值');
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      const ok = Boolean(gl.getShaderParameter(shader, gl.COMPILE_STATUS));
      report[name] = { ok, log: gl.getShaderInfoLog(shader) || '' };
      if (!ok) throw new Error(name + ' Shader 编译失败 ' + report[name].log);
    }
    program = gl.createProgram();
    if (!program) throw new Error('createProgram 返回空值');
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
    const ok = Boolean(gl.getProgramParameter(program, gl.LINK_STATUS));
    report.link = { ok, log: gl.getProgramInfoLog(program) || '' };
    if (!ok) throw new Error('Shader 链接失败 ' + report.link.log);
    const uniforms = {};
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const { name } = gl.getActiveUniform(program, i);
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, uniforms };
  } catch (error) {
    if (program) gl.deleteProgram(program);
    throw error;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}

const glslArgs = values => values.map(value => value.toFixed(3)).join(', ');
const gradientStops = stops => stops.map(stop => `vec2(${glslArgs(stop)})`).join(', ');
const insetShadows = INSET_SHADOWS.map(([x, y, blur, spread, opacity]) =>
  `shadowTransmission *= 1.0 - ${opacity.toFixed(3)} * insetShadow(rel, halfSize, rad, pixelsPerLocalCss, normalScale,
      vec2(${glslArgs([x, -y])}) * uShadow.y, ${blur.toFixed(3)} * uShadow.z, ${spread.toFixed(3)} * uShadow.w);`).join('\n    ');

// Both the icon and the outline use the same optical taps in source coordinates.
const DOCK_FRAG = GLASS_FRAG
  .replace('uniform float uPremult;', `uniform sampler2D uActive;
uniform sampler2D uOutline;
uniform float uLensPower;
uniform float uLiftOptics;
uniform vec2 uShapeScale;
uniform int uProbeOutput;
uniform vec2 uPixelsPerCss;
uniform vec4 uInsetRim;
uniform vec4 uRefraction;
uniform vec4 uEdgeMaterial;
uniform vec4 uShadow;
uniform vec3 uFillOpacity;
uniform vec3 uDockTint;
uniform vec4 uIconDome;
uniform vec4 uIconPrism;
uniform vec4 uDockRect;
uniform vec4 uEdgeFeather;
uniform vec3 uGlassFinish;
uniform float uRpx;
uniform float uGlassMix;
uniform float uRimBlur;`)
  .replace('vec3 sampleSoft', `vec4 readOutline(vec2 pixel) {
  return textureLod(uOutline, pixel / uRes, 0.0);
}

vec4 readDock(vec2 pixel) {
  vec4 icon = textureLod(uBg, pixel / uRes, 0.0);
  return icon + readOutline(pixel) * (1.0 - icon.a);
}

float lensDistance(vec2 pixel, vec2 halfSize, float radius) {
  vec2 p = (pixel - uRect.xy) / uShapeScale;
  return sdRoundRect(p, halfSize, radius) / length(rectNormal(p, halfSize, radius) / uShapeScale);
}

// Physical Snell's law refraction through a squircle-profiled convex glass dome.
float iconSnellShift(float depth, float bevel, float thickness, float domeHeight, float ior, float curve) {
  if (depth >= bevel || bevel <= 0.0 || ior <= 1.001) return 0.0;
  float u = min(1.0 - clamp(depth / bevel, 0.0, 1.0), 0.990);
  float uSafe = max(u, 1e-5);
  float up = pow(uSafe, curve);
  float oneMinusUp = max(1.0 - up, 1.0e-4);
  float h = pow(oneMinusUp, 1.0 / curve);
  float dh = (domeHeight / bevel) * pow(uSafe, curve - 1.0) / pow(oneMinusUp, 1.0 - 1.0 / curve);
  float invLen = inversesqrt(1.0 + dh * dh);
  float sinI = dh * invLen;
  float cosI = invLen;
  float sinT = min(sinI / ior, 0.999);
  float cosT = sqrt(max(1.0 - sinT * sinT, 1e-5));
  float tanDev = (sinI * cosT - cosI * sinT) / max(cosI * cosT + sinI * sinT, 1e-4);
  return (thickness + domeHeight * h) * tanDev;
}

const float ICON_SPECTRAL_OFF[5] = float[5](-1.0, -0.5, 0.0, 0.5, 1.0);
const vec3 ICON_SPECTRAL_WT[5] = vec3[5](
  vec3(0.55, 0.00, 0.00),
  vec3(0.45, 0.30, 0.00),
  vec3(0.00, 0.40, 0.00),
  vec3(0.00, 0.30, 0.45),
  vec3(0.00, 0.00, 0.55));
const vec3 ICON_GLASS_REF = vec3(0.92, 0.94, 0.97);

vec4 sampleIconSpectral(vec2 center, vec2 inward, float rgbOff, vec2 off) {
  vec3 chRgb = vec3(0.0);
  vec3 chA = vec3(0.0);
  for (int s = 0; s < 5; s++) {
    vec4 samp = textureLod(uActive, (center + inward * (rgbOff * ICON_SPECTRAL_OFF[s]) + off) / uRes, 0.0);
    chRgb += samp.rgb * ICON_SPECTRAL_WT[s];
    chA += vec3(samp.a) * ICON_SPECTRAL_WT[s];
  }
  vec3 needDark = max(vec3(0.0), chA * ICON_GLASS_REF - chRgb) / ICON_GLASS_REF;
  float darkAlpha = max(needDark.r, max(needDark.g, needDark.b));
  float meanAlpha = (chA.r + chA.g + chA.b) * (1.0 / 3.0);
  float aEff = clamp(max(darkAlpha, max(chA.g, meanAlpha * 0.55)), 0.0, 1.0);
  vec3 rgb = clamp(chRgb + (vec3(aEff) - chA) * ICON_GLASS_REF, vec3(0.0), vec3(aEff));
  return vec4(rgb, aEff);
}

vec4 sampleRefractedIcon(vec2 frag, vec2 inward, float depth) {
  float iconBevel = max(uIconDome.x, 1.0);
  float thickness = uIconDome.y;
  float domeHeight = uIconDome.z;
  float zoom = max(uIconDome.w, 1.0);
  float ior = uIconPrism.x;
  float curve = uIconPrism.y;
  float dIor = uIconPrism.z;
  float rimBlur = uIconPrism.w;

  float tIcon = clamp(depth / iconBevel, 0.0, 1.0);
  float bevelShift = iconSnellShift(depth, iconBevel, thickness, domeHeight, ior, curve);
  vec2 basePos = uRect.xy + (frag - uRect.xy) / zoom;
  vec2 spG = basePos + inward * bevelShift;

  if (tIcon >= 1.0) {
    return textureLod(uActive, spG / uRes, 0.0);
  }

  float shiftPlus = iconSnellShift(depth + 0.5, iconBevel, thickness, domeHeight, ior, curve);
  float shiftMinus = iconSnellShift(max(depth - 0.5, 0.0), iconBevel, thickness, domeHeight, ior, curve);
  float iconSlope = clamp((1.0 + (shiftPlus - shiftMinus)) / zoom, -5.0, 5.0);

  float rgbOff = 0.0;
  if (dIor >= 0.001) {
    float shiftR = iconSnellShift(depth, iconBevel, thickness, domeHeight, max(ior - dIor, 1.05), curve);
    float shiftB = iconSnellShift(depth, iconBevel, thickness, domeHeight, ior + dIor, curve);
    rgbOff = 0.5 * (shiftB - shiftR);
  }

  float softSpread = rimBlur * pow(max(1.0 - tIcon, 0.0), 1.5);
  bool useSpectral = rgbOff >= 0.04;
  bool useMulti = useSpectral || abs(iconSlope - 1.0) > 0.15 || softSpread > 0.05;
  if (!useMulti) {
    return textureLod(uActive, spG / uRes, 0.0);
  }

  vec4 acc = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 d = RGSS[i];
    vec2 off = d * (1.0 + softSpread) + inward * ((iconSlope - 1.0) * dot(d, inward));
    acc += useSpectral
      ? sampleIconSpectral(spG, inward, rgbOff, off)
      : textureLod(uActive, (spG + off) / uRes, 0.0);
  }
  return acc * 0.25;
}

vec3 sampleSoft`)
  .replace('vec3 sampleSoft', 'vec4 sampleSoft')
  .replace('return textureLod(uSoft, (pixel - uSoftRect.xy) / uSoftRect.zw, 0.0).rgb;', 'return readOutline(pixel);')
  .replace('vec3 chromaExpand', `vec4 sampleDispersion(vec2 red, vec2 green, vec2 blue) {
  vec4 r = sampleSoft(red), g = sampleSoft(green), b = sampleSoft(blue);
  // Balance green's spread width with red and blue so the white highlight center stays
  // pure neutral white (no neon-green tint) while keeping delicate cool/warm prism wings.
  float mixW = 0.62 * clamp(uDisp / 1.2, 0.0, 1.15);
  float rCh = mix(g.r, r.r, mixW);
  float gCh = mix(g.g, 0.5 * (r.g + b.g), mixW);
  float bCh = mix(g.b, b.b, mixW);
  float aCh = uProbeOutput == 4 ? g.a : max(g.a, max(rCh, max(gCh, bCh)));
  return vec4(clamp(vec3(rCh, gCh, bCh), vec3(0.0), vec3(aCh)), aCh);
}

const vec2 DOCK_SIDE_STOPS[5] = vec2[5](${gradientStops(SIDE_STOPS)});
const vec2 DOCK_EDGE_STOPS[3] = vec2[3](${gradientStops(EDGE_STOPS)});
const vec3 DOCK_SHADOW_COLOR = vec3(${glslArgs(INSET_SHADOW_COLOR)}) / 255.0;

float gradientSegment(float position, vec2 first, vec2 last) {
  return mix(first.y, last.y, clamp((position - first.x) / (last.x - first.x), 0.0, 1.0));
}

float sideOpacity(float distanceRpx) {
  for (int i = 1; i < 5; i++) {
    if (distanceRpx <= DOCK_SIDE_STOPS[i].x) {
      return gradientSegment(distanceRpx, DOCK_SIDE_STOPS[i - 1], DOCK_SIDE_STOPS[i]);
    }
  }
  return 0.0;
}

float insetShadow(vec2 rel, vec2 halfSize, float radius, vec2 pixelsPerLocalCss,
                  float normalScale, vec2 offset, float blur, float spread) {
  // Gaussian coverage of the shifted inset silhouette, using CSS-pixel units.
  float distance = sdRoundRect(rel - offset * pixelsPerLocalCss, halfSize, radius) / normalScale + spread;
  float z = 2.0 * distance / blur;
  if (z <= -3.0) return 0.0;
  if (z >= 3.0) return 1.0;
  float t = 1.0 / (1.0 + 0.2316419 * abs(z));
  float tail = 0.3989423 * exp(-0.5 * z * z) * t *
    (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z < 0.0 ? tail : 1.0 - tail;
}

vec3 chromaExpand`)
  .replace('outColor = uPremult > 0.5 ? vec4(0.0) : vec4(textureLod(uBg, frag / uRes, 0.0).rgb, 1.0);',
    `if (uProbeOutput == 4) {
      outColor = readOutline(frag);
    } else if (uProbeOutput == 0) {
      vec4 baseDock = readDock(frag);
      // Soft elevated 3D drop shadow outside the lifted/sliding glass capsule.
      if (uGlassMix > 0.001 && uGlassFinish.z > 0.001) {
        float pxScale = max(min(uPixelsPerCss.x, uPixelsPerCss.y), 1e-4);
        float sdCss = sd / pxScale;
        if (sdCss < 18.0) {
          vec2 shadowOrigin = vec2(uRect.x, uRect.y - 2.8 * uPixelsPerCss.y);
          vec2 relSh = (frag - shadowOrigin) / uShapeScale;
          vec2 nSh = rectNormal(relSh, halfSize, rad) / uShapeScale;
          float sdShCss = sdRoundRect(relSh, halfSize, rad) / (max(length(nSh), 1e-4) * pxScale);
          float ambientSh = exp(-max(sdShCss, 0.0) / 5.8) * clamp(1.0 - max(sdShCss, 0.0) / 16.0, 0.0, 1.0) * 0.105;
          float contactSh = exp(-max(sdCss, 0.0) / 1.9) * 0.055;
          float dropA = clamp((ambientSh + contactSh) * uGlassMix * uGlassFinish.z, 0.0, 0.24);
          vec4 shadowCol = vec4(DOCK_SHADOW_COLOR * dropA, dropA);
          baseDock = shadowCol + baseDock * (1.0 - dropA);
        }
      }
      outColor = baseDock;
    } else {
      outColor = vec4(0.0);
    }`)
  .replace('vec2 rel = frag - uRect.xy;', 'vec2 rel = (frag - uRect.xy) / uShapeScale;\n  vec2 halfSize = uRect.zw / uShapeScale;')
  .replaceAll('min(uRect.z, uRect.w)', 'min(halfSize.x, halfSize.y)')
  .replace('float sd = sdRoundRect(rel, uRect.zw, rad);',
    'float sd = lensDistance(frag, halfSize, rad);')
  .replace('rectNormal(rel, uRect.zw, radDir)', 'normalize(rectNormal(rel, halfSize, radDir) / uShapeScale)')
  .replace('rectNormal(rel, uRect.zw, rad)', 'normalize(rectNormal(rel, halfSize, rad) / uShapeScale)')
  .replace('float shift = sMap - depth;', `// Smooth continuous S-curve outward refraction for the dock outline (synchronized with dock-clip.js):
  // vanishes at both the capsule silhouette (t = 0) and inner bevel boundary (t = 1) so the dock border
  // bends continuously from the shoulders into a rounded Apple-style pocket with zero step discontinuity.
  float d = max(depth, 0.0);
  float edgeAniso = mix(1.0, uRefraction.y, inward.x * inward.x);
  float edgeScalePx = uRefraction.x * edgeAniso;
  float edgeRise = max(uRefraction.z, 0.2);
  float edgeFall = max(uRefraction.w, 1.0);
  float tSafe = max(t, 1e-5);
  float wrSafe = max(wr, 1e-5);
  float tPow = t > 0.0 ? pow(tSafe, edgeRise) : 0.0;
  float wPow = w > 0.0 ? pow(wrSafe, edgeFall) : 0.0;
  float outward = edgeScalePx * tPow * wPow * uLensPower;
  float dOutwardDt = edgeScalePx * uLensPower * (
    (t > 0.0 && w > 0.0 ? edgeRise * pow(tSafe, edgeRise - 1.0) * wPow : 0.0) -
    (t > 0.0 && w > 0.0 ? tPow * edgeFall * pow(wrSafe, edgeFall - 1.0) * wrSlope : 0.0)
  );
  float shift = -outward;
  sPrime = 1.0 - dOutwardDt / B;`)
  .replace(/  float disp = uDisp \* 0\.02;[\s\S]*?vec2 spB = [^;]+;/, `  // Delicate prism offset along the refracted dock outline.
  float rgbOffset = shift * uDisp * 0.055;
  vec2 spG = frag + inward * shift;
  vec2 spR = spG - inward * rgbOffset;
  vec2 spB = spG + inward * rgbOffset;`)
  .replace('bool split = uDisp >= 0.001;', 'bool split = uDisp >= 0.001 && abs(rgbOffset) > 1e-4;')
  .replace('vec3 col;', 'vec4 dockSample;')
  .replace('col = vec3(0.0);', 'dockSample = vec4(0.0);')
  .replace('col += split', 'dockSample += split')
  .replace('col *= 0.25;', 'dockSample *= 0.25;')
  .replace('col = split', 'dockSample = split')
  .replace(/vec3\(sampleSoft\(spR \+ off\)\.r,[\s\S]*?sampleSoft\(spB \+ off\)\.b\)/, 'sampleDispersion(spR + off, spG + off, spB + off)')
  .replace(/vec3\(sampleSoft\(spR\)\.r,[\s\S]*?sampleSoft\(spB\)\.b\)/, 'sampleDispersion(spR, spG, spB)')
  .replace('  vec3 tinted =', `  if (uProbeOutput != 4) {
    // Softly feather the hard CSS backdropClip seam inside the lifted glass so the frosted
    // dock melts smoothly into the clear background instead of showing a razor-cut notch.
    dockSample *= mix(1.0, uEdgeFeather.z, uLensPower);
    if (uLensPower > 0.001 && uEdgeFeather.x > 0.001) {
      float pxToCss = 1.0 / max(min(uPixelsPerCss.x, uPixelsPerCss.y), 1e-4);
      float origDockSd = sdRoundRect(frag - uDockRect.xy, uDockRect.zw, uDockRect.w) * pxToCss;
      float srcDockSd = sdRoundRect(spG - uDockRect.xy, uDockRect.zw, uDockRect.w) * pxToCss;
      if (srcDockSd > 0.0 && origDockSd < 0.8) {
        float uF = clamp(srcDockSd / uEdgeFeather.x, 0.0, 1.0);
        float insideOrig = smoothstep(0.6, -1.2, origDockSd);
        float mist = pow(1.0 - uF, 2.2) * uEdgeFeather.y * uLensPower * insideOrig;
        float shimmer = sin(uF * 3.14159265) * uEdgeFeather.w * uLensPower * insideOrig;
        vec3 mistRgb = vec3(mist - shimmer * 0.35, mist + shimmer * 0.05, mist + shimmer * 0.35);
        float mistA = clamp(max(mist, max(mistRgb.r, max(mistRgb.g, mistRgb.b))), 0.0, 1.0);
        vec4 mistLayer = vec4(clamp(mistRgb, vec3(0.0), vec3(mistA)), mistA);
        dockSample = dockSample + mistLayer * (1.0 - dockSample.a);
      }
    }
    vec4 iconSample = sampleRefractedIcon(frag, inward, d);
    dockSample = iconSample + dockSample * (1.0 - iconSample.a);
  }
  float gray = mix(mix(uFillOpacity.x, uFillOpacity.y, uLensPower), uFillOpacity.z, uGlassMix) * (1.0 - dockSample.a);
  float opacity = dockSample.a + gray;
  vec3 col = (dockSample.rgb + uDockTint * gray) / max(opacity, 1e-6);
  vec3 tinted =`)
  .replace('float edgeLift = exp(-max(depth, 0.0) / 1.0);',
    'float edgeLift = exp(-max(depth, 0.0) / 1.0) * mix(1.0, 0.14, uLensPower) * (1.0 - uGlassMix);')
  .replace(/  if \(uRim != 0\.0\) \{[\s\S]*?\n  \}\n/, '')
  .replace(/  if \(uPremult > 0\.5\) \{[\s\S]*?\n  \}\n\}/, `  vec4 interior = vec4(clamp(col, 0.0, 1.0) * opacity, opacity);
  if (uGlassMix > 0.0 && (uProbeOutput == 0 || uProbeOutput == 2)) {
    // Apply the dock's inset shadows and masked border to the current lens.
    vec2 normalCss = nRim * uPixelsPerCss;
    float normalScale = length(normalCss);
    float depthCss = max(depth, 0.0) / normalScale;
    vec2 pixelsPerLocalCss = uPixelsPerCss / uShapeScale;
    float shadowTransmission = 1.0;
    ${insetShadows}
    float shade = uShadow.x * (1.0 - shadowTransmission);
    vec4 material = vec4(DOCK_SHADOW_COLOR * shade, shade);
    float top = uInsetRim.y * insetShadow(rel, halfSize, rad, pixelsPerLocalCss, normalScale,
      vec2(0.0, -uInsetRim.x), uRimBlur, 0.0);
    float bottom = uInsetRim.w * insetShadow(rel, halfSize, rad, pixelsPerLocalCss, normalScale,
      vec2(0.0, uInsetRim.z), uRimBlur, 0.0);
    float vertical = normalCss.y / normalScale;
    float horizontal = normalCss.x / normalScale;
    float highlightStrength = mix(1.0, uEdgeMaterial.w, vertical * vertical);
    float rimGain = uRim / uGlassMix;
    float baseSheen = (1.0 - (1.0 - top) * (1.0 - bottom)) * rimGain * highlightStrength * 0.56;

    // Refined crystal-clear 360° Fresnel specular glint and diagonal studio key-light lobes
    // (kept tight and translucent so colorful backgrounds shine through instead of turning chalky).
    float diag = abs(horizontal * 0.70710678 - vertical * 0.70710678);
    float diagLobe = pow(max(diag, 1e-5), 2.4);
    float fresnelRim = exp(-depthCss / 1.35);
    float rimLip = exp(-depthCss / 0.68);
    float wallVol = exp(-depthCss / 4.2);
    float rimDir = 0.22 + 0.22 * (vertical * vertical) + 0.44 * diagLobe;
    float bevelSheen = clamp(
      fresnelRim * rimDir * 0.22 +
      rimLip * (0.20 + 0.22 * (vertical * vertical) + 0.34 * diagLobe) * 0.32 +
      wallVol * (0.032 + 0.028 * (horizontal * horizontal) + 0.032 * diagLobe),
      0.0, 0.58) * rimGain * uGlassFinish.x;

    // Subtle crisp inner bevel relief shadow (light and clean, never muddy).
    float innerRelief = exp(-0.5 * ((depthCss - 2.0) / 1.6) * ((depthCss - 2.0) / 1.6))
      * (0.026 + 0.020 * max(0.0, -vertical)) * uGlassFinish.x;
    vec4 reliefLayer = vec4(DOCK_SHADOW_COLOR * innerRelief, innerRelief);
    material = reliefLayer + material * (1.0 - innerRelief);

    // Whisper-light top-to-bottom convex dome sheen; protects both icons and colorful backgrounds.
    float yTop = clamp(0.5 + 0.5 * rel.y / max(halfSize.y, 1.0), 0.0, 1.0);
    float iconProtect = mix(1.0, 0.32, clamp(dockSample.a, 0.0, 1.0));
    float domeLift = (0.015 + 0.026 * pow(max(yTop, 1e-5), 1.6)) * uGlassFinish.y * iconProtect;

    float totalSheen = clamp(1.0 - (1.0 - baseSheen) * (1.0 - bevelSheen) * (1.0 - domeLift), 0.0, 0.72);
    vec3 crystalWhite = mix(vec3(1.0), vec3(0.97, 0.99, 1.0), wallVol * 0.45);
    material = vec4(crystalWhite * totalSheen, totalSheen) + material * (1.0 - totalSheen);

    float endDistance = (halfSize.x - abs(rel.x)) / pixelsPerLocalCss.x;
    float y = 0.5 - 0.5 * rel.y / halfSize.y;
    float side = sideOpacity(endDistance / uRpx);
    float straight = y <= DOCK_EDGE_STOPS[1].x
      ? gradientSegment(y, DOCK_EDGE_STOPS[0], DOCK_EDGE_STOPS[1])
      : gradientSegment(y, DOCK_EDGE_STOPS[1], DOCK_EDGE_STOPS[2]);
    float edgeWidth = uEdgeMaterial.x;
    float feather = min(0.5 / normalScale, edgeWidth * 0.5);
    float line = edgeWidth > 0.0 ? 1.0 - smoothstep(edgeWidth - feather, edgeWidth + feather, depthCss) : 0.0;
    float edgeAlpha = (1.0 - (1.0 - side * uEdgeMaterial.z) * (1.0 - straight * uEdgeMaterial.y)) * line;
    material = vec4(0.0, 0.0, 0.0, edgeAlpha) + material * (1.0 - edgeAlpha);
    material *= uGlassMix;
    interior = material + interior * (1.0 - material.a);
  }
  if (uProbeOutput == 1) {
    outColor = vec4(aa);
  } else if (uProbeOutput == 2) {
    outColor = interior;
  } else if (uProbeOutput == 3) {
    outColor = dockSample;
  } else if (uProbeOutput == 4) {
    outColor = mix(readOutline(frag), dockSample, aa);
  } else {
    outColor = mix(readDock(frag), interior, aa);
  }
}`);

function createLens(gl, atlas) {
  const report = { status: '正在初始化', stage: '编译与链接', programs: {}, draws: 0, textureUploads: 0 };
  let lens, reference, textures, vao, textureKey;
  try {
    lens = makeProgram(gl, DOCK_FRAG, report.programs.lens = {});
    reference = makeProgram(gl, REFERENCE_FRAG, report.programs.reference = {});
    report.stage = '分配资源';
    textures = ['idle', 'active', 'outline'].map(() => gl.createTexture());
    vao = gl.createVertexArray();
    if (textures.some(texture => !texture) || !vao) throw new Error('纹理或 VAO 创建失败');
    report.status = '待绘制';
  } catch (error) {
    report.status = '失败';
    report.reason = error.message || String(error);
  }

  function draw(width, height, refract, scene) {
    if (!textures || textures.some(texture => !texture) || !vao || !lens || !reference) return false;
    try {
      report.stage = '上传纹理';
      const key = [width, height, scene.canvasWidth, scene.canvasHeight, scene.layoutWidth, scene.layoutHeight, scene.rpx].join(':');
      if (textureKey !== key) {
        textures.forEach((texture, index) => {
          gl.activeTexture(gl.TEXTURE0 + index);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          const pixels = buildDockTexture(atlas, width, height, scene, ['idle', 'active', 'outline'][index]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          checkError(gl);
          report.textureUploads++;
        });
        textureKey = key;
        report.cachedIcons = scene.items.length * 2 + 1;
      }
      textures.forEach((texture, index) => {
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(gl.TEXTURE_2D, texture);
      });
      report.stage = '绘制';
      gl.bindVertexArray(vao);
      drawPass(width, height, scene, refract);
      checkError(gl);
      gl.bindVertexArray(null);
      report.draws++;
      report.mode = refract ? 'lens' : 'reference';
      report.status = refract ? '动态绘制通过' : '原纹理绘制通过';
      report.reason = '';
      report.coverage = refract ? 'capsule-sdf' : 'idle-reference';
      if (!refract) report.optics = null;
      return true;
    } catch (error) {
      gl.bindVertexArray(null);
      gl.clear(gl.COLOR_BUFFER_BIT);
      report.status = '失败';
      report.reason = error.message || String(error);
      return false;
    }
  }

  function drawPass(width, height, scene, refract, options = {}) {
    const pass = refract ? lens : reference;
    gl.useProgram(pass.program);
    const u = pass.uniforms;
    gl.uniform1i(u.uBg, options.source ?? 0);
    gl.uniform1i(u.uOutline, 2);
    gl.uniform2f(u.uRes, width, height);
    if (refract) {
      gl.uniform1i(u.uActive, options.active ?? 1);
      gl.uniform1i(u.uProbeOutput, options.output ?? 0);
      const optics = setLensUniforms(u, width, height, scene);
      if (!options.diagnostic) report.optics = optics;
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function setLensUniforms(u, width, height, scene) {
    const rect = scene.geometry;
    const settings = scene.glassSettings || defaults;
    const { sx, sy, shapeX, shapeY, shaderRectPx, power, liftOptics, edge, p, shape } = lensOptics(width, height, scene);
    const [cx, cy, halfW, halfH] = shaderRectPx;
    gl.uniform4f(u.uRect, cx, cy, halfW, halfH);
    gl.uniform1f(u.uLensPower, power);
    gl.uniform1f(u.uLiftOptics, liftOptics);
    gl.uniform2f(u.uShapeScale, shapeX, shapeY);
    gl.uniform1f(u.uRadius, p.radius);
    gl.uniform1f(u.uBevel, p.bevel);
    gl.uniform1f(u.uDist, p.dist);
    gl.uniform1f(u.uFold, p.fold);
    gl.uniform4f(u.uFoldShape, shape.depth, shape.min, shape.span, shape.length);
    gl.uniform1f(u.uInnerScale, shape.scale);
    const edgeDispersion = scene.edgeDispersion ?? settings.edgeDispersion ?? defaults.edgeDispersion;
    gl.uniform1f(u.uDisp, edgeDispersion);
    const reflection = scene.reflection ?? 0;
    const glassMix = scene.glassMix ?? 0;
    const reflectionBlur = scene.reflectionBlur ?? settings.reflectionBlur;
    gl.uniform1f(u.uRim, reflection);
    gl.uniform1f(u.uGlassMix, glassMix);
    gl.uniform1f(u.uRimBlur, reflectionBlur);
    gl.uniform2f(u.uPixelsPerCss, sx, sy);
    gl.uniform4f(u.uInsetRim, settings.topHighlightOffset, settings.topHighlight / 100,
      settings.bottomHighlightOffset, settings.bottomHighlight / 100);
    gl.uniform4f(u.uRefraction, edge.scale, edge.sideRatio, edge.rise, edge.fall);
    gl.uniform4f(u.uEdgeMaterial, settings.edgeWidth, settings.edgeStrength / 100, settings.sideEdgeStrength / 100, settings.straightHighlight / 100);
    gl.uniform4f(u.uShadow, settings.shadowStrength / 100, settings.shadowOffset, settings.shadowBlur, settings.shadowSpread);
    gl.uniform3f(u.uFillOpacity, settings.idleOpacity / 100, settings.transitionOpacity / 100, settings.glassOpacity / 100);
    gl.uniform3f(u.uDockTint, settings.tintRed / 255, settings.tintGreen / 255, settings.tintBlue / 255);
    const dockHeightPx = scene.layoutHeight * sy;
    const iconLens = Math.max(liftOptics, glassMix);
    const idleIconBevel = Math.min(IDLE_ICON_BEVEL_PCT, settings.iconBevel);
    const iconBevelPx = dockHeightPx * (idleIconBevel + (settings.iconBevel - idleIconBevel) * iconLens) / 100;
    const domeActivity = .45 + .55 * iconLens;
    const iconThicknessPx = dockHeightPx * (settings.iconThickness / 100) * domeActivity;
    const iconDomeHeightPx = dockHeightPx * (settings.iconDomeHeight / 100) * domeActivity;
    const iconZoom = 1 + (settings.iconZoom - 1) * iconLens;
    const iconDispersion = (scene.iconDispersion ?? settings.iconDispersion) * domeActivity;
    const iconRimBlurPx = settings.iconRimBlur * .4 * (sx + sy) * iconLens;
    gl.uniform4f(u.uIconDome, iconBevelPx, iconThicknessPx, iconDomeHeightPx, iconZoom);
    gl.uniform4f(u.uIconPrism, settings.iconIor, settings.iconCurve, iconDispersion, iconRimBlurPx);
    const dockCx = (scene.padX + scene.layoutWidth / 2) * sx;
    const dockCy = height - (scene.padY + scene.layoutHeight / 2) * sy;
    gl.uniform4f(u.uDockRect, dockCx, dockCy, scene.layoutWidth * sx / 2, scene.layoutHeight * sy / 2);
    const edgeFeather = settings.edgeFeather ?? defaults.edgeFeather;
    const mistAlpha = Math.min(.62, .48 * (settings.backdropOpacity ?? defaults.backdropOpacity) / 60);
    const edgeOutlineKeep = (settings.edgeOutlineKeep ?? defaults.edgeOutlineKeep) / 100;
    const shimmer = .045 * Math.min(1.5, Math.max(0, edgeDispersion / 1.2));
    gl.uniform4f(u.uEdgeFeather, edgeFeather, mistAlpha, edgeOutlineKeep, shimmer);
    gl.uniform3f(u.uGlassFinish,
      (settings.bevelGlow ?? defaults.bevelGlow) / 100,
      (settings.domeClarity ?? defaults.domeClarity) / 100,
      (settings.dropShadow ?? defaults.dropShadow) / 100);
    gl.uniform1f(u.uRpx, scene.rpx);
    gl.uniform1f(u.uTint, 0);
    const roundTrip = [cx / sx - scene.padX, (height - cy) / sy - scene.padY, halfW * 2 / sx, halfH * 2 / sy];
    const mappingErrorCssPx = Math.max(...[rect.x, rect.y, rect.width, rect.height].map((value, i) => Math.abs(value - roundTrip[i])));
    return { capsuleCss: rect, shaderRectPx, mappingErrorCssPx, foldDepthPx: shape.depth, lensPower: power,
      liftOptics, dispersion: iconDispersion, glassMix, reflection, reflectionBlur };
  }

  function verifyCoverage(width, height, layout, dispersion, glassSettings = defaults) {
    if (!textureKey || gl.isContextLost()) return { status: '待绘制' };
    const framebuffer = gl.createFramebuffer();
    const buffer = gl.createRenderbuffer();
    const uploadsBefore = report.textureUploads;
    try {
      if (!framebuffer || !buffer) throw new Error('像素检查缓冲区创建失败');
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, buffer);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('像素检查缓冲区不完整');
      gl.viewport(0, 0, width, height);
      gl.bindVertexArray(vao);
      textures.forEach((texture, index) => {
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(gl.TEXTURE_2D, texture);
      });
      const inset = 10 * layout.rpx;
      const slot = (layout.layoutWidth - 2 * inset) / (layout.items.length + 1);
      const scene = { ...layout, glassSettings, iconDispersion: 0, geometry: {
        x: inset + slot, y: layout.layoutHeight / 2, width: slot, height: layout.layoutHeight - 2 * inset,
      } };
      const read = (refract, options, sample = scene) => {
        drawPass(width, height, sample, refract, { ...options, diagnostic: true });
        const pixels = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        checkError(gl);
        return pixels;
      };
      const idle = read(false, { source: 0 });
      const active = read(false, { source: 1 });
      const final = read(true, {});
      const mask = read(true, { output: 1 });
      const inside = read(true, { output: 2 });
      const idleInside = read(true, { active: 0, output: 2 });
      const warped = read(true, { output: 3 });
      const coverage = compareCoverage({ idle, active, final, mask, inside, idleInside, warped });
      const expanded = { ...scene, lift: 1, geometry: { ...scene.geometry, width: slot * 1.36,
        height: (layout.layoutHeight - 2 * inset) * 1.38, scaleX: 1.36, scaleY: 1.38 } };
      const outline = read(true, { output: 4 }, expanded);
      const expandedMask = read(true, { output: 1 }, expanded);
      const center = height - (scene.geometry.y + layout.padY) * height / layout.canvasHeight;
      const column = Math.floor((scene.geometry.x + layout.padX) * width / layout.canvasWidth);
      const border = compareOutline(idle, outline, expandedMask, width, center, layout.layoutHeight * height / layout.canvasHeight, column);
      const iconDispersion = glassSettings.iconDispersion ?? defaults.iconDispersion;
      const colorSplit = iconDispersion > 0 ? {
        strength: iconDispersion,
        composite: compareDispersion(final, read(true, {}, { ...scene, iconDispersion }), mask),
        liftedOutline: { insideChanged: 0, outsideChanged: 0, alphaChanged: 0 },
      } : { strength: 0 };
      const dispersionPassed = !iconDispersion ||
        (colorSplit.composite.insideChanged > 0 && !colorSplit.composite.outsideChanged && !colorSplit.composite.invalidPremultiplied);
      const passed = border.upperInsetPx > 1 && border.lowerInsetPx > 1 && !border.outsideChanged && dispersionPassed;
      return { ...coverage, status: passed ? coverage.status : '像素检查失败',
        outline: border, dispersion: colorSplit, textureUploads: report.textureUploads - uploadsBefore };
    } catch (error) {
      return { status: '失败', reason: error.message || String(error) };
    } finally {
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      if (framebuffer) gl.deleteFramebuffer(framebuffer);
      if (buffer) gl.deleteRenderbuffer(buffer);
    }
  }

  return {
    draw,
    verifyCoverage,
    report: () => ({ ...report }),
    dispose() {
      if (vao) gl.deleteVertexArray(vao);
      for (const texture of textures || []) if (texture) gl.deleteTexture(texture);
      if (lens) gl.deleteProgram(lens.program);
      if (reference) gl.deleteProgram(reference.program);
    },
  };
}

function createDockWebgl(node) {
  let gl = null, lens = null, buffer = null, drawKey = null, drawnSettings = null, ready = false;
  try {
    if (!node || typeof node.getContext !== 'function') throw new Error('未取得 Canvas 节点');
    gl = node.getContext('webgl2', CONTEXT_OPTIONS);
    if (!gl) throw new Error('WebGL2 不可用');
    const version = String(gl.getParameter(gl.VERSION) || '');
    const hasWebgl2 = typeof gl.texStorage2D === 'function' || typeof gl.createVertexArray === 'function' || /WebGL\s+2/i.test(version);
    const attrs = gl.getContextAttributes?.() || {};
    const alphaBits = gl.getParameter(gl.ALPHA_BITS);
    if (!hasWebgl2 || !attrs.alpha || !alphaBits || !attrs.premultipliedAlpha || !attrs.preserveDrawingBuffer) {
      throw new Error('WebGL2 上下文属性不满足液态玻璃绘制要求');
    }
    ready = true;
  } catch (_) {
    ready = false;
  }

  return {
    get isReady() {
      return Boolean(ready && gl && !gl.isContextLost());
    },
    isContextLost() {
      return Boolean(!gl || gl.isContextLost());
    },
    canAnimate: typeof node?.requestAnimationFrame === 'function' && typeof node?.cancelAnimationFrame === 'function',
    requestFrame: callback => node.requestAnimationFrame(callback),
    cancelFrame: id => node.cancelAnimationFrame(id),
    invalidate() {
      drawKey = null;
      drawnSettings = null;
    },
    draw(width, height, mode, scene) {
      if (!ready || !gl || !scene?.atlas) return { drawn: false, ok: false, lost: Boolean(gl?.isContextLost()) };
      if (gl.isContextLost()) {
        drawKey = null;
        return { drawn: false, ok: false, lost: true };
      }
      const resized = buffer?.[0] !== width || buffer?.[1] !== height;
      const rect = mode === 'lens' ? scene.geometry : null;
      const key = [
        mode, scene.layoutWidth, scene.layoutHeight, scene.rpx,
        rect?.x, rect?.y, rect?.width, rect?.height, rect?.scaleX, rect?.scaleY,
        rect ? scene.lift ?? 0 : null, rect ? scene.dispersion ?? 0 : null,
        rect ? scene.glassMix ?? 0 : null, rect ? scene.reflection ?? 0 : null,
        rect && scene.reflection ? scene.reflectionBlur : null,
      ].join(':');
      const settingsKey = scene.glassSettings ? [
        scene.glassSettings.backdropBlur, scene.glassSettings.backdropOpacity, scene.glassSettings.backdropSaturation,
      ].join(':') : '';
      if (!resized && drawKey === key && drawnSettings === settingsKey) {
        return { drawn: false, ok: true, lost: false };
      }
      try {
        if (resized) {
          node.width = width;
          node.height = height;
          buffer = [width, height];
        }
        drawKey = null;
        if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) {
          throw new Error('实际绘制缓冲区与请求尺寸不同');
        }
        gl.viewport(0, 0, width, height);
        gl.disable(gl.BLEND);
        gl.disable(gl.DITHER);
        gl.clearColor(0, 0, 0, 0);
        lens ||= createLens(gl, scene.atlas);
        if (lens.report().status === '失败' && !lens.report().draws) {
          throw new Error(lens.report().reason || 'Shader 初始化失败');
        }
        const drawn = lens.draw(width, height, mode === 'lens', scene);
        if (drawn) {
          drawKey = key;
          drawnSettings = settingsKey;
          return { drawn: true, ok: true, lost: false };
        }
        gl.clear(gl.COLOR_BUFFER_BIT);
        return { drawn: false, ok: false, lost: Boolean(gl.isContextLost()) };
      } catch (_) {
        drawKey = null;
        if (gl && !gl.isContextLost()) gl.clear(gl.COLOR_BUFFER_BIT);
        return { drawn: false, ok: false, lost: Boolean(gl?.isContextLost()) };
      }
    },
    report() {
      return lens?.report() || { status: ready ? '待绘制' : '不可用' };
    },
    dispose(releaseContext = false) {
      drawKey = null;
      if (!gl) return;
      if (!gl.isContextLost()) {
        lens?.dispose();
        if (releaseContext) {
          try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch (_) {}
        }
      }
      lens = null;
      gl = null;
      ready = false;
    },
  };
}

function compareDispersion(baseline, color, mask) {
  const result = { insideChanged: 0, outsideChanged: 0, alphaChanged: 0, invalidPremultiplied: 0 };
  for (let i = 0; i < color.length; i += 4) {
    if (Math.max(color[i], color[i + 1], color[i + 2]) > color[i + 3] + 1) result.invalidPremultiplied++;
    if (baseline[i + 3] !== color[i + 3]) result.alphaChanged++;
    if (baseline[i] === color[i] && baseline[i + 1] === color[i + 1] && baseline[i + 2] === color[i + 2]) continue;
    if (mask[i + 3]) result.insideChanged++;
    else result.outsideChanged++;
  }
  return result;
}

function compareOutline(original, refracted, mask, width, center, dockHeight, column) {
  const result = { upperChanged: 0, lowerChanged: 0, outsideChanged: 0 };
  const upper = [0, 0], lower = [0, 0], upperWeight = [0, 0], lowerWeight = [0, 0];
  for (let i = 3; i < refracted.length; i += 4) {
    // Exclude the icon band from the reference pass, which also contains icons.
    const dy = Math.floor(i / (4 * width)) + .5 - center;
    if (Math.abs(dy) <= dockHeight * .25) continue;
    if (((i - 3) / 4) % width === column) {
      const moments = dy > 0 ? upper : lower;
      const weights = dy > 0 ? upperWeight : lowerWeight;
      moments[0] += Math.abs(dy) * original[i];
      moments[1] += Math.abs(dy) * refracted[i];
      weights[0] += original[i];
      weights[1] += refracted[i];
    }
    if (Math.abs(original[i] - refracted[i]) <= 3) continue;
    if (mask[i] === 0) result.outsideChanged++;
    else if (dy > 0) result.upperChanged++;
    else result.lowerChanged++;
  }
  const inset = (moments, weights) => weights.every(Boolean)
    ? Number((moments[0] / weights[0] - moments[1] / weights[1]).toFixed(2)) : null;
  result.upperInsetPx = inset(upper, upperWeight);
  result.lowerInsetPx = inset(lower, lowerWeight);
  return result;
}

function compareCoverage({ idle, active, final, mask, inside, idleInside, warped }) {
  let exteriorPixels = 0, interiorPixels = 0, antialiasedPixels = 0;
  let exteriorIconPixels = 0, interiorIconPixels = 0, warpedIconPixels = 0, mixedEdgePixels = 0;
  let mismatches = 0, invalidPremultiplied = 0, maxChannelError = 0;
  const differs = (a, b, offset) => {
    for (let c = 0; c < 4; c++) if (Math.abs(a[offset + c] - b[offset + c]) > 5) return true;
    return false;
  };
  for (let i = 0; i < final.length; i += 4) {
    const coverage = mask[i + 3];
    if (coverage === 0) {
      exteriorPixels++;
      if (differs(idle, active, i)) exteriorIconPixels++;
    } else if (coverage === 255) {
      interiorPixels++;
      if (differs(inside, idleInside, i)) {
        interiorIconPixels++;
        if (differs(warped, active, i)) warpedIconPixels++;
      }
    } else {
      antialiasedPixels++;
      if (differs(idle, inside, i)) mixedEdgePixels++;
    }
    let pixelError = 0;
    for (let channel = 0; channel < 4; channel++) {
      const offset = i + channel;
      const expected = (idle[offset] * (255 - coverage) + inside[offset] * coverage) / 255;
      pixelError = Math.max(pixelError, Math.abs(final[offset] - expected));
    }
    maxChannelError = Math.max(maxChannelError, pixelError);
    if (pixelError > 3) mismatches++;
    if (Math.max(final[i], final[i + 1], final[i + 2]) > final[i + 3] + 1) invalidPremultiplied++;
  }
  const passed = exteriorIconPixels && interiorIconPixels && warpedIconPixels && mixedEdgePixels && !mismatches && !invalidPremultiplied;
  return {
    status: passed ? '像素检查通过' : '像素检查失败',
    exteriorPixels, interiorPixels, antialiasedPixels, exteriorIconPixels, interiorIconPixels,
    warpedIconPixels, mixedEdgePixels, mismatches, invalidPremultiplied,
    maxChannelError: Number(maxChannelError.toFixed(2)),
  };
}

function checkError(gl) {
  const error = gl.getError();
  if (error !== gl.NO_ERROR) throw new Error('GL 错误 0x' + error.toString(16));
}

module.exports = { createLens, createDockWebgl, CONTEXT_OPTIONS };
