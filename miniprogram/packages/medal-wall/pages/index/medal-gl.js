// Pure WebGL 1.0 True-3D PBR Metallic Medallion Renderer
// - Exact 96-point double-layer raised rose-gold rims + recessed enamel trough + solid side wall + procedural back
// - Flat enamel uses a solid pigment and studio reflections; the raised icon keeps the original artwork

const { buildMedalIconMesh, ARTWORK_SIZE, ICON_FIELD_RADIUS, ENAMEL_Z, ICON_HEIGHT } = require('./medal-icon-mesh');

const ENAMEL_COLORS = [
  [0.145, 0.267, 0.686], // 01 初遇萃 - Royal Blue
  [0.376, 0.608, 0.580], // 02 校园之星 - Teal
  [0.494, 0.357, 0.718], // 03 妙语连珠 - Purple
  [0.722, 0.416, 0.447], // 04 万众瞩目 - Rose Pink
  [0.784, 0.533, 0.188], // 05 持之以恒 - Amber Orange
  [0.118, 0.584, 0.412], // 06 乐于助人 - Emerald Green
  [0.325, 0.365, 0.557], // 07 交易达人 - Slate Indigo
  [0.471, 0.376, 0.114], // 08 闪耀之星 - Olive Gold
  [0.376, 0.392, 0.408], // 09 一周年 - Charcoal Silver
  [0.067, 0.180, 0.596], // 10 初露锋芒 - Deep Royal Blue
  [0.671, 0.329, 0.690], // 11 人气之星 - Orchid Purple
  [0.322, 0.584, 0.545], // 12 志趣相投 - Jade Teal
  [0.733, 0.518, 0.216], // 13 灵感无限 - Warm Amber
  [0.722, 0.298, 0.212], // 14 火遍校园 - Crimson Terracotta
  [0.314, 0.349, 0.518], // 15 慧眼识珠 - Slate Indigo
  [0.231, 0.482, 0.347], // 16 校园守护者 - Forest Emerald
  [0.067, 0.086, 0.235], // 17 夜行者 - Midnight Navy
  [0.486, 0.380, 0.106], // 18 萃不可挡 - Antique Gold
];

const CONTOUR_RADII = [
  0.8396, 0.8418, 0.8471, 0.8566, 0.8694, 0.8874, 0.9097, 0.9225,
  0.9267, 0.9150, 0.8970, 0.8704, 0.8566, 0.8450, 0.8354, 0.8301,
  0.8280, 0.8301, 0.8354, 0.8471, 0.8609, 0.8779, 0.8991, 0.9203,
  0.9288, 0.9203, 0.9012, 0.8800, 0.8619, 0.8471, 0.8386, 0.8301,
  0.8301, 0.8312, 0.8354, 0.8450, 0.8566, 0.8726, 0.8970, 0.9172,
  0.9267, 0.9257, 0.9097, 0.8896, 0.8715, 0.8588, 0.8492, 0.8439,
  0.8418, 0.8439, 0.8492, 0.8588, 0.8715, 0.8896, 0.9119, 0.9299,
  0.9363, 0.9267, 0.9044, 0.8832, 0.8683, 0.8513, 0.8428, 0.8375,
  0.8354, 0.8386, 0.8418, 0.8513, 0.8630, 0.8800, 0.9055, 0.9246,
  0.9310, 0.9225, 0.9034, 0.8800, 0.8630, 0.8492, 0.8418, 0.8375,
  0.8343, 0.8343, 0.8418, 0.8535, 0.8651, 0.8811, 0.9044, 0.9267,
  0.9363, 0.9278, 0.9097, 0.8874, 0.8694, 0.8566, 0.8471, 0.8418,
];

const VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec2 aUv;
attribute float aMat;

uniform mat4 uModel;
uniform mat4 uViewProj;
uniform mat3 uNormalMat;

varying vec3 vWorldPos;
varying vec3 vWorldNorm;
varying vec3 vWorldTan;
varying vec3 vWorldBitan;
varying vec2 vUv;
varying float vMat;
varying vec3 vLocalPos;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNorm = normalize(uNormalMat * aNorm);
  vWorldTan = normalize(uNormalMat * vec3(1.0, 0.0, 0.0));
  vWorldBitan = normalize(uNormalMat * vec3(0.0, -1.0, 0.0));
  vUv = aUv;
  vMat = aMat;
  vLocalPos = aPos;
  gl_Position = uViewProj * wp;
}
`;

const FRAG_SRC = `
precision highp float;

uniform sampler2D uFrontTex;
uniform sampler2D uIconContourTex;
uniform sampler2D uBackLogoTex;
uniform vec3 uCamPos;
uniform vec3 uEnamelColor;

varying vec3 vWorldPos;
varying vec3 vWorldNorm;
varying vec3 vWorldTan;
varying vec3 vWorldBitan;
varying vec2 vUv;
varying float vMat;
varying vec3 vLocalPos;

const float ICON_TEXEL = 1.0 / ${ARTWORK_SIZE}.0;
const vec3 KEY_LIGHT = normalize(vec3(-0.46, 0.62, 0.64));

