// Imported from TiHxdvt/liquid-glass-webgl. Shader and foldShape are kept verbatim.
// SPDX-License-Identifier: MIT. See LICENSE-liquid-glass-webgl.txt.

const VERT = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const GLASS_FRAG = `#version 300 es
precision highp float;

uniform sampler2D uBg;
uniform vec2 uRes;
uniform vec4 uRect;        // 中心 xy + 半宽高（设备像素）
uniform float uRadius;
uniform float uBevel;      // 边缘环宽 px（折叠位移场的作用范围）
uniform float uDist;       // 采样距离 px：边缘最大位移——玻璃拖入色块时「异色被拉进来」的那段距离
uniform float uFold;       // 倒像陡度：位移衰减幂次，>1 时场内出现对折点（倒像）
uniform vec4 uFoldShape;   // 折线深度、极小采样深度、外臂半轴、内臂弯曲长度
uniform float uInnerScale; // 软弯倍率的倒数
uniform float uDisp;       // 色散
uniform float uRim;        // 边缘反光强度
uniform float uTint;       // 玻色：0=纯透明，+1=浅色模式透过率，−1=深色模式透过率（绝对值=强度）
uniform float uEnvProj;    // 环境投影（0/1）：快靠近的元素投影到玻璃上，默认关
uniform float uPremult;    // 合成模式：1=预乘混合（单目标叠画多块玻璃），0=不透明写（逐层合成）
uniform vec4 uSoftRect;    // 磨砂纹理在绘制缓冲中的原点和尺寸
uniform sampler2D uSoft;   // 预模糊纹（分离高斯，见 BLUR_FRAG）——磨砂的唯一采样源
// 轮廓与折射颜色显式读取基级。scissor 边界的导数可能令隐式 LOD 跳到粗 mip，产生红黑接缝。

out vec4 outColor;

const float R0 = 0.04;     // ((η−1)/(η+1))² 正入射反射率

// 旋转网格超采样（RGSS）4 点：像素足迹的覆盖率采样位置（±0.375/±0.125）
const vec2 RGSS[4] = vec2[4](
  vec2(-0.125, -0.375), vec2(0.375, -0.125),
  vec2(-0.375, 0.125), vec2(0.125, 0.375));

float sdRoundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0))) - r;
}

// 直边和圆弧使用解析法线；在中轴、切点和小半径处保留 1.2px 中心差分的过渡。
vec2 rectNormal(vec2 p, vec2 b, float r) {
  const float e = 0.6;
  vec2 q = abs(p) - b + r;
  vec2 n;
  if (q.y < -e && q.x > q.y + 2.0 * e && abs(p.x) > e) {
    n = vec2(sign(p.x), 0.0);
  } else if (q.x < -e && q.y > q.x + 2.0 * e && abs(p.y) > e) {
    n = vec2(0.0, sign(p.y));
  } else if (min(q.x, q.y) > e && dot(q, q) > 64.0 && min(abs(p.x), abs(p.y)) > e) {
    n = normalize(q) * sign(p);
  } else {
    n = vec2(
      sdRoundRect(p + vec2(e, 0), b, r) - sdRoundRect(p - vec2(e, 0), b, r),
      sdRoundRect(p + vec2(0, e), b, r) - sdRoundRect(p - vec2(0, e), b, r)) / (2.0 * e);
  }
  return normalize(n + vec2(1e-6 / (2.0 * e)));
}

vec3 sampleSoft(vec2 pixel) {
  return textureLod(uSoft, (pixel - uSoftRect.xy) / uSoftRect.zw, 0.0).rgb;
}

// 彩度向亮度两侧不对称扩张——玻色两模式共用的第二步骨架（系数是各自
// 透过率表的响应，见下方标定表）
vec3 chromaExpand(vec3 c, float hi, float lo) {
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  vec3 dev = c - vec3(lum);
  return vec3(lum) + dev * mix(vec3(lo), vec3(hi), step(0.0, dev));
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 rel = frag - uRect.xy;
  float rad = min(uRadius, min(uRect.z, uRect.w) - 1.0);
  float sd = sdRoundRect(rel, uRect.zw, rad);

  // ±0.5 设备像素形成轮廓覆盖带；体外提前退出以避免轮廓指数溢出。
  const float fth = 0.5;
  if (sd > fth) {
    // 预乘模式：底上已有画面（下层玻璃/背景），体外无增量可加
    outColor = uPremult > 0.5 ? vec4(0.0) : vec4(textureLod(uBg, frag / uRes, 0.0).rgb, 1.0);
    return;
  }

  // 方向场取加宽圆角的梯度（radDir = rad + 环宽）——只消角部中轴的梯度折痕，
  // 不参与轮廓形状。注意：倒像场深度必须取**真实边缘 SDF**——它的等深轮廓是
  // 可见边缘的精确内缩（角圆心恒同一点），与边缘永远同心；若用加宽 SDF 的
  // 深度，轮廓圆心随 radDir 漂移、且先于真实半径触钳，大圆角下调到 60-80
  // 会出现边缘折线、形状冻结。
  float radDir = min(rad + uBevel, min(uRect.z, uRect.w) - 0.5);
  vec2 n2d = rectNormal(rel, uRect.zw, radDir);
  vec2 inward = -n2d;

  float depth = -sd;                    // 真实入侵深度 px（轮廓 = 边缘同心内缩）
  float B = max(uBevel, 1.0);
  float t = clamp(depth / B, 0.0, 1.0);

  // ── 对折位移场（核心机制）──
  // 显示深度 x → 采样深度 s(x) = x + 位移。位移外缘最大（= 采样距离）、
  // 向内归零。衰减够陡时 s 在环内出现极小值（对折点）：外侧半环倒序成像
  //（倒像），对折点处条纹折返。折返顶点是二次曲率拱（曲率缩放，见下），
  // 条纹在对折线两侧弯出缓 U。注意：倒像陡度 ≤1 或 采样距离×陡度 ≤ 环宽
  // 时对折点消失，退化为纯单调映射。
  // 折射几何与磨砂解耦：对折线固定于环深 d0，不随磨砂变化。磨砂是散射，
  // 均匀作用于折射后的画面；细纹理在高磨砂下的残影来自压缩区欠采样，
  // 由源头低通消除，不修改折射场。
  float fold = uFold;
  // 端点软化 w²/(w+ε)：裸幂 (1−t)^fold 在环内界 (t=1) 处二阶导发散
  //（fold<2 时），界面留下可见接缝；w≫ε 处与 w 几乎一致，w→0 时 ~w²，
  // 整场以 C² 接入平面玻璃区。ε 取亚像素。
  float eps = 0.004;
  float w = max(1.0 - t, 0.0);
  float wr = w * w / (w + eps);
  float sRaw = depth + uDist * pow(wr, fold);
  // d(wr)/dw = w(w+2ε)/(w+ε)² —— 顺手带上，斜率解析可读
  float wrSlope = w * (w + 2.0 * eps) / ((w + eps) * (w + eps));
  float sRawPrime = 1.0 - uDist * fold * pow(max(wr, 1e-5), fold - 1.0) * wrSlope / B;

  // 外侧四分之一椭圆由边界位移和折点深度确定，内外两臂在极小值处切向连续。
  float d0 = uFoldShape.x;
  float sMin = uFoldShape.y;
  float V = uFoldShape.z;
  float du0 = max(d0, 1e-3);
  float ue = clamp((d0 - depth) / du0, 0.0, 1.0);
  float ue2 = min(ue * ue, 0.999);
  float sOuter = sMin + V * (1.0 - sqrt(1.0 - ue2));
  float sOuterPrime = -V * ue / (du0 * sqrt(1.0 - ue2));   // 负：外侧倒序

  // 内侧曲率缩放保留折点的二次项，远离折点时 tanh 平滑趋向原始映射。
  float a = uInnerScale;
  float bend = uFoldShape.w;
  float x = sRaw - sMin;
  float ug = x / bend;
  float th = tanh(ug);
  float sInner = sMin + x * (a + (1.0 - a) * th);
  float soften = a + (1.0 - a) * (th + ug * (1.0 - th * th));
  float sInnerPrime = sRawPrime * soften;

  // 外侧用椭圆弧、内侧用曲率缩放——顶点处两侧都是水平切线，C¹ 会师
  float sMap = depth < d0 ? sOuter : sInner;
  float sPrime = depth < d0 ? sOuterPrime : sInnerPrime;
  float shift = sMap - depth;

  // 沿同一法向分离 RGB 采样点，蓝通道的位移最大。
  float disp = uDisp * 0.02;
  vec2 spR = frag + inward * shift * (1.0 - disp);
  vec2 spG = frag + inward * shift;
  vec2 spB = frag + inward * shift * (1.0 + disp);

  // 玻璃下磨砂：σ=blur px 的预模糊纹（分离高斯，见 BLUR_FRAG），均匀作用于
  // 折射后的画面（散射无方向性），全程线性、无档位切换。不做放大区锐化
  // 补偿：放大导致的模糊是成像物理（对折线附近应更模糊），补偿会使该区域
  // 保留过强局部对比。
  // 位移重采样锯齿的成因是相邻像素源侧采样点相隔 |s′| px，属欠采样。
  // 对策是按采样足迹做覆盖率超采样而非以模糊近似抗锯齿：每个像素的足迹
  //（源侧被 |s′| 拉伸的矩形）用 RGSS 4 点旋转网格取样，等价盒式超采样，
  // 曲线边缘无阶梯。|s′−1| 较小的平坦区退化为单次采样。
  float fp = clamp(sPrime, -6.0, 6.0);   // 足迹拉伸（极值钳幅，外缘交轮廓光管）
  bool split = uDisp >= 0.001;           // 色散开=三通道分采样；关=同点一次取样
  vec3 col;
  if (abs(fp - 1.0) > 0.2) {
    col = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      vec2 d = RGSS[i];
      // 显示偏移 d → 源侧偏移：切向 1:1，法向按 s′ 拉伸（足迹形状）
      vec2 off = d + inward * ((fp - 1.0) * dot(d, inward));
      col += split
        ? vec3(sampleSoft(spR + off).r,
               sampleSoft(spG + off).g,
               sampleSoft(spB + off).b)
        : sampleSoft(spG + off);
    }
    col *= 0.25;
  } else {
    col = split
      ? vec3(sampleSoft(spR).r,
             sampleSoft(spG).g,
             sampleSoft(spB).b)
      : sampleSoft(spG);
  }

  // 玻色透过率（玻璃自色）。uTint：0 纯透明，+1 浅色模式，−1 深色模式；绝对值是强度。
  // 浅色（标定表）：白 254→228、黑 0→38、红(242,51,61)→(255,33,45)、
  //   绿(49,229,115)→(0,227,80)。两步：①灰阶响应 0.748·c+38/255（压高提低）；
  //   ②彩度向亮度两侧不对称扩张——亮侧 ×1.36、暗侧 ×2.09（彩底更鲜、暗通道下沉）。
  // 深色（同法标定）：白 255→176、中灰 115→99、黑 0→12、红(217,34,41)→(229,0,23)、
  //   绿(49,229,115)→(0,182,58)。两步：①灰阶幂调 0.047+0.643·c^0.8（压高更狠、
  //   黑位微提，白/中灰/黑三点定线）；②彩度扩张——亮侧 ×1.8、暗侧 ×2.25
  //（彩度两色取残差平衡；灰阶三点全中，彩色 ±10 上下）。
  // 注意：系数是玻璃的光学响应，改任一系数即偏离上面的透过率表。
  vec3 tinted = uTint >= 0.0
    ? chromaExpand(col * 0.748 + vec3(38.0 / 255.0), 1.36, 2.09)
    : chromaExpand(vec3(0.047) + pow(max(col, vec3(0.0)), vec3(0.8)) * 0.643, 1.8, 2.25);
  col = mix(col, tinted, clamp(abs(uTint), 0.0, 1.0));

  if (uRim != 0.0) {
    vec3 sheen = vec3(0.25);
    if (uEnvProj != 0.0) {
      float lod = 1.5 + log2(max(float(textureSize(uBg, 0).x) / uRes.x, 1e-3));
      sheen += textureLod(uBg, (frag + n2d * (uBevel + 12.0)) / uRes, lod).rgb * uEnvProj;
    }
    float win = exp(-2.0 * max(depth, 0.0) / 11.0);
    float rimLine = exp(-max(depth, 0.0) / 1.6);
    float slope = abs(sPrime);
    float fres = R0 + (1.0 - R0) * pow(1.0 - 1.0 / sqrt(1.0 + slope * slope), 5.0);
    col += sheen * (fres * uRim * 0.85) * win;
    col += mix(sheen, vec3(1.0), 0.5) * rimLine * uRim * 0.5 * win;
    col += sheen * exp(-abs(sPrime) * 14.0) * uRim * 0.4;
  }

  // 方向性轮廓使用真实半径；折射的加宽半径会改变角部亮边的方向。
  vec2 nRim = rectNormal(rel, uRect.zw, rad);
  float maskB = atan(abs(nRim.x), abs(nRim.y)) / 1.5708;
  float maskW = 1.0 - maskB;
  float edgeLift = exp(-max(depth, 0.0) / 1.0);
  col += (1.0 - col) * edgeLift * maskW * 0.85;      // 白缘
  col *= 1.0 - edgeLift * maskB * 0.40;              // 黑缘

  float aa = 1.0 - smoothstep(-fth, fth, sd);
  if (uPremult > 0.5) {
    // 预乘 over：玻璃体不透明（aa→1 时 alpha=1），轮廓过渡带按覆盖度渐变
    outColor = vec4(col * aa, aa);
  } else {
    outColor = vec4(mix(textureLod(uBg, frag / uRes, 0.0).rgb, col, aa), 1.0);
  }
}`;

function foldShape(p) {
  const bevel = Math.max(p.bevel, 1);
  const fold = Math.max(p.fold, 1);
  const exponent = Math.max(fold - 1, 0.001);
  const k = Math.min(10, Math.max(1, p.bend));
  const ratio = Math.min(1, bevel / Math.max(p.dist * fold, 0.001));
  const t0 = 1 - Math.pow(ratio, 1 / exponent);
  const depth = t0 * bevel;
  const min = depth + p.dist * Math.pow(1 - t0, fold);
  return { depth, min, span: Math.max(p.dist - min, 0.5),
    length: Math.max(bevel * (1 - t0) * k / exponent, 0.5), scale: 1 / k };
}

module.exports = { VERT, GLASS_FRAG, foldShape };
