const { VERT, foldShape } = require('../custom-tab-bar/liquid-glass-shader');

const defaultClock = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
  ? performance.now()
  : Date.now());

const CONTEXT_OPTIONS = {
  alpha: true,
  premultipliedAlpha: true,
  preserveDrawingBuffer: true,
  antialias: false,
  depth: false,
  stencil: false,
};

const TRACK_SIDE_STOPS = [[0, .14], [8, .11], [18, .065], [32, .02], [44, 0]];
const TRACK_EDGE_STOPS = [[0, .048], [.5, .036], [1, .052]];
const INSET_SHADOW_COLOR = [18, 28, 48];
const INSET_SHADOWS = [
  [0, 6, 10, -3, .034],
  [0, -2.5, 5, -1.5, .016],
  [5, 0, 8, -3, .024],
  [-5, 0, 8, -3, .024],
];

const mix = (a, b, t) => a + (b - a) * t;
const elasticValue = (from, to, elapsed) => to + (from - to) * Math.exp(-elapsed / 68) * Math.cos(elapsed / 32);
const glslArgs = values => values.map(value => value.toFixed(3)).join(', ');
const rgbGlsl = values => glslArgs(values.map(c => c / 255));
const gradientStops = stops => stops.map(stop => `vec2(${glslArgs(stop)})`).join(', ');

const insetShadowsGlsl = INSET_SHADOWS.map(([x, y, blur, spread, opacity]) =>
  `shadowTransmission *= 1.0 - ${opacity.toFixed(3)} * insetShadow(rel, halfSize, rad, pixelsPerLocalCss, normalScale,
      vec2(${glslArgs([x, -y])}) * uShadow.y, ${blur.toFixed(3)} * uShadow.z, ${spread.toFixed(3)} * uShadow.w);`).join('\n    ');

const COMMON_LENS_GLSL = `float lensDistance(vec2 pixel, vec2 halfSize, float radius) {
  vec2 p = (pixel - uRect.xy) / uShapeScale;
  return sdRoundRect(p, halfSize, radius) / length(rectNormal(p, halfSize, radius) / uShapeScale);
}

float domeSnellShift(float depth, float bevel, float thickness, float domeHeight, float ior, float curve) {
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

const float SPECTRAL_OFF[5] = float[5](-1.0, -0.5, 0.0, 0.5, 1.0);
const vec3 SPECTRAL_WT[5] = vec3[5](
  vec3(0.55, 0.00, 0.00),
  vec3(0.45, 0.30, 0.00),
  vec3(0.00, 0.40, 0.00),
  vec3(0.00, 0.30, 0.45),
  vec3(0.00, 0.00, 0.55));`;

const GLASS_SURFACE_HELPERS_GLSL = `const vec2 TRACK_SIDE_STOPS[5] = vec2[5](${gradientStops(TRACK_SIDE_STOPS)});
const vec2 TRACK_EDGE_STOPS[3] = vec2[3](${gradientStops(TRACK_EDGE_STOPS)});
const vec3 TAB_SHADOW_COLOR = vec3(${glslArgs(INSET_SHADOW_COLOR)}) / 255.0;

float gradientSegment(float position, vec2 first, vec2 last) {
  return mix(first.y, last.y, clamp((position - first.x) / (last.x - first.x), 0.0, 1.0));
}

float sideOpacity(float distanceRpx) {
  for (int i = 1; i < 5; i++) {
    if (distanceRpx <= TRACK_SIDE_STOPS[i].x) {
      return gradientSegment(distanceRpx, TRACK_SIDE_STOPS[i - 1], TRACK_SIDE_STOPS[i]);
    }
  }
  return 0.0;
}

float gaussianCdf(float z) {
  if (z <= -3.0) return 0.0;
  if (z >= 3.0) return 1.0;
  float t = 1.0 / (1.0 + 0.2316419 * abs(z));
  float tail = 0.3989423 * exp(-0.5 * z * z) * t *
    (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z < 0.0 ? tail : 1.0 - tail;
}

float insetShadow(vec2 rel, vec2 halfSize, float radius, vec2 pixelsPerLocalCss,
                  float normalScale, vec2 offset, float blur, float spread) {
  float distance = sdRoundRect(rel - offset * pixelsPerLocalCss, halfSize, radius) / normalScale + spread;
  return gaussianCdf(2.0 * distance / blur);
}`;