float iconDistance(vec2 uv) {
  return (texture2D(uIconContourTex, uv).r - 0.5) * ${ICON_FIELD_RADIUS * 2}.0;
}

// High-contrast, fog-free Studio HDR Environment Map:
// Keeps straight-on reflection dark so badge colors stay 100% rich & saturated;
// sharp off-axis light strips glide across bevels & metallic surfaces as you rotate!
vec3 sampleStudioEnv(vec3 R) {
  vec3 r = normalize(R);
  vec3 env = vec3(0.014, 0.017, 0.024);

  // 1. Sharp off-axis upper-left studio light bar (38-55 deg off center -> zero white fog head-on!)
  vec3 l1 = normalize(vec3(-0.56, 0.58, 0.59));
  float s1 = pow(max(dot(r, l1), 0.0), 32.0);
  env += vec3(2.35, 2.28, 2.18) * s1;

  // 2. Crisp narrow right-side specular strip (creates liquid-metal sweep during horizontal spin)
  vec3 l2 = normalize(vec3(0.76, 0.26, 0.59));
  float s2 = pow(max(dot(r, l2), 0.0), 42.0);
  env += vec3(1.95, 2.08, 2.32) * s2;

  // 3. Warm rose-gold lower-right bounce reflector
  vec3 l3 = normalize(vec3(0.58, -0.58, 0.57));
  float s3 = pow(max(dot(r, l3), 0.0), 16.0);
  env += vec3(0.95, 0.62, 0.42) * s3;

  // 4. Cool steel-blue left rim accent
  vec3 l4 = normalize(vec3(-0.82, -0.10, 0.56));
  float s4 = pow(max(dot(r, l4), 0.0), 24.0);
  env += vec3(0.60, 0.78, 1.15) * s4;

  // 5. Crisp diagonal specular ribbon across off-axis tilt
  float ribbon = exp(-pow(dot(r, normalize(vec3(0.65, 0.68, -0.33))) * 9.5, 2.0))
               * smoothstep(-0.1, 0.75, r.z);
  env += vec3(1.15, 1.12, 1.08) * ribbon;

  return env;
}

vec3 schlickFresnel(float cosTheta, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 4.8);
}

// Preserve 100% of darks & midtones; gently compress only bright HDR peaks (> 0.90)
vec3 softCompress(vec3 c) {
  vec3 over = max(c - vec3(0.88), vec3(0.0));
  vec3 comp = vec3(0.88) + over / (vec3(1.0) + over * 2.4);
  return mix(c, comp, step(vec3(0.88), c));
}

float starSdf(vec2 p) {
  vec2 a = abs(p);
  float d1 = (a.x + a.y) - 0.27;
  float d2 = length(a - vec2(0.245, 0.245)) - 0.205;
  return max(d1, -d2);
}

