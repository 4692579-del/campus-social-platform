const { GLASS_FRAG } = require('../../custom-tab-bar/liquid-glass-shader');
const { textTextureSize, buildTabsTexture } = require('./tabs-texture');
const { TABS_GLASS_DEFAULTS, TABS_STYLE } = require('./tabs-settings');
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
} = require('../../utils/liquid-glass-lens');

const trackBaseRgb = rgbGlsl(TABS_STYLE.trackColor);

const REFERENCE_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uBg;
uniform vec4 uTrackRect;
uniform vec4 uTextRect;
out vec4 outColor;
float sdRoundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0))) - r;
}
void main() {
  vec2 frag = gl_FragCoord.xy;
  float sdT = sdRoundRect(frag - uTrackRect.xy, uTrackRect.zw, uTrackRect.w);
  float cov = 1.0 - smoothstep(-0.6, 0.6, sdT);
  vec4 track = vec4(vec3(${trackBaseRgb}) * cov, cov);
  vec2 uv = (frag - uTextRect.xy) / uTextRect.zw;
  vec4 text = (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) ? textureLod(uBg, uv, 0.0) : vec4(0.0);
  outColor = text + track * (1.0 - text.a);
}`;

const TABS_FRAG = GLASS_FRAG
  .replace('uniform float uPremult;', `uniform sampler2D uActive;
uniform vec4 uTrackRect;
uniform vec4 uTextRect;
uniform float uLensPower;
uniform float uLiftOptics;
uniform vec2 uShapeScale;
uniform vec2 uPixelsPerCss;
uniform vec4 uInsetRim;
uniform vec4 uRefraction;
uniform vec4 uEdgeMaterial;
uniform vec4 uShadow;
uniform vec2 uWhiteFill;
uniform vec4 uTextDome;
uniform vec4 uTextPrism;
uniform vec3 uGlassFinish;
uniform float uTrackContrast;
uniform float uRpx;
uniform float uGlassMix;
uniform float uRimBlur;`)
  .replace('vec3 sampleSoft', `const vec3 TRACK_BASE_COLOR = vec3(${trackBaseRgb});

vec4 readTrack(vec2 pixel) {
  float sdT = sdRoundRect(pixel - uTrackRect.xy, uTrackRect.zw, uTrackRect.w);
  float cov = 1.0 - smoothstep(-0.6, 0.6, sdT);
  if (cov <= 0.0) return vec4(0.0);
  return vec4(TRACK_BASE_COLOR * cov, cov);
}

vec4 sampleTextLayer(sampler2D tex, vec2 pixel) {
  vec2 uv = (pixel - uTextRect.xy) / uTextRect.zw;
  if (uv.x <= 0.0 || uv.x >= 1.0 || uv.y <= 0.0 || uv.y >= 1.0) return vec4(0.0);
  return textureLod(tex, uv, 0.0);
}

vec3 sampleTrackOptical(vec2 pixel) {
  vec4 tr = readTrack(pixel);
  vec3 onWhite = tr.rgb + vec3(1.0 - tr.a);
  float contrast = uTrackContrast * uGlassMix;
  return clamp(onWhite - vec3(tr.a * contrast), vec3(0.0), vec3(1.0));
}

${COMMON_LENS_GLSL}
const vec3 TEXT_GLASS_REF = vec3(0.95, 0.96, 0.98);

vec4 sampleTextSpectral(vec2 center, vec2 inward, float rgbOff, vec2 off) {
  vec3 chRgb = vec3(0.0);
  vec3 chA = vec3(0.0);
  for (int s = 0; s < 5; s++) {
    vec4 samp = sampleTextLayer(uActive, center + inward * (rgbOff * SPECTRAL_OFF[s]) + off);
    chRgb += samp.rgb * SPECTRAL_WT[s];
    chA += vec3(samp.a) * SPECTRAL_WT[s];
  }
  vec3 needDark = max(vec3(0.0), chA * TEXT_GLASS_REF - chRgb) / TEXT_GLASS_REF;
  float darkAlpha = max(needDark.r, max(needDark.g, needDark.b));
  float meanAlpha = (chA.r + chA.g + chA.b) * (1.0 / 3.0);
  float aEff = clamp(max(darkAlpha, max(chA.g, meanAlpha * 0.55)), 0.0, 1.0);
  vec3 rgb = clamp(chRgb + (vec3(aEff) - chA) * TEXT_GLASS_REF, vec3(0.0), vec3(aEff));
  return vec4(rgb, aEff);
}