const OUTWARD_SHIFT_GLSL = `float depthPos = max(depth, 0.0);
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
  sPrime = 1.0 - dOutwardDt / B;`;

const RGB_SHIFT_GLSL = `  float rgbOffset = shift * uDisp * 0.055;
  vec2 spG = frag + inward * shift;
  vec2 spR = spG - inward * rgbOffset;
  vec2 spB = spG + inward * rgbOffset;`;

function glassMaterialFinishGlsl(domeLiftExtra = '') {
  return `  vec4 interior = vec4(clamp(col, 0.0, 1.0), 1.0);
  if (uGlassMix > 0.001) {
    vec2 normalCss = nRim * uPixelsPerCss;
    float normalScale = length(normalCss);
    float depthCss = max(depth, 0.0) / normalScale;
    vec2 pixelsPerLocalCss = uPixelsPerCss / uShapeScale;
    float shadowTransmission = 1.0;
    ${insetShadowsGlsl}
    float shade = uShadow.x * (1.0 - shadowTransmission);
    vec4 material = vec4(TAB_SHADOW_COLOR * shade, shade);

    float top = uInsetRim.y * insetShadow(rel, halfSize, rad, pixelsPerLocalCss, normalScale,
      vec2(0.0, -uInsetRim.x), uRimBlur, 0.0);
    float bottom = uInsetRim.w * insetShadow(rel, halfSize, rad, pixelsPerLocalCss, normalScale,
      vec2(0.0, uInsetRim.z), uRimBlur, 0.0);
    float vertical = normalCss.y / normalScale;
    float horizontal = normalCss.x / normalScale;
    float highlightStrength = mix(1.0, uEdgeMaterial.w, vertical * vertical);
    float rimGain = uRim / max(uGlassMix, 1e-4);
    float baseSheen = (1.0 - (1.0 - top) * (1.0 - bottom)) * rimGain * highlightStrength * 0.56;

    float diag = abs(horizontal * 0.70710678 - vertical * 0.70710678);
    float diagLobe = pow(max(diag, 1e-5), 2.4);
    float fresnelRim = exp(-depthCss / 1.35);
    float rimLip = exp(-depthCss / 0.68);
    float wallVol = exp(-depthCss / 4.0);
    float rimDir = 0.22 + 0.22 * (vertical * vertical) + 0.44 * diagLobe;
    float bevelSheen = clamp(
      fresnelRim * rimDir * 0.24 +
      rimLip * (0.20 + 0.22 * (vertical * vertical) + 0.34 * diagLobe) * 0.34 +
      wallVol * (0.032 + 0.028 * (horizontal * horizontal) + 0.032 * diagLobe),
      0.0, 0.58) * rimGain * uGlassFinish.x;

    float innerRelief = exp(-0.5 * ((depthCss - 1.8) / 1.5) * ((depthCss - 1.8) / 1.5))
      * (0.030 + 0.022 * max(0.0, -vertical)) * uGlassFinish.x;
    vec4 reliefLayer = vec4(TAB_SHADOW_COLOR * innerRelief, innerRelief);
    material = reliefLayer + material * (1.0 - innerRelief);

    float yTop = clamp(0.5 + 0.5 * rel.y / max(halfSize.y, 1.0), 0.0, 1.0);
    float domeLift = (0.014 + 0.024 * pow(max(yTop, 1e-5), 1.6)) * uGlassFinish.y${domeLiftExtra};

    float totalSheen = clamp(1.0 - (1.0 - baseSheen) * (1.0 - bevelSheen) * (1.0 - domeLift), 0.0, 0.72);
    vec3 crystalWhite = mix(vec3(1.0), vec3(0.97, 0.99, 1.0), wallVol * 0.45);
    material = vec4(crystalWhite * totalSheen, totalSheen) + material * (1.0 - totalSheen);

    float endDistance = (halfSize.x - abs(rel.x)) / pixelsPerLocalCss.x;
    float yNorm = 0.5 - 0.5 * rel.y / halfSize.y;
    float side = sideOpacity(endDistance / uRpx);
    float straight = yNorm <= TRACK_EDGE_STOPS[1].x
      ? gradientSegment(yNorm, TRACK_EDGE_STOPS[0], TRACK_EDGE_STOPS[1])
      : gradientSegment(yNorm, TRACK_EDGE_STOPS[1], TRACK_EDGE_STOPS[2]);
    float edgeWidth = uEdgeMaterial.x;
    float feather = min(0.5 / normalScale, edgeWidth * 0.5);
    float line = edgeWidth > 0.0 ? 1.0 - smoothstep(edgeWidth - feather, edgeWidth + feather, depthCss) : 0.0;
    float edgeAlpha = (1.0 - (1.0 - side * uEdgeMaterial.z) * (1.0 - straight * uEdgeMaterial.y)) * line;
    material = vec4(0.0, 0.0, 0.0, edgeAlpha) + material * (1.0 - edgeAlpha);

    material *= uGlassMix;
    interior = material + interior * (1.0 - material.a);
  }
  outColor = aa >= 0.999 ? interior : mix(composeOutsideWithShadow(frag, halfSize, rad, sd), interior, aa);
}`;
}