void main() {
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 N = normalize(vWorldNorm);
  vec3 T = normalize(vWorldTan);
  vec3 B = normalize(vWorldBitan);

  vec3 baseSrgb = vec3(0.85);
  float metallic = 0.0;
  float roughness = 0.2;
  float ao = 1.0;

  if (vMat < 0.5) {
    // Mat 0: Pure Machined Rose-Gold Metal (double-layer rims & solid side wall)
    float microBrush = sin(vLocalPos.z * 260.0) * 0.015 + sin((vLocalPos.x + vLocalPos.y) * 90.0) * 0.006;
    baseSrgb = clamp(vec3(0.84, 0.56, 0.40) + vec3(microBrush), 0.0, 1.0);
    metallic = 0.95;
    roughness = 0.18;
    ao = mix(0.72, 1.0, smoothstep(0.044, 0.092, abs(vLocalPos.z)));
    if (abs(vLocalPos.z) < 0.066) {
      N = normalize(N + vec3(0.0, 0.0, sin(vLocalPos.z * 280.0) * 0.045));
      ao = 1.0;
    }
  } else if (vMat < 1.5) {
    // Mat 1: Recessed Colored Enamel Trough (between outer & inner rose-gold rims)
    baseSrgb = uEnamelColor;
    metallic = 0.0;
    roughness = 0.14;
    ao = mix(0.62, 0.96, smoothstep(0.043, 0.058, vLocalPos.z));
  } else if (vMat < 2.5) {
    // Mat 2: Flat enamel with the same pigment across the floor, including below the raised icon.
    baseSrgb = uEnamelColor;
    roughness = 0.27;
    float contact = 1.0 - smoothstep(0.15, 2.45, -iconDistance(vUv));
    vec2 lightUv = vec2(dot(KEY_LIGHT, T), dot(KEY_LIGHT, B));
    vec2 shadowUv = vUv + lightUv * (3.7 * ICON_TEXEL);
    float castShadow = 1.0 - smoothstep(0.5, 5.8, -iconDistance(shadowUv));
    ao = 1.0 - max(contact * 0.36, castShadow * 0.27);
  } else if (vMat < 3.5) {
    // Mat 3: Brushed Champagne-Bronze Back Plate with engraved inner hex & embossed Cui logo
    float brush = sin((vLocalPos.x + vLocalPos.y) * 180.0) * 0.016;
    baseSrgb = clamp(vec3(0.50, 0.41, 0.36) + vec3(brush), 0.0, 1.0);
    metallic = 0.88;
    roughness = 0.24;

    vec2 bp = vec2(-vLocalPos.x, vLocalPos.y);
    float hexD = max(abs(bp.x), abs(bp.x) * 0.5 + abs(bp.y) * 0.8660254);
    float ringEngrave = exp(-pow((hexD - 0.62) * 55.0, 2.0));

    // Sample smaller, deeply die-struck Cui logo with smooth rounded rolled-over edges!
    vec2 logoUv = (vUv - vec2(0.5)) * 1.52 + vec2(0.5);
    float inLogoBox = step(0.02, logoUv.x) * step(logoUv.x, 0.98) * step(0.02, logoUv.y) * step(logoUv.y, 0.98);
    float rawLogo0 = mix(0.0, texture2D(uBackLogoTex, clamp(logoUv, 0.0, 1.0)).r, inLogoBox);
    float sdf0 = (rawLogo0 - 0.502) * 2.0;

    // Project view ray into back-face UV space (+u = -T, +v = +B)
    vec2 viewUv = vec2(dot(V, -T), dot(V, B)) / max(dot(V, N), 0.32);
    vec2 maxShift = viewUv * 0.034;
    float ts = 1.0 / 80.0; // wider stride for extra-soft, silky rolled-metal fillet normals

    // Extra-smooth rolled-over cavity depth profile (wide gentle shoulder from sdf = -0.14 to +0.28)
    float hitDepth = 0.0;
    vec2 hitUv = logoUv;
    if (sdf0 > -0.16 && inLogoBox > 0.5) {
      float prevDepth = smoothstep(-0.14, 0.28, sdf0);
      hitDepth = prevDepth;
      for (int stepI = 1; stepI <= 8; stepI++) {
        float d = float(stepI) / 8.0;
        vec2 pUv = logoUv - maxShift * d;
        float s = (texture2D(uBackLogoTex, clamp(pUv, 0.0, 1.0)).r - 0.502) * 2.0;
        float surfaceD = smoothstep(-0.14, 0.28, s);
        if (d >= surfaceD) {
          float t = clamp((prevDepth - (d - 0.125)) / max(0.001, (d - (d - 0.125)) - (surfaceD - prevDepth)), 0.0, 1.0);
          hitDepth = mix(d - 0.125, d, t);
          hitUv = logoUv - maxShift * hitDepth;
          break;
        }
        prevDepth = surfaceD;
        hitDepth = d;
        hitUv = pUv;
      }
    }

    float hitSdf = mix(-1.0, (texture2D(uBackLogoTex, clamp(hitUv, 0.0, 1.0)).r - 0.502) * 2.0, inLogoBox);
    float lL = texture2D(uBackLogoTex, clamp(hitUv + vec2(-ts, 0.0), 0.0, 1.0)).r;
    float lR = texture2D(uBackLogoTex, clamp(hitUv + vec2( ts, 0.0), 0.0, 1.0)).r;
    float lU = texture2D(uBackLogoTex, clamp(hitUv + vec2(0.0, -ts), 0.0, 1.0)).r;
    float lD = texture2D(uBackLogoTex, clamp(hitUv + vec2(0.0,  ts), 0.0, 1.0)).r;
    vec2 lg = vec2(lL - lR, lU - lD);
    vec2 lgDir = lg / (length(lg) + 1e-5);

    // Wide, gentle bell-shaped fillet slope across [-0.14..+0.28] for soft rolled edges
    float filletT = clamp((hitSdf + 0.14) / 0.42, 0.0, 1.0);
    float roundedSlope = sin(filletT * 3.14159265) * smoothstep(-0.16, -0.06, hitSdf) * inLogoBox;
    float cavityMask = smoothstep(-0.10, 0.18, hitSdf) * inLogoBox;
    float outerHighlight = (1.0 - cavityMask) * smoothstep(-0.16, -0.04, hitSdf) * inLogoBox;

    N = normalize(N + (T * lgDir.x - B * lgDir.y) * (roundedSlope * 0.68));
    baseSrgb = mix(baseSrgb, vec3(0.41, 0.33, 0.29), cavityMask * 0.68);
    baseSrgb = mix(baseSrgb, vec3(0.68, 0.58, 0.50), ringEngrave * 0.30 + outerHighlight * 0.10);
    roughness = mix(roughness, 0.22, cavityMask);
    ao = (1.0 - ringEngrave * 0.22) * mix(1.0, 0.56, hitDepth) * (1.0 - roundedSlope * 0.12);
  } else if (vMat < 4.5) {
    // Mat 4: Silver side walls use the normal of the extruded outline.
    float layerFrac = clamp((vLocalPos.z - ${ENAMEL_Z.toFixed(3)}) / ${ICON_HEIGHT.toFixed(3)}, 0.0, 1.0);
    baseSrgb = vec3(0.78, 0.81, 0.86);
    metallic = 0.94;
    roughness = 0.18;
    ao = mix(0.66, 1.0, layerFrac);
  } else {
    // Mat 5: Original highlights and shadows are color on the raised face.
    baseSrgb = texture2D(uFrontTex, vUv).rgb;
    metallic = 0.78;
    float bevel = 1.0 - smoothstep(0.12, 2.65, iconDistance(vUv));
    roughness = mix(0.17, 0.21, bevel);
    if (bevel > 0.0) {
      vec2 dx = vec2(ICON_TEXEL, 0.0), dy = vec2(0.0, ICON_TEXEL);
      vec2 outward = vec2(
        iconDistance(vUv - dx) - iconDistance(vUv + dx),
        iconDistance(vUv - dy) - iconDistance(vUv + dy)
      );
      outward /= max(length(outward), 0.001);
      N = normalize(N + (T * outward.x + B * outward.y) * (0.86 * bevel));
    }
  }

  // Linear-space PBR lighting (faithful rich colors, zero white fog!)
  vec3 albedo = pow(max(baseSrgb, vec3(0.001)), vec3(2.2));
  float NdotV = max(dot(N, V), 0.001);
  vec3 R = reflect(-V, N);
  vec3 envRefl = sampleStudioEnv(R);

  // Off-axis studio spotlights so highlights glide crisply on rotation without washing out front view
  vec3 L1 = KEY_LIGHT;
  vec3 L2 = normalize(vec3(0.68, 0.24, 0.69));
  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);

  float NdotL1 = max(dot(N, L1), 0.0);
  float NdotL2 = max(dot(N, L2), 0.0);

  vec3 F0 = mix(vec3(0.035), albedo, metallic);
  vec3 F = schlickFresnel(NdotV, F0);
  vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);

  // Crisp localized specular highlights
  float sharpPow = mix(180.0, 64.0, roughness);
  float broadPow = mix(38.0, 16.0, roughness);
  float s1 = pow(max(dot(N, H1), 0.0), sharpPow) * 1.45 + pow(max(dot(N, H1), 0.0), broadPow) * 0.18;
  float s2 = pow(max(dot(N, H2), 0.0), sharpPow * 0.85) * 0.95 + pow(max(dot(N, H2), 0.0), broadPow) * 0.12;

  vec3 specColor = mix(vec3(1.0), albedo * 1.12, metallic);
  vec3 directSpec = (s1 * vec3(1.04, 1.00, 0.96) + s2 * vec3(0.92, 0.97, 1.08)) * specColor * mix(0.20, 0.92, metallic);
  vec3 iblSpec = envRefl * F * mix(0.14, 0.92, metallic);
  float rim = pow(1.0 - NdotV, 4.5) * mix(0.04, 0.22, metallic);
  vec3 rimLight = mix(vec3(0.85, 0.92, 1.0), specColor, metallic) * rim;

  vec3 colorLin;
  if (vMat > 1.5 && vMat < 2.5) {
    // Light the glaze from the flat mesh normal, independently of any shadows in the artwork.
    float lightMod = 0.87 + 0.16 * NdotL1 + 0.09 * NdotL2;
    colorLin = (albedo * lightMod + directSpec * 0.36 + iblSpec * 0.55) * ao;
  } else if (vMat >= 4.5) {
    // Lifted icon top face: preserve original artwork and metallic glint.
    float facing = 0.58 + 0.42 * pow(NdotV, 0.65);
    float lightMod = 0.86 + 0.20 * NdotL1 + 0.08 * NdotL2;
    colorLin = (albedo * facing * lightMod + directSpec * 0.72 + iblSpec * 0.52 + rimLight * 0.6) * ao;
  } else {
    // 3D double-layer rose-gold rims, enamel trough, extruded silver walls, and brushed back: full physical PBR
    vec3 diffuse = kD * albedo * (0.46 + 0.56 * NdotL1 + 0.16 * NdotL2);
    vec3 metalBase = albedo * metallic * (0.24 + 0.34 * NdotL1 + 0.14 * NdotL2);
    colorLin = (diffuse + metalBase + directSpec + iblSpec + rimLight) * ao;
  }

  colorLin = softCompress(colorLin);
  vec3 srgb = pow(clamp(colorLin, 0.0, 1.0), vec3(1.0 / 2.2));

  gl_FragColor = vec4(srgb, 1.0);
}
`;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error('Shader compile failed: ' + log);
  }
  return s;
}

function createProgram(gl) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error('Program link failed: ' + log);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return prog;
}

const N_SEG = CONTOUR_RADII.length;
const CONTOUR_X = new Float32Array(N_SEG);
const CONTOUR_Y = new Float32Array(N_SEG);
const CONTOUR_NX = new Float32Array(N_SEG);
const CONTOUR_NY = new Float32Array(N_SEG);

for (let i = 0; i < N_SEG; i++) {
  const ang = (i / N_SEG) * Math.PI * 2;
  const r = CONTOUR_RADII[i];
  CONTOUR_X[i] = Math.cos(ang) * r;
  CONTOUR_Y[i] = -Math.sin(ang) * r;
}
for (let i = 0; i < N_SEG; i++) {
  const prev = (i - 1 + N_SEG) % N_SEG;
  const next = (i + 1) % N_SEG;
  const tx = CONTOUR_X[next] - CONTOUR_X[prev];
  const ty = CONTOUR_Y[next] - CONTOUR_Y[prev];
  let ox = -ty;
  let oy = tx;
  if (ox * CONTOUR_X[i] + oy * CONTOUR_Y[i] < 0) {
    ox = -ox;
    oy = -oy;
  }
  const len = Math.hypot(ox, oy) || 1;
  CONTOUR_NX[i] = ox / len;
  CONTOUR_NY[i] = oy / len;
}

// Build complete static medallion geometry:
// - Double-layer raised rose-gold rims + sunken enamel trough + solid side wall + back plate
// - Flat central enamel floor (z = 0.046)
// - The raised icon is added per medal, using its own outline.
function buildMedallionMesh() {
  const verts = [];
  const pushV = (x, y, z, nx, ny, nz, u, v, mat) => {
    verts.push(x, y, z, nx, ny, nz, u, v, mat);
  };

  const addProfileStrip = (rings, mat) => {
    for (let k = 0; k < rings.length - 1; k++) {
      const a = rings[k];
      const b = rings[k + 1];
      for (let i = 0; i < N_SEG; i++) {
        const j = (i + 1) % N_SEG;
        const ax0 = CONTOUR_X[i] * a.r;
        const ay0 = CONTOUR_Y[i] * a.r;
        const ax1 = CONTOUR_X[j] * a.r;
        const ay1 = CONTOUR_Y[j] * a.r;
        const bx0 = CONTOUR_X[i] * b.r;
        const by0 = CONTOUR_Y[i] * b.r;
        const bx1 = CONTOUR_X[j] * b.r;
        const by1 = CONTOUR_Y[j] * b.r;

        const anx0 = CONTOUR_NX[i] * a.nr;
        const any0 = CONTOUR_NY[i] * a.nr;
        const anx1 = CONTOUR_NX[j] * a.nr;
        const any1 = CONTOUR_NY[j] * a.nr;
        const bnx0 = CONTOUR_NX[i] * b.nr;
        const bny0 = CONTOUR_NY[i] * b.nr;
        const bnx1 = CONTOUR_NX[j] * b.nr;
        const bny1 = CONTOUR_NY[j] * b.nr;

        const e1x = ax1 - ax0;
        const e1y = ay1 - ay0;
        const e2x = bx0 - ax0;
        const e2y = by0 - ay0;
        const e2z = b.z - a.z;
        const cx = e1y * e2z;
        const cy = -e1x * e2z;
        const cz = e1x * e2y - e1y * e2x;
        const avgNx = (anx0 + bnx0) * 0.5;
        const avgNy = (any0 + bny0) * 0.5;
        const avgNz = (a.nz + b.nz) * 0.5;
        const flip = (cx * avgNx + cy * avgNy + cz * avgNz) < 0;

        const ua = i / N_SEG;
        const ub = (i + 1) / N_SEG;

        if (!flip) {
          pushV(ax0, ay0, a.z, anx0, any0, a.nz, ua, 0, mat);
          pushV(ax1, ay1, a.z, anx1, any1, a.nz, ub, 0, mat);
          pushV(bx0, by0, b.z, bnx0, bny0, b.nz, ua, 1, mat);
          pushV(ax1, ay1, a.z, anx1, any1, a.nz, ub, 0, mat);
          pushV(bx1, by1, b.z, bnx1, bny1, b.nz, ub, 1, mat);
          pushV(bx0, by0, b.z, bnx0, bny0, b.nz, ua, 1, mat);
        } else {
          pushV(ax0, ay0, a.z, anx0, any0, a.nz, ua, 0, mat);
          pushV(bx0, by0, b.z, bnx0, bny0, b.nz, ua, 1, mat);
          pushV(ax1, ay1, a.z, anx1, any1, a.nz, ub, 0, mat);
          pushV(ax1, ay1, a.z, anx1, any1, a.nz, ub, 0, mat);
          pushV(bx0, by0, b.z, bnx0, bny0, b.nz, ua, 1, mat);
          pushV(bx1, by1, b.z, bnx1, bny1, b.nz, ub, 1, mat);
        }
      }
    }
  };

  // 1. Solid machined rose-gold side wall
  addProfileStrip([
    { r: 1.000, z: 0.068, nr: 1.0, nz: 0.0 },
    { r: 1.000, z: -0.068, nr: 1.0, nz: 0.0 },
  ], 0);

  // 2. Front OUTER raised rose-gold bezel (z = +0.128)
  addProfileStrip([
    { r: 1.000, z: 0.068, nr: 0.82, nz: 0.57 },
    { r: 0.972, z: 0.118, nr: 0.45, nz: 0.89 },
    { r: 0.944, z: 0.128, nr: 0.00, nz: 1.00 },
    { r: 0.916, z: 0.124, nr: -0.35, nz: 0.94 },
    { r: 0.884, z: 0.056, nr: -0.84, nz: 0.54 },
  ], 0);

  // 3. Recessed Colored Enamel Trough between outer & inner rims (z = +0.044)
  addProfileStrip([
    { r: 0.884, z: 0.056, nr: -0.30, nz: 0.95 },
    { r: 0.854, z: 0.044, nr: 0.00, nz: 1.00 },
    { r: 0.824, z: 0.056, nr: 0.30, nz: 0.95 },
  ], 1);

  // 4. Front INNER raised rose-gold ring (z = +0.108)
  addProfileStrip([
    { r: 0.824, z: 0.056, nr: 0.84, nz: 0.54 },
    { r: 0.802, z: 0.104, nr: 0.38, nz: 0.92 },
    { r: 0.782, z: 0.108, nr: 0.00, nz: 1.00 },
    { r: 0.762, z: 0.104, nr: -0.38, nz: 0.92 },
    { r: 0.738, z: 0.046, nr: -0.84, nz: 0.54 },
  ], 0);

  // 5. Central plate floor (z = +0.046, mat = 2)
  for (let i = 0; i < N_SEG; i++) {
    const j = (i + 1) % N_SEG;
    const x0 = CONTOUR_X[i] * 0.742;
    const y0 = CONTOUR_Y[i] * 0.742;
    const x1 = CONTOUR_X[j] * 0.742;
    const y1 = CONTOUR_Y[j] * 0.742;
    pushV(0, 0, 0.046, 0, 0, 1, 0.5, 0.5, 2);
    pushV(x1, y1, 0.046, 0, 0, 1, 0.5 + x1 * 0.5, 0.5 - y1 * 0.5, 2);
    pushV(x0, y0, 0.046, 0, 0, 1, 0.5 + x0 * 0.5, 0.5 - y0 * 0.5, 2);
  }

  // 6. Back raised rose-gold bezel + brushed bronze-gold back plate
  addProfileStrip([
    { r: 1.000, z: -0.068, nr: 0.82, nz: -0.57 },
    { r: 0.968, z: -0.106, nr: 0.38, nz: -0.92 },
    { r: 0.922, z: -0.108, nr: 0.00, nz: -1.00 },
    { r: 0.884, z: -0.072, nr: -0.78, nz: -0.62 },
  ], 0);

  for (let i = 0; i < N_SEG; i++) {
    const j = (i + 1) % N_SEG;
    const x0 = CONTOUR_X[i] * 0.884;
    const y0 = CONTOUR_Y[i] * 0.884;
    const x1 = CONTOUR_X[j] * 0.884;
    const y1 = CONTOUR_Y[j] * 0.884;
    pushV(0, 0, -0.072, 0, 0, -1, 0.5, 0.5, 3);
    pushV(x0, y0, -0.072, 0, 0, -1, 0.5 - x0 * 0.5, 0.5 - y0 * 0.5, 3);
    pushV(x1, y1, -0.072, 0, 0, -1, 0.5 - x1 * 0.5, 0.5 - y1 * 0.5, 3);
  }

  return new Float32Array(verts);
}

function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function mat4Model(tx, ty, scale, rotX, rotY) {
  const cx = Math.cos(rotX);
  const sx = Math.sin(rotX);
  const cy = Math.cos(rotY);
  const sy = Math.sin(rotY);
  const r00 = cy;
  const r01 = sx * sy;
  const r02 = -cx * sy;
  const r10 = 0;
  const r11 = cx;
  const r12 = sx;
  const r20 = sy;
  const r21 = -sx * cy;
  const r22 = cx * cy;

  return {
    model: new Float32Array([
      r00 * scale, r01 * scale, r02 * scale, 0,
      r10 * scale, r11 * scale, r12 * scale, 0,
      r20 * scale, r21 * scale, r22 * scale, 0,
      tx, ty, 0, 1,
    ]),
    normalMat: new Float32Array([
      r00, r01, r02,
      r10, r11, r12,
      r20, r21, r22,
    ]),
    lightLocal: [
      r00 * -0.46 + r01 * 0.62 + r02 * 0.64,
      r10 * -0.46 + r11 * 0.62 + r12 * 0.64,
      r20 * -0.46 + r21 * 0.62 + r22 * 0.64,
    ],
  };
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

class MedalGLRenderer {
  constructor(canvas, width, height, dpr) {
    this.canvas = canvas;
    this.cssWidth = width;
    this.cssHeight = height;
    this.dpr = Math.min(dpr || 2, 3);
    canvas.width = Math.round(width * this.dpr);
    canvas.height = Math.round(height * this.dpr);

    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      depth: true,
      premultipliedAlpha: true,
    });
    if (!gl) throw new Error('WebGL context unavailable');
    this.gl = gl;

    this.program = createProgram(gl);
    gl.useProgram(this.program);

    this.baseMesh = buildMedallionMesh();
    this.vertexCount = 0;
    this.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);

    const stride = 9 * 4;
    const locPos = gl.getAttribLocation(this.program, 'aPos');
    const locNorm = gl.getAttribLocation(this.program, 'aNorm');
    const locUv = gl.getAttribLocation(this.program, 'aUv');
    const locMat = gl.getAttribLocation(this.program, 'aMat');

    gl.enableVertexAttribArray(locPos);
    gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(locNorm);
    gl.vertexAttribPointer(locNorm, 3, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(locUv);
    gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, stride, 6 * 4);
    gl.enableVertexAttribArray(locMat);
    gl.vertexAttribPointer(locMat, 1, gl.FLOAT, false, stride, 8 * 4);

    this.uModel = gl.getUniformLocation(this.program, 'uModel');
    this.uViewProj = gl.getUniformLocation(this.program, 'uViewProj');
    this.uNormalMat = gl.getUniformLocation(this.program, 'uNormalMat');
    this.uCamPos = gl.getUniformLocation(this.program, 'uCamPos');
    this.uFrontTex = gl.getUniformLocation(this.program, 'uFrontTex');
    this.uIconContourTex = gl.getUniformLocation(this.program, 'uIconContourTex');
    this.uBackLogoTex = gl.getUniformLocation(this.program, 'uBackLogoTex');
    this.uEnamelColor = gl.getUniformLocation(this.program, 'uEnamelColor');

    gl.uniform1i(this.uFrontTex, 0);
    gl.uniform1i(this.uIconContourTex, 1);
    gl.uniform1i(this.uBackLogoTex, 2);

    this.fov = (34 * Math.PI) / 180;
    this.camZ = 4.4;
    const aspect = width / height;
    const proj = mat4Perspective(this.fov, aspect, 0.2, 20.0);
    const view = new Float32Array([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, -this.camZ, 1,
    ]);
    this.viewProj = mat4Multiply(proj, view);
    gl.uniformMatrix4fv(this.uViewProj, false, this.viewProj);
    gl.uniform3f(this.uCamPos, 0, 0, this.camZ);

    this.worldHeight = 2 * Math.tan(this.fov / 2) * this.camZ;
    this.worldWidth = this.worldHeight * aspect;
    this.targetScale = (this.worldWidth * 0.58) * 0.5;
    this.centerY = this.worldHeight * 0.07;

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.clearColor(0, 0, 0, 0);

    this.frontTex = this.createEmptyTex();
    this.iconContourTex = this.createEmptyTex();
    this.backLogoTex = this.createEmptyTex();
    this.frontReady = false;
    this.enamelColor = ENAMEL_COLORS[0];

    this.loadTexture('/packages/medal-wall/images/back_logo_sdf.png', this.backLogoTex);

    this.state = {
      mode: 'idle',
      tx: 0,
      ty: this.centerY,
      scale: this.targetScale,
      rotX: 0,
      rotY: 0,
      velY: 0,
      dragging: false,
      animStart: 0,
      animDuration: 780,
      from: null,
      to: null,
      onCloseDone: null,
    };

    this.rafId = null;
    this.destroyed = false;
    this.lastFrameTime = 0;
  }

  createEmptyTex() {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(
      gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0,
      gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255])
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  loadTexture(src, tex, onReady) {
    const img = this.canvas.createImage();
    img.onload = () => {
      if (this.destroyed) return;
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (onReady) onReady();
    };
    img.src = src;
  }

  screenToWorld(pxX, pxY, pxDiameter) {
    const nx = pxX / this.cssWidth - 0.5;
    const ny = 0.5 - pxY / this.cssHeight;
    const wx = nx * this.worldWidth;
    const wy = ny * this.worldHeight;
    const wRadius = (pxDiameter / this.cssWidth) * this.worldWidth * 0.5;
    return { x: wx, y: wy, scale: wRadius };
  }

  open(medalId, medalIndex, originRect) {
    this.frontReady = false;
    this.enamelColor = ENAMEL_COLORS[medalIndex] || ENAMEL_COLORS[0];

    const { vertices, contourField } = buildMedalIconMesh(medalId);
    const mesh = new Float32Array(this.baseMesh.length + vertices.length);
    mesh.set(this.baseMesh);
    mesh.set(vertices, this.baseMesh.length);
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
    this.vertexCount = mesh.length / 9;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.iconContourTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, ARTWORK_SIZE, ARTWORK_SIZE, 0,
      gl.LUMINANCE, gl.UNSIGNED_BYTE, contourField);

    const start = originRect
      ? this.screenToWorld(
        originRect.left + originRect.width / 2,
        originRect.top + originRect.height / 2,
        originRect.width
      )
      : { x: 0, y: this.centerY, scale: this.targetScale * 0.4 };

    this.originWorld = start;
    const s = this.state;
    s.mode = 'opening';
    s.dragging = false;
    s.velY = 0;
    s.from = { tx: start.x, ty: start.y, scale: start.scale, rotX: 0, rotY: 0 };
    s.to = { tx: 0, ty: this.centerY, scale: this.targetScale, rotX: 0, rotY: Math.PI * 2 };
    s.tx = start.x;
    s.ty = start.y;
    s.scale = start.scale;
    s.rotX = 0;
    s.rotY = 0;
    s.animStart = Date.now();
    s.animDuration = 1080;
    s.onCloseDone = null;

    this.loadTexture(`/packages/medal-wall/images/${medalId}.png`, this.frontTex, () => {
      this.frontReady = true;
    });
    this.startLoop();
  }

  close(onDone) {
    const s = this.state;
    const origin = this.originWorld || { x: 0, y: this.centerY, scale: this.targetScale * 0.4 };
    const landY = Math.round(s.rotY / (Math.PI * 2)) * (Math.PI * 2);
    s.mode = 'closing';
    s.dragging = false;
    s.velY = 0;
    s.from = { tx: s.tx, ty: s.ty, scale: s.scale, rotX: s.rotX, rotY: s.rotY };
    s.to = { tx: origin.x, ty: origin.y, scale: origin.scale, rotX: 0, rotY: landY };
    s.animStart = Date.now();
    s.animDuration = 620;
    s.onCloseDone = onDone;
    this.startLoop();
  }

  startDrag() {
    const s = this.state;
    if (s.mode === 'closing' || s.mode === 'idle') return;
    s.mode = 'interactive';
    s.tx = 0;
    s.ty = this.centerY;
    s.scale = this.targetScale;
    s.dragging = true;
    s.velY = 0;
  }

  dragBy(dx, dy, dtMs) {
    const s = this.state;
    if (!s.dragging) return;
    const dRotY = dx * 0.0125;
    const dRotX = -dy * 0.0062;
    s.rotY += dRotY;
    s.rotX = Math.max(-0.56, Math.min(0.56, s.rotX + dRotX));
    const instVel = dRotY / Math.max(8, dtMs);
    s.velY = s.velY * 0.35 + instVel * 0.65;
  }

  endDrag() {
    const s = this.state;
    if (!s.dragging) return;
    s.dragging = false;
    s.velY = Math.max(-0.028, Math.min(0.028, s.velY));
  }

  startLoop() {
    if (this.rafId || this.destroyed) return;
    this.lastFrameTime = Date.now();
    const tick = () => {
      if (this.destroyed) return;
      this.rafId = null;
      const now = Date.now();
      const dt = Math.min(48, Math.max(4, now - this.lastFrameTime));
      this.lastFrameTime = now;

      this.update(now, dt);
      this.render();

      if (this.state.mode !== 'idle') {
        this.rafId = this.canvas.requestAnimationFrame(tick);
      }
    };
    this.rafId = this.canvas.requestAnimationFrame(tick);
  }

  update(now, dt) {
    const s = this.state;
    if (s.mode === 'opening') {
      const t = Math.min(1, (now - s.animStart) / s.animDuration);
      const e = easeOutCubic(t);
      s.tx = s.from.tx + (s.to.tx - s.from.tx) * e;
      s.ty = s.from.ty + (s.to.ty - s.from.ty) * e;
      s.scale = s.from.scale + (s.to.scale - s.from.scale) * e;
      s.rotX = 0;
      s.rotY = s.from.rotY + (s.to.rotY - s.from.rotY) * e;
      if (t >= 1) s.mode = 'interactive';
    } else if (s.mode === 'closing') {
      const t = Math.min(1, (now - s.animStart) / s.animDuration);
      const e = easeInOutCubic(t);
      s.tx = s.from.tx + (s.to.tx - s.from.tx) * e;
      s.ty = s.from.ty + (s.to.ty - s.from.ty) * e;
      s.scale = s.from.scale + (s.to.scale - s.from.scale) * e;
      s.rotX = s.from.rotX + (s.to.rotX - s.from.rotX) * e;
      s.rotY = s.from.rotY + (s.to.rotY - s.from.rotY) * e;
      if (t >= 1) {
        s.mode = 'idle';
        const cb = s.onCloseDone;
        s.onCloseDone = null;
        if (cb) cb();
      }
    } else if (s.mode === 'interactive' && !s.dragging) {
      if (Math.abs(s.velY) > 0.00004) {
        s.rotY += s.velY * dt;
        s.velY *= Math.pow(0.925, dt / 16.67);
      } else {
        s.velY = 0;
        const modPi = ((s.rotY % Math.PI) + Math.PI) % Math.PI;
        if (modPi > 1.08 && modPi < Math.PI - 1.08) {
          const target = modPi < Math.PI / 2 ? s.rotY - modPi : s.rotY + (Math.PI - modPi);
          s.rotY += (target - s.rotY) * Math.min(1, dt * 0.009);
        }
      }
      if (Math.abs(s.rotX) > 0.001) {
        s.rotX *= Math.pow(0.86, dt / 16.67);
      } else {
        s.rotX = 0;
      }
    }
  }

  render() {
    const gl = this.gl;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (this.state.mode === 'idle' || !this.frontReady) return;

    const s = this.state;
    const { model, normalMat } = mat4Model(s.tx, s.ty, s.scale, s.rotX, s.rotY);

    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.uModel, false, model);
    gl.uniformMatrix3fv(this.uNormalMat, false, normalMat);
    gl.uniform3f(this.uEnamelColor, this.enamelColor[0], this.enamelColor[1], this.enamelColor[2]);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.frontTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.iconContourTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.backLogoTex);

    gl.drawArrays(gl.TRIANGLES, 0, this.vertexCount);
  }

  destroy() {
    this.destroyed = true;
    if (this.rafId && this.canvas && this.canvas.cancelAnimationFrame) {
      this.canvas.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    const gl = this.gl;
    if (gl) {
      if (this.frontTex) gl.deleteTexture(this.frontTex);
      if (this.iconContourTex) gl.deleteTexture(this.iconContourTex);
      if (this.backLogoTex) gl.deleteTexture(this.backLogoTex);
      if (this.vbo) gl.deleteBuffer(this.vbo);
      if (this.program) gl.deleteProgram(this.program);
    }
  }
}

module.exports = { MedalGLRenderer };