vec4 sampleRefractedText(vec2 frag, vec2 inward, float depth) {
  float textBevel = max(uTextDome.x, 1.0);
  float thickness = uTextDome.y;
  float domeHeight = uTextDome.z;
  float zoom = max(uTextDome.w, 1.0);
  float ior = uTextPrism.x;
  float curve = uTextPrism.y;
  float dIor = uTextPrism.z;
  float rimBlur = uTextPrism.w;

  if (thickness <= 1e-4 && domeHeight <= 1e-4 && abs(zoom - 1.0) <= 1e-4) {
    return sampleTextLayer(uActive, frag);
  }

  float tText = clamp(depth / textBevel, 0.0, 1.0);
  float bevelShift = domeSnellShift(depth, textBevel, thickness, domeHeight, ior, curve);
  vec2 basePos = uRect.xy + (frag - uRect.xy) / zoom;
  vec2 spG = basePos + inward * bevelShift;

  if (tText >= 1.0) return sampleTextLayer(uActive, spG);

  float shiftPlus = domeSnellShift(depth + 0.5, textBevel, thickness, domeHeight, ior, curve);
  float shiftMinus = domeSnellShift(max(depth - 0.5, 0.0), textBevel, thickness, domeHeight, ior, curve);
  float textSlope = clamp((1.0 + (shiftPlus - shiftMinus)) / zoom, -5.0, 5.0);

  float rgbOff = 0.0;
  if (dIor >= 0.001) {
    float shiftR = domeSnellShift(depth, textBevel, thickness, domeHeight, max(ior - dIor, 1.05), curve);
    float shiftB = domeSnellShift(depth, textBevel, thickness, domeHeight, ior + dIor, curve);
    rgbOff = 0.5 * (shiftB - shiftR);
  }

  float softSpread = rimBlur * pow(max(1.0 - tText, 0.0), 1.5);
  bool useSpectral = rgbOff >= 0.04;
  if (!(useSpectral || abs(textSlope - 1.0) > 0.15 || softSpread > 0.05)) {
    return sampleTextLayer(uActive, spG);
  }

  vec4 acc = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 d = RGSS[i];
    vec2 off = d * (1.0 + softSpread) + inward * ((textSlope - 1.0) * dot(d, inward));
    acc += useSpectral
      ? sampleTextSpectral(spG, inward, rgbOff, off)
      : sampleTextLayer(uActive, spG + off);
  }
  return acc * 0.25;
}

vec3 sampleSoft`)
  .replace('return textureLod(uSoft, (pixel - uSoftRect.xy) / uSoftRect.zw, 0.0).rgb;', 'return sampleTrackOptical(pixel);')
  .replace('vec3 chromaExpand', `vec3 sampleTrackDispersion(vec2 red, vec2 green, vec2 blue) {
  vec3 r = sampleSoft(red), g = sampleSoft(green), b = sampleSoft(blue);
  float mixW = 0.65 * clamp(uDisp / 1.2, 0.0, 1.25);
  return clamp(vec3(mix(g.r, r.r, mixW), mix(g.g, 0.5 * (r.g + b.g), mixW), mix(g.b, b.b, mixW)), vec3(0.0), vec3(1.0));
}

${GLASS_SURFACE_HELPERS_GLSL}