function makeHermiteTrack(samples, values) {
  const slopes = values.slice(1).map((value, i) =>
    (value - values[i]) / (samples[i + 1][0] - samples[i][0]));
  const tangents = values.map((_, i) => {
    const left = slopes[i - 1], right = slopes[i];
    return left * right > 0 ? 2 * left * right / (left + right) : 0;
  });
  return (i, t, span) => {
    const blend = t * t * (3 - 2 * t);
    return mix(values[i], values[i + 1], blend) +
      span * t * (1 - t) * ((1 - t) * tangents[i] - t * tangents[i + 1]);
  };
}

function createLensLift(now = defaultClock, { riseMs = 260, releaseMs = 340 } = {}) {
  let target = 0, motion = null;
  function read(time = now()) {
    if (!motion) return { value: target, velocity: 0, moving: false };
    const progress = Math.max(0, (time - motion.start) / motion.duration);
    if (progress >= 1) {
      motion = null;
      return { value: target, velocity: 0, moving: false };
    }
    let u = progress;
    for (let i = 0; i < 4; i++) {
      const x = u * (1.05 + u * (u - 1.05));
      u -= (x - progress) / (1.05 + u * (3 * u - 2.1));
    }
    const delta = target - motion.from;
    const ease = u * u * (3 - 2 * u);
    const slope = 6 * u * (1 - u) / (1.05 + u * (3 * u - 2.1));
    return {
      value: motion.from + delta * ease,
      velocity: delta * slope * 1000 / motion.duration,
      moving: true,
    };
  }
  return {
    read,
    set(held) {
      const next = held ? 1 : 0;
      const start = now(), current = read(start);
      if (next === target) return false;
      target = next;
      const distance = Math.abs(target - current.value);
      const duration = (held ? riseMs : releaseMs) * distance;
      motion = distance ? { start, from: current.value, duration } : null;
      return true;
    },
    seed(value) {
      target = Math.min(1, Math.max(0, value));
      motion = null;
    },
    reset() { target = 0; motion = null; },
  };
}

