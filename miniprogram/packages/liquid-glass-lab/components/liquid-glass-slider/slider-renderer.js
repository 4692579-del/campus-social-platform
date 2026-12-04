const { GLASS_FRAG } = require('../../../../custom-tab-bar/liquid-glass-shader');
const { SLIDER_GLASS_DEFAULTS, SLIDER_STYLE } = require('./slider-settings');
const {
  rgbGlsl,
  COMMON_LENS_GLSL,
  GLASS_SURFACE_HELPERS_GLSL,
  OUTWARD_SHIFT_GLSL,
  RGB_SHIFT_GLSL,
  glassMaterialFinishGlsl,
  makeProgram,
  checkError,
  computeLensOptics,
  applyCommonLensUniforms,
  createWebglHost,
} = require('../../../../utils/liquid-glass-lens');

const SLIDER_FRAG = GLASS_FRAG
  .replace(/^uniform sampler2D uBg;.*\r?\n/m, '')
  .replace(/^uniform float uEnvProj;.*\r?\n/m, '')
  .replace(/^uniform float uPremult;.*\r?\n/m, '')
  .replace(/^uniform vec4 uSoftRect;.*\r?\n/m, '')
  .replace(/^uniform sampler2D uSoft;.*\r?\n/m, `uniform vec4 uTrackRect;
uniform vec4 uPillMetrics;
uniform vec3 uMarkGeo;
uniform float uLensPower;
uniform float uLiftOptics;
uniform vec2 uShapeScale;
uniform vec2 uPixelsPerCss;
uniform vec4 uInsetRim;
uniform vec4 uRefraction;
uniform vec4 uEdgeMaterial;
uniform vec4 uShadow;
uniform vec2 uWhiteFill;
uniform vec4 uDomeGeo;
uniform vec4 uDomePrism;
uniform vec3 uGlassFinish;
uniform float uTrackContrast;
uniform float uRpx;
uniform float uGlassMix;
uniform float uRimBlur;
`)
  .replace('vec3 sampleSoft', `const vec3 TRACK_COLOR = vec3(${rgbGlsl(SLIDER_STYLE.trackColor)});
const vec3 FILL_COLOR = vec3(${rgbGlsl(SLIDER_STYLE.fillColor)});
const vec3 MARK_IDLE_COLOR = vec3(${rgbGlsl(SLIDER_STYLE.markColor)});
const vec3 MARK_ACTIVE_COLOR = vec3(${rgbGlsl(SLIDER_STYLE.markActiveColor)});
const vec3 PILL_COLOR = vec3(${rgbGlsl(SLIDER_STYLE.pillColor)});
const vec3 PILL_BORDER_COLOR = vec3(${rgbGlsl(SLIDER_STYLE.pillBorderColor)});
const vec3 PAGE_BG_COLOR = vec3(${rgbGlsl(SLIDER_STYLE.pageBgColor)});
const vec3 REST_SHADOW_COLOR = vec3(${rgbGlsl(SLIDER_STYLE.restShadowColor)});

vec4 sampleTrackForeground(vec2 pixel, float contrastGain) {
  float sdT = sdRoundRect(pixel - uTrackRect.xy, uTrackRect.zw, uTrackRect.w);
  float covT = 1.0 - smoothstep(-0.6, 0.6, sdT);
  vec4 track = vec4(0.0);
  if (covT > 0.0) {
    float fillMask = 1.0 - smoothstep(uPillMetrics.z - 0.6, uPillMetrics.z + 0.6, pixel.x);
    vec3 grayCol = clamp(TRACK_COLOR - vec3(contrastGain), vec3(0.0), vec3(1.0));
    track = vec4(mix(grayCol, FILL_COLOR, fillMask) * covT, covT);
  }
  float sdM = length(pixel - uMarkGeo.xy) - uMarkGeo.z;
  float covM = 1.0 - smoothstep(-0.6, 0.6, sdM);
  if (covM <= 0.0) return track;
  vec3 markCol = clamp(mix(MARK_IDLE_COLOR, MARK_ACTIVE_COLOR, uPillMetrics.w) - vec3(contrastGain * 0.6), vec3(0.0), vec3(1.0));
  vec4 mark = vec4(markCol * covM, covM);
  return mark + track * (1.0 - mark.a);
}

vec3 samplePillOptical(vec2 pixel) {
  float dy = abs(pixel.y - uTrackRect.y);
  float pillHalfH = uPillMetrics.x;
  float borderW = uPillMetrics.y;
  float outsideMask = smoothstep(pillHalfH - 0.5, pillHalfH + 0.5, dy);
  float borderMask = smoothstep(pillHalfH - borderW - 0.5, pillHalfH - borderW + 0.5, dy) * (1.0 - outsideMask);
  vec3 bg = mix(mix(PILL_COLOR, PILL_BORDER_COLOR, borderMask), PAGE_BG_COLOR, outsideMask);
  return clamp(bg - vec3((borderMask + outsideMask * 0.6) * uTrackContrast * 0.65 * uGlassMix), vec3(0.0), vec3(1.0));
}

${COMMON_LENS_GLSL}

vec3 sampleTrackOnBg(vec2 pixel, vec3 bg, float contrastGain) {
  vec4 fg = sampleTrackForeground(pixel, contrastGain);
  return fg.rgb + bg * (1.0 - fg.a);
}

vec3 sampleTrackSpectral(vec2 center, vec2 inward, float rgbOff, vec2 off, vec3 bg, float contrastGain) {
  vec3 chRgb = vec3(0.0);
  for (int s = 0; s < 5; s++) {
    chRgb += sampleTrackOnBg(center + inward * (rgbOff * SPECTRAL_OFF[s]) + off, bg, contrastGain) * SPECTRAL_WT[s];
  }
  return clamp(chRgb, vec3(0.0), vec3(1.0));
}

vec3 sampleRefractedTrack(vec2 frag, vec2 inward, float depth, vec3 bg, float contrastGain) {
  float domeBevel = max(uDomeGeo.x, 1.0);
  float thickness = uDomeGeo.y;
  float domeHeight = uDomeGeo.z;
  float zoom = max(uDomeGeo.w, 1.0);
  float ior = uDomePrism.x;
  float curve = uDomePrism.y;
  float dIor = uDomePrism.z;
  float rimBlur = uDomePrism.w;

  if (thickness <= 1e-4 && domeHeight <= 1e-4 && abs(zoom - 1.0) <= 1e-4) {
    return sampleTrackOnBg(frag, bg, contrastGain);
  }

  float tDome = clamp(depth / domeBevel, 0.0, 1.0);
  float bevelShift = domeSnellShift(depth, domeBevel, thickness, domeHeight, ior, curve);
  vec2 spG = uRect.xy + (frag - uRect.xy) / zoom + inward * bevelShift;

  if (tDome >= 1.0) return sampleTrackOnBg(spG, bg, contrastGain);

  float shiftPlus = domeSnellShift(depth + 0.5, domeBevel, thickness, domeHeight, ior, curve);
  float shiftMinus = domeSnellShift(max(depth - 0.5, 0.0), domeBevel, thickness, domeHeight, ior, curve);
  float slope = clamp((1.0 + (shiftPlus - shiftMinus)) / zoom, -5.0, 5.0);

  float rgbOff = 0.0;
  if (dIor >= 0.001) {
    float shiftR = domeSnellShift(depth, domeBevel, thickness, domeHeight, max(ior - dIor, 1.05), curve);
    float shiftB = domeSnellShift(depth, domeBevel, thickness, domeHeight, ior + dIor, curve);
    rgbOff = 0.5 * (shiftB - shiftR);
  }

  float softSpread = rimBlur * pow(max(1.0 - tDome, 0.0), 1.5);
  bool useSpectral = rgbOff >= 0.04;
  if (!(useSpectral || abs(slope - 1.0) > 0.15 || softSpread > 0.05)) {
    return sampleTrackOnBg(spG, bg, contrastGain);
  }

  vec3 acc = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 d = RGSS[i];
    vec2 off = d * (1.0 + softSpread) + inward * ((slope - 1.0) * dot(d, inward));
    acc += useSpectral
      ? sampleTrackSpectral(spG, inward, rgbOff, off, bg, contrastGain)
      : sampleTrackOnBg(spG + off, bg, contrastGain);
  }
  return acc * 0.25;
}

vec3 sampleSoft`)
  .replace('return textureLod(uSoft, (pixel - uSoftRect.xy) / uSoftRect.zw, 0.0).rgb;', 'return samplePillOptical(pixel);')
  .replace('vec3 chromaExpand', `vec3 samplePillDispersion(vec2 red, vec2 green, vec2 blue) {
  vec3 r = sampleSoft(red), g = sampleSoft(green), b = sampleSoft(blue);
  float mixW = 0.65 * clamp(uDisp / 1.2, 0.0, 1.25);
  return clamp(vec3(mix(g.r, r.r, mixW), mix(g.g, 0.5 * (r.g + b.g), mixW), mix(g.b, b.b, mixW)), vec3(0.0), vec3(1.0));
}

${GLASS_SURFACE_HELPERS_GLSL}

vec4 composeOutsideWithShadow(vec2 frag, vec2 halfSize, float rad, float sd) {
  vec4 fg = sampleTrackForeground(frag, 0.0);
  float pxScale = max(min(uPixelsPerCss.x, uPixelsPerCss.y), 1e-4);
  float sdCss = max(sd, 0.0) / pxScale;
  if (sdCss >= 20.0) return fg;

  float restA = 0.0;
  if (uGlassMix < 0.999) {
    vec2 restOrigin = vec2(uRect.x, uRect.y - 4.0 * uRpx * uPixelsPerCss.y);
    vec2 relR = (frag - restOrigin) / uShapeScale;
    vec2 nR = rectNormal(relR, halfSize, rad) / uShapeScale;
    float sdRCss = sdRoundRect(relR, halfSize, rad) / max(length(nR) * pxScale, 1e-4);
    restA = 0.13 * (1.0 - gaussianCdf(2.0 * sdRCss / max(18.0 * uRpx, 1.0)));
  }

  float liftA = 0.0;
  if (uGlassMix > 0.001 && uGlassFinish.z > 0.001 && sdCss < 18.0) {
    vec2 shadowOrigin = vec2(uRect.x, uRect.y - 2.8 * uPixelsPerCss.y);
    vec2 relSh = (frag - shadowOrigin) / uShapeScale;
    vec2 nSh = rectNormal(relSh, halfSize, rad) / uShapeScale;
    float sdShCss = max(sdRoundRect(relSh, halfSize, rad) / (max(length(nSh), 1e-4) * pxScale), 0.0);
    float ambientSh = exp(-sdShCss / 5.6) * clamp(1.0 - sdShCss / 16.0, 0.0, 1.0) * 0.115;
    float contactSh = exp(-sdCss / 1.9) * 0.055;
    liftA = clamp((ambientSh + contactSh) * uGlassFinish.z, 0.0, 0.24);
  }

  float dropA = mix(restA, liftA, uGlassMix);
  if (dropA <= 1e-4) return fg;
  vec3 shRgb = mix(REST_SHADOW_COLOR, TAB_SHADOW_COLOR, uGlassMix);
  return vec4(shRgb * dropA, dropA) + fg * (1.0 - dropA);
}

vec3 chromaExpand`)
  .replace('outColor = uPremult > 0.5 ? vec4(0.0) : vec4(textureLod(uBg, frag / uRes, 0.0).rgb, 1.0);',
    'outColor = composeOutsideWithShadow(frag, halfSize, rad, sd);')
  .replace('vec2 rel = frag - uRect.xy;', 'vec2 rel = (frag - uRect.xy) / uShapeScale;\n  vec2 halfSize = uRect.zw / uShapeScale;')
  .replaceAll('min(uRect.z, uRect.w)', 'min(halfSize.x, halfSize.y)')
  .replace('float sd = sdRoundRect(rel, uRect.zw, rad);', 'float sd = lensDistance(frag, halfSize, rad);')
  .replace('rectNormal(rel, uRect.zw, radDir)', 'normalize(rectNormal(rel, halfSize, radDir) / uShapeScale)')
  .replace('rectNormal(rel, uRect.zw, rad)', 'normalize(rectNormal(rel, halfSize, rad) / uShapeScale)')
  .replace('float shift = sMap - depth;', OUTWARD_SHIFT_GLSL)
  .replace(/  float disp = uDisp \* 0\.02;[\s\S]*?vec2 spB = [^;]+;/, RGB_SHIFT_GLSL)
  .replace('bool split = uDisp >= 0.001;', 'bool split = uDisp >= 0.001 && abs(rgbOffset) > 1e-4;')
  .replace(/vec3\(sampleSoft\(spR \+ off\)\.r,[\s\S]*?sampleSoft\(spB \+ off\)\.b\)/, 'samplePillDispersion(spR + off, spG + off, spB + off)')
  .replace(/vec3\(sampleSoft\(spR\)\.r,[\s\S]*?sampleSoft\(spB\)\.b\)/, 'samplePillDispersion(spR, spG, spB)')
  .replace('  vec3 tinted =', `  float whiteOpacity = mix(uWhiteFill.x, uWhiteFill.y, uGlassMix);
  if (whiteOpacity >= 0.999) {
    col = vec3(1.0);
  } else {
    vec3 refractedScene = sampleRefractedTrack(frag, inward, depthPos, col, uTrackContrast * uGlassMix);
    col = mix(refractedScene, vec3(1.0), whiteOpacity);
  }
  vec3 tinted =`)
  .replace('float edgeLift = exp(-max(depth, 0.0) / 1.0);', 'float edgeLift = 0.0;')
  .replace(/  if \(uRim != 0\.0\) \{[\s\S]*?\n  \}\n/, '')
  .replace(/  if \(uPremult > 0\.5\) \{[\s\S]*?\n  \}\n\}/, glassMaterialFinishGlsl());