vec4 composeOutsideWithShadow(vec2 frag, vec2 halfSize, float rad, float sd) {
  vec4 track = readTrack(frag);
  vec4 text = sampleTextLayer(uBg, frag);
  vec4 bg = track;
  if (uGlassMix > 0.001 && uGlassFinish.z > 0.001) {
    float pxScale = max(min(uPixelsPerCss.x, uPixelsPerCss.y), 1e-4);
    float sdCss = max(sd, 0.0) / pxScale;
    if (sdCss < 18.0) {
      vec2 shadowOrigin = vec2(uRect.x, uRect.y - 2.8 * uPixelsPerCss.y);
      vec2 relSh = (frag - shadowOrigin) / uShapeScale;
      vec2 nSh = rectNormal(relSh, halfSize, rad) / uShapeScale;
      float sdShCss = max(sdRoundRect(relSh, halfSize, rad) / (max(length(nSh), 1e-4) * pxScale), 0.0);
      float ambientSh = exp(-sdShCss / 5.6) * clamp(1.0 - sdShCss / 16.0, 0.0, 1.0) * 0.105;
      float contactSh = exp(-sdCss / 1.9) * 0.055;
      float dropA = clamp((ambientSh + contactSh) * uGlassMix * uGlassFinish.z, 0.0, 0.24);
      vec4 shadowCol = vec4(TAB_SHADOW_COLOR * dropA, dropA);
      bg = shadowCol + track * (1.0 - dropA);
    }
  }
  return text + bg * (1.0 - text.a);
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
  .replace(/vec3\(sampleSoft\(spR \+ off\)\.r,[\s\S]*?sampleSoft\(spB \+ off\)\.b\)/, 'sampleTrackDispersion(spR + off, spG + off, spB + off)')
  .replace(/vec3\(sampleSoft\(spR\)\.r,[\s\S]*?sampleSoft\(spB\)\.b\)/, 'sampleTrackDispersion(spR, spG, spB)')
  .replace('  vec3 tinted =', `  float whiteOpacity = mix(uWhiteFill.x, uWhiteFill.y, uGlassMix);
  vec3 surfaceCol = mix(col, vec3(1.0), whiteOpacity);
  vec4 textSample = sampleRefractedText(frag, inward, depthPos);
  col = textSample.rgb + surfaceCol * (1.0 - textSample.a);
  vec3 tinted =`)
  .replace('float edgeLift = exp(-max(depth, 0.0) / 1.0);', 'float edgeLift = 0.0;')
  .replace(/  if \(uRim != 0\.0\) \{[\s\S]*?\n  \}\n/, '')
  .replace(/  if \(uPremult > 0\.5\) \{[\s\S]*?\n  \}\n\}/,
    glassMaterialFinishGlsl(' * mix(1.0, 0.28, clamp(textSample.a, 0.0, 1.0))'));

function tabsLensOptics(width, height, scene) {
  const sy = height / scene.canvasHeight;
  return computeLensOptics({
    width,
    height,
    scene,
    defaults: TABS_GLASS_DEFAULTS,
    refHeightPx: scene.layoutHeight * sy,
    powerDivisor: .18,
  });
}