function createLensReflection(now = defaultClock, { releaseMs = 420 } = {}) {
  let motion = null;
  const ease = t => t * t * (3 - 2 * t);

  function read(time = now()) {
    if (!motion) return { value: 0, moving: false };
    const elapsed = Math.max(0, time - motion.start);
    if (elapsed >= motion.duration) {
      motion = null;
      return { value: 0, moving: false };
    }
    if (motion.attack === 0) {
      return { value: motion.from * (1 - ease(elapsed / motion.duration)), moving: true };
    }
    const rise = motion.from + (1 - motion.from) * ease(Math.min(1, elapsed / motion.attack));
    const fall = ease(Math.min(1, (motion.duration - elapsed) / motion.release));
    return { value: rise * fall, moving: elapsed < motion.attack || Number.isFinite(motion.duration) };
  }

  return {
    read,
    activate(duration = Infinity) {
      const start = now(), from = read(start).value;
      motion = { start, from, duration, attack: Math.min(90, duration / 3), release: Math.min(200, duration / 2) };
    },
    release() {
      const start = now(), from = read(start).value;
      motion = from ? { start, from, duration: releaseMs, attack: 0 } : null;
    },
    seed(value) {
      const clamped = Math.min(1, Math.max(0, value));
      motion = clamped > 0 ? { start: now(), from: clamped, duration: Infinity, attack: 1, release: 200 } : null;
    },
    reset() { motion = null; },
  };
}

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

function checkError(gl) {
  const code = gl.getError();
  if (code !== gl.NO_ERROR) throw new Error('WebGL 错误 ' + code);
}

function computeLensOptics({ width, height, scene, defaults, refHeightPx, powerDivisor }) {
  const rect = scene.geometry;
  const settings = scene.glassSettings || defaults;
  const sx = width / scene.canvasWidth;
  const sy = height / scene.canvasHeight;
  const shapeX = rect.scaleX ?? 1;
  const shapeY = rect.scaleY ?? 1;
  const shaderRectPx = [
    (rect.x + scene.padX) * sx,
    height - (rect.y + scene.padY) * sy,
    rect.width * sx / 2,
    rect.height * sy / 2,
  ].map(Math.fround);
  const transition = Math.min(1, Math.max(0, (shapeY - 1) / powerDivisor));
  const power = transition * transition * (3 - 2 * transition);
  const lift = Math.min(1, Math.max(0, scene.lift ?? 0));
  const liftOptics = lift * lift * (3 - 2 * lift);
  const edgeBevel = Math.max(refHeightPx * settings.liftedBevel / 100, 1);
  const edgeRise = Math.max(settings.edgeRise, .2);
  const edgeFall = Math.max(settings.edgeCurve, 1);
  const peakT = edgeRise / (edgeRise + edgeFall);
  const peakValue = (peakT ** edgeRise) * ((1 - peakT) ** edgeFall);
  const edgeDist = refHeightPx * settings.edgeRefraction / 100;
  const edge = {
    bevel: edgeBevel,
    dist: edgeDist,
    scale: edgeDist / Math.max(peakValue, 1e-5),
    rise: edgeRise,
    fall: edgeFall,
    sideRatio: settings.sideEdgeRatio,
  };
  const p = {
    radius: shaderRectPx[3] / shapeY,
    bevel: edgeBevel,
    dist: 0,
    fold: edgeFall,
    bend: 3,
  };
  return { sx, sy, shapeX, shapeY, shaderRectPx, refHeight: refHeightPx, power, liftOptics, edge, p, shape: foldShape(p) };
}