function sliderLensOptics(width, height, scene) {
  const sy = height / scene.canvasHeight;
  return computeLensOptics({
    width,
    height,
    scene,
    defaults: SLIDER_GLASS_DEFAULTS,
    refHeightPx: SLIDER_STYLE.opticsRefHeightRpx * scene.rpx * sy,
    powerDivisor: .24,
  });
}

function createSliderLens(gl) {
  const report = { status: '正在初始化', stage: '编译与链接', programs: {}, draws: 0 };
  let lens, vao;
  try {
    lens = makeProgram(gl, SLIDER_FRAG, report.programs.lens = {});
    report.stage = '分配资源';
    vao = gl.createVertexArray();
    if (!vao) throw new Error('VAO 创建失败');
    report.status = '待绘制';
  } catch (error) {
    report.status = '失败';
    report.reason = error.message || String(error);
  }

  function setUniforms(u, width, height, scene) {
    const optics = sliderLensOptics(width, height, scene);
    const { glassMix, settings } = applyCommonLensUniforms(gl, u, optics, scene, SLIDER_GLASS_DEFAULTS);
    const { sx, sy, refHeight, power, liftOptics } = optics;
    const trackCx = (scene.padX + scene.layoutWidth / 2) * sx;
    const trackCy = height - (scene.padY + scene.layoutHeight / 2) * sy;
    const fillX = (scene.padX + Math.max(0, Math.min(scene.layoutWidth, scene.geometry.x))) * sx;

    if (u.uRes != null) gl.uniform2f(u.uRes, width, height);
    gl.uniform4f(u.uTrackRect, trackCx, trackCy, scene.layoutWidth * sx / 2, SLIDER_STYLE.trackHeightRpx * scene.rpx * sy / 2);
    gl.uniform4f(u.uPillMetrics, scene.layoutHeight * sy / 2, Math.max(1, scene.rpx * sy), fillX, scene.snapped ? 1 : 0);
    gl.uniform3f(u.uMarkGeo, trackCx, trackCy - SLIDER_STYLE.markOffsetRpx * scene.rpx * sy, SLIDER_STYLE.markRadiusRpx * scene.rpx * (sx + sy) * 0.5);
    gl.uniform2f(u.uPixelsPerCss, sx, sy);

    const domeLens = Math.max(liftOptics, glassMix, power);
    gl.uniform4f(
      u.uDomeGeo,
      refHeight * settings.domeBevel / 100,
      refHeight * (settings.domeThickness / 100) * domeLens,
      refHeight * (settings.domeHeight / 100) * domeLens,
      1 + (settings.domeZoom - 1) * domeLens
    );
    gl.uniform4f(
      u.uDomePrism,
      settings.domeIor,
      settings.domeCurve,
      settings.domeDispersion * domeLens,
      settings.domeRimBlur * .4 * (sx + sy) * domeLens
    );
  }

  function draw(width, height, scene) {
    if (!vao || !lens) return false;
    try {
      report.stage = '绘制';
      gl.bindVertexArray(vao);
      gl.useProgram(lens.program);
      setUniforms(lens.uniforms, width, height, scene);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      checkError(gl);
      gl.bindVertexArray(null);
      report.draws++;
      report.status = '动态绘制通过';
      report.reason = '';
      return true;
    } catch (error) {
      gl.bindVertexArray(null);
      gl.clear(gl.COLOR_BUFFER_BIT);
      report.status = '失败';
      report.reason = error.message || String(error);
      return false;
    }
  }

  return {
    draw,
    report: () => ({ ...report }),
    dispose() {
      if (vao) gl.deleteVertexArray(vao);
      if (lens) gl.deleteProgram(lens.program);
    },
  };
}

function createSliderWebgl(node) {
  return createWebglHost(node, {
    createLens: gl => createSliderLens(gl),
    isValidArgs: scene => Boolean(scene?.geometry),
    buildKey: scene => {
      const rect = scene.geometry;
      return [
        scene.layoutWidth, scene.layoutHeight, scene.rpx, scene.snapped ? 1 : 0,
        rect.x, rect.y, rect.width, rect.height, rect.scaleX, rect.scaleY,
        scene.lift ?? 0, scene.glassMix ?? 0, scene.reflection ?? 0,
      ].join(':');
    },
    invokeDraw: (lens, width, height, scene) => lens.draw(width, height, scene),
  });
}

module.exports = { createSliderWebgl, sliderLensOptics, SLIDER_FRAG };