function createTabsLens(gl) {
  const report = { status: '正在初始化', stage: '编译与链接', programs: {}, draws: 0, textureUploads: 0 };
  let lens, reference, textures, vao, textureKey;
  try {
    lens = makeProgram(gl, TABS_FRAG, report.programs.lens = {});
    reference = makeProgram(gl, REFERENCE_FRAG, report.programs.reference = {});
    report.stage = '分配资源';
    textures = ['idle', 'active'].map(() => gl.createTexture());
    vao = gl.createVertexArray();
    if (textures.some(t => !t) || !vao) throw new Error('纹理或 VAO 创建失败');
    report.status = '待绘制';
  } catch (error) {
    report.status = '失败';
    report.reason = error.message || String(error);
  }

  function setTrackUniforms(u, width, height, scene) {
    const sx = width / scene.canvasWidth;
    const sy = height / scene.canvasHeight;
    gl.uniform4f(
      u.uTrackRect,
      (scene.padX + scene.layoutWidth / 2) * sx,
      height - (scene.padY + scene.layoutHeight / 2) * sy,
      scene.layoutWidth * sx / 2,
      scene.layoutHeight * sy / 2
    );
    gl.uniform4f(
      u.uTextRect,
      scene.padX * sx,
      height - (scene.padY + scene.layoutHeight) * sy,
      scene.layoutWidth * sx,
      scene.layoutHeight * sy
    );
    if (u.uPixelsPerCss != null) gl.uniform2f(u.uPixelsPerCss, sx, sy);
  }

  function setLensUniforms(u, width, height, scene) {
    const optics = tabsLensOptics(width, height, scene);
    const { glassMix, settings } = applyCommonLensUniforms(gl, u, optics, scene, TABS_GLASS_DEFAULTS);
    const { sx, sy, power, liftOptics } = optics;
    const trackHeightPx = scene.layoutHeight * sy;
    const textLens = Math.max(liftOptics, glassMix, power);
    gl.uniform4f(
      u.uTextDome,
      trackHeightPx * settings.textBevel / 100,
      trackHeightPx * (settings.textThickness / 100) * textLens,
      trackHeightPx * (settings.textDomeHeight / 100) * textLens,
      1 + (settings.textZoom - 1) * textLens
    );
    gl.uniform4f(
      u.uTextPrism,
      settings.textIor,
      settings.textCurve,
      settings.textDispersion * textLens,
      settings.textRimBlur * .4 * (sx + sy) * textLens
    );
  }

  function draw(width, height, refract, scene, api) {
    if (!textures || textures.some(t => !t) || !vao || !lens || !reference) return false;
    try {
      report.stage = '上传纹理';
      const [texW, texH] = textTextureSize(width, height, scene);
      const labelsKey = (scene.tabs || []).map(tab => tab.label).join('|');
      const key = [texW, texH, scene.layoutWidth, scene.layoutHeight, scene.rpx, labelsKey].join(':');
      if (textureKey !== key) {
        const layers = ['idle', 'active'];
        textures.forEach((texture, index) => {
          gl.activeTexture(gl.TEXTURE0 + index);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          const pixels = buildTabsTexture(width, height, scene, layers[index], api);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, texW, texH, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          checkError(gl);
          report.textureUploads++;
        });
        textureKey = key;
      }
      textures.forEach((texture, index) => {
        gl.activeTexture(gl.TEXTURE0 + index);
        gl.bindTexture(gl.TEXTURE_2D, texture);
      });
      report.stage = '绘制';
      gl.bindVertexArray(vao);
      const pass = refract ? lens : reference;
      gl.useProgram(pass.program);
      const u = pass.uniforms;
      gl.uniform1i(u.uBg, 0);
      setTrackUniforms(u, width, height, scene);
      if (refract) {
        gl.uniform1i(u.uActive, 1);
        gl.uniform2f(u.uRes, width, height);
        setLensUniforms(u, width, height, scene);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      checkError(gl);
      gl.bindVertexArray(null);
      report.draws++;
      report.status = refract ? '动态绘制通过' : '原纹理绘制通过';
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
      for (const texture of textures || []) if (texture) gl.deleteTexture(texture);
      if (lens) gl.deleteProgram(lens.program);
      if (reference) gl.deleteProgram(reference.program);
    },
  };
}

function createTabsWebgl(node, api) {
  return createWebglHost(node, {
    createLens: gl => createTabsLens(gl),
    isValidArgs: (_mode, scene) => Boolean(scene?.tabs?.length),
    buildKey: (mode, scene) => {
      const rect = mode === 'lens' ? scene.geometry : null;
      return [
        mode, scene.layoutWidth, scene.layoutHeight, scene.rpx,
        scene.tabs.map(t => t.label).join('|'),
        rect?.x, rect?.y, rect?.width, rect?.height, rect?.scaleX, rect?.scaleY,
        rect ? scene.lift ?? 0 : null,
        rect ? scene.glassMix ?? 0 : null,
        rect ? scene.reflection ?? 0 : null,
      ].join(':');
    },
    invokeDraw: (lens, width, height, mode, scene) => lens.draw(width, height, mode === 'lens', scene, api),
  });
}

module.exports = { createTabsWebgl, tabsLensOptics, TABS_FRAG };