function applyCommonLensUniforms(gl, u, optics, scene, defaults) {
  const settings = scene.glassSettings || defaults;
  const { shapeX, shapeY, shaderRectPx, power, liftOptics, edge, p, shape } = optics;
  const [cx, cy, halfW, halfH] = shaderRectPx;
  gl.uniform4f(u.uRect, cx, cy, halfW, halfH);
  gl.uniform1f(u.uLensPower, power);
  if (u.uLiftOptics != null) gl.uniform1f(u.uLiftOptics, liftOptics);
  gl.uniform2f(u.uShapeScale, shapeX, shapeY);
  gl.uniform1f(u.uRadius, p.radius);
  gl.uniform1f(u.uBevel, p.bevel);
  gl.uniform1f(u.uDist, p.dist);
  gl.uniform1f(u.uFold, p.fold);
  gl.uniform4f(u.uFoldShape, shape.depth, shape.min, shape.span, shape.length);
  gl.uniform1f(u.uInnerScale, shape.scale);
  gl.uniform1f(u.uDisp, settings.edgeDispersion);

  const glassMix = Math.min(1, Math.max(0, scene.glassMix ?? 0));
  const reflection = scene.reflection ?? (glassMix * settings.reflection / 100);
  gl.uniform1f(u.uRim, reflection);
  gl.uniform1f(u.uGlassMix, glassMix);
  gl.uniform1f(u.uRimBlur, settings.reflectionBlur);
  gl.uniform4f(
    u.uInsetRim,
    settings.topHighlightOffset, settings.topHighlight / 100,
    settings.bottomHighlightOffset, settings.bottomHighlight / 100
  );
  gl.uniform4f(u.uRefraction, edge.scale, edge.sideRatio, edge.rise, edge.fall);
  gl.uniform4f(
    u.uEdgeMaterial,
    settings.edgeWidth,
    settings.edgeStrength / 100,
    settings.sideEdgeStrength / 100,
    settings.straightHighlight / 100
  );
  gl.uniform4f(
    u.uShadow,
    settings.shadowStrength / 100,
    settings.shadowOffset,
    settings.shadowBlur,
    settings.shadowSpread
  );
  gl.uniform2f(u.uWhiteFill, settings.idleWhiteOpacity / 100, settings.glassWhiteOpacity / 100);
  gl.uniform1f(u.uTrackContrast, settings.trackContrastBoost);
  gl.uniform3f(
    u.uGlassFinish,
    settings.bevelGlow / 100,
    settings.domeClarity / 100,
    settings.dropShadow / 100
  );
  gl.uniform1f(u.uRpx, scene.rpx);
  gl.uniform1f(u.uTint, 0);
  return { glassMix, settings };
}

function createWebglHost(node, { createLens, isValidArgs, buildKey, invokeDraw }) {
  let gl = null, lens = null, buffer = null, drawKey = null, ready = false;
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
    },
    draw(width, height, ...rest) {
      if (!ready || !gl || !isValidArgs(...rest)) return { drawn: false, ok: false, lost: Boolean(gl?.isContextLost()) };
      if (gl.isContextLost()) {
        drawKey = null;
        return { drawn: false, ok: false, lost: true };
      }
      const resized = buffer?.[0] !== width || buffer?.[1] !== height ||
        gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height;
      const key = buildKey(...rest);
      if (!resized && drawKey === key) return { drawn: false, ok: true, lost: false };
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
        lens ||= createLens(gl);
        if (lens.report().status === '失败' && !lens.report().draws) {
          throw new Error(lens.report().reason || 'Shader 初始化失败');
        }
        const drawn = invokeDraw(lens, width, height, ...rest);
        if (drawn) {
          drawKey = key;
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

module.exports = {
  defaultClock,
  CONTEXT_OPTIONS,
  TRACK_SIDE_STOPS,
  TRACK_EDGE_STOPS,
  INSET_SHADOW_COLOR,
  INSET_SHADOWS,
  mix,
  elasticValue,
  glslArgs,
  rgbGlsl,
  gradientStops,
  COMMON_LENS_GLSL,
  GLASS_SURFACE_HELPERS_GLSL,
  OUTWARD_SHIFT_GLSL,
  RGB_SHIFT_GLSL,
  glassMaterialFinishGlsl,
  makeHermiteTrack,
  createLensLift,
  createLensReflection,
  makeProgram,
  checkError,
  computeLensOptics,
  applyCommonLensUniforms,
  createWebglHost,
};
