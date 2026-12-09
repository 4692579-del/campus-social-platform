const ACCENT_COLOR = '#4775fa';
const TRACK_COLOR = '#dfe3ea';
const CHECK_COLOR = '#ffffff';
const TAU = Math.PI * 2;
const AVATAR_DIAMETER_RPX = 88;

const PHASE_TIMINGS = {
  fillDuration: 260,
  orbitDuration: 960,
  mergeDuration: 520,
  solidDuration: 420,
  checkDuration: 440,
};

function getTotalDuration({ fillLastSegment = true } = {}) {
  return (
    (fillLastSegment ? PHASE_TIMINGS.fillDuration : 0) +
    PHASE_TIMINGS.orbitDuration +
    PHASE_TIMINGS.mergeDuration +
    PHASE_TIMINGS.solidDuration +
    PHASE_TIMINGS.checkDuration
  );
}

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeOutCubic(t) {
  const x = 1 - clamp(t);
  return 1 - x * x * x;
}

function easeInOutCubic(t) {
  const x = clamp(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeInOutQuad(t) {
  const x = clamp(t);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

// 按手绘路径构建顶部 C1 连续纯顺时针轨道（全程无折角）：
// 1) 顶部水平进度条（x0 -> x1, y = yBar，方向向右）
// 2) 右端 180° 顺时针半圆（圆心 (x1, yBar + r)，半径 r，从顶部 -π/2 绕到底部 +π/2）
// 3) 底部水平折返段（x1 -> cx, y = yBar + 2r，方向向左）
// 4) 顶部居中目标圆（圆心 (cx, yBar + r)，半径 r，从底部 6 点钟 +π/2 切入继续顺时针绕圆）
function buildMorphTrack(layout, ringRadius) {
  const { segments, target } = layout;
  const x0 = segments[0].left;
  const x1 = segments[segments.length - 1].right;
  const yBar = segments[0].y;
  const barLength = Math.max(1, x1 - x0);
  const r = Math.max(8, ringRadius || target.radius);
  const cx = target.cx;
  const cy = yBar + r;

  const semiLength = Math.PI * r;
  const returnLength = Math.max(0, x1 - cx);
  const semiEndS = barLength + semiLength;
  const circleStartS = semiEndS + returnLength;
  const circumference = TAU * r;

  function samplePoint(s) {
    if (s <= barLength) {
      return { x: x0 + s, y: yBar };
    }
    if (s <= semiEndS) {
      const ds = s - barLength;
      const angle = -Math.PI / 2 + ds / r;
      return {
        x: x1 + r * Math.cos(angle),
        y: cy + r * Math.sin(angle),
      };
    }
    if (s <= circleStartS) {
      const ds = s - semiEndS;
      return {
        x: x1 - ds,
        y: cy + r,
      };
    }
    const ds = s - circleStartS;
    const angle = Math.PI / 2 + ds / r;
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  }

  return {
    x0,
    x1,
    yBar,
    barLength,
    semiLength,
    returnLength,
    semiEndS,
    circleStartS,
    circumference,
    ringRadius: r,
    radius: target.radius,
    cx,
    cy,
    samplePoint,
  };
}

function drawTrackInterval(ctx, track, sStart, sEnd, strokeWidth, color) {
  if (sEnd <= sStart) return;
  const length = sEnd - sStart;
  const samples = Math.max(8, Math.ceil(length / 2));

  ctx.save();
  ctx.beginPath();
  for (let i = 0; i <= samples; i++) {
    const s = sStart + (length * i) / samples;
    const pt = track.samplePoint(s);
    if (i === 0) ctx.moveTo(pt.x, pt.y);
    else ctx.lineTo(pt.x, pt.y);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

// 严格匹配用户提供图标的圆头白色对勾比例（左短臂 45° 向下、右长臂 45° 向上，直角转折）
function drawCheckmark(ctx, cx, cy, radius, progress) {
  const p = clamp(progress);
  if (p <= 0) return;

  const p0 = { x: cx - 0.36 * radius, y: cy - 0.02 * radius };
  const p1 = { x: cx - 0.10 * radius, y: cy + 0.24 * radius };
  const p2 = { x: cx + 0.38 * radius, y: cy - 0.24 * radius };

  const len1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const len2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const totalLen = len1 + len2;
  const drawn = totalLen * p;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  if (drawn <= len1) {
    const ratio = drawn / len1;
    ctx.lineTo(lerp(p0.x, p1.x, ratio), lerp(p0.y, p1.y, ratio));
  } else {
    ctx.lineTo(p1.x, p1.y);
    const ratio = clamp((drawn - len1) / len2);
    ctx.lineTo(lerp(p1.x, p2.x, ratio), lerp(p1.y, p2.y, ratio));
  }
  ctx.strokeStyle = CHECK_COLOR;
  ctx.lineWidth = Math.max(3.2, radius * 0.19);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

function drawCompleteMorphFrame(ctx, layout, elapsedMs, options = {}) {
  const { fillLastSegment = true } = options;
  const { segments, target, viewport } = layout;
  const width = viewport?.width || 375;
  const height = viewport?.height || 220;
  ctx.clearRect(0, 0, width, height);

  if (!Array.isArray(segments) || segments.length !== 4 || !target) return { phase: 'done', copyReady: true };

  const barStroke = Math.max(3.5, segments[0].height || 4);
  const ringStroke = Math.max(barStroke + 0.4, target.radius * 0.185);
  const ringRadius = Math.max(8, target.radius - ringStroke / 2);
  const track = layout._track || (layout._track = buildMorphTrack(layout, ringRadius));
  const { cx, cy, radius, circumference, circleStartS } = track;
  const capInset = barStroke / 2;

  const fillDur = fillLastSegment ? PHASE_TIMINGS.fillDuration : 0;
  const tOrbitStart = fillDur;
  const tMergeStart = tOrbitStart + PHASE_TIMINGS.orbitDuration;
  const tSolidStart = tMergeStart + PHASE_TIMINGS.mergeDuration;
  const tCheckStart = tSolidStart + PHASE_TIMINGS.solidDuration;
  const tEnd = tCheckStart + PHASE_TIMINGS.checkDuration;

  const slotLen = circumference / 4;
  // 留出清晰可见的 4 段间隙（扣除圆头半径），入圆后先清晰呈 4 段圆弧，再在持续滑行中丝滑拉长闭环。
  const visualArcRatio = 0.68;
  const targetArcLen = Math.max(4, slotLen * visualArcRatio - ringStroke);
  const closedArcLen = slotLen * 1.06;
  // 队首（第 4 段，索引 3）沿单条连续速度曲线顺时针绕行并带动其余三段合拢，全程无停顿。
  const leaderEndCenterS = circleStartS + circumference * 1.92;
  const orbitMergeDur = PHASE_TIMINGS.orbitDuration + PHASE_TIMINGS.mergeDuration;
  const mergeStartRatio = PHASE_TIMINGS.orbitDuration / orbitMergeDur;

  // Phase 0：第 4 段小蓝条从左到右填满，随后顶部灰底淡出。
  if (elapsedMs < tOrbitStart) {
    const p = easeOutCubic(elapsedMs / Math.max(1, fillDur));
    const trackAlpha = clamp(1 - Math.max(0, (p - 0.55) / 0.45));
    if (trackAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = trackAlpha;
      for (const seg of segments) {
        const s0 = seg.left - track.x0 + capInset;
        const s1 = Math.max(s0 + 0.5, seg.right - track.x0 - capInset);
        drawTrackInterval(ctx, track, s0, s1, barStroke, TRACK_COLOR);
      }
      ctx.restore();
    }
    for (let i = 0; i < 4; i++) {
      const seg = segments[i];
      const s0 = seg.left - track.x0 + capInset;
      const segW = Math.max(0.5, seg.right - seg.left - barStroke);
      const fillRatio = i < 3 ? 1 : p;
      if (fillRatio > 0.01) {
        drawTrackInterval(ctx, track, s0, s0 + segW * fillRatio, barStroke, ACCENT_COLOR);
      }
    }
    return { phase: 'fill', copyReady: false };
  }

  // Phase 1 + Phase 2 统一连续运动：
  // 四段小蓝条从右端出发沿 180° 半圆折返入圆，在单条 C1 连续位移曲线上不减速、不停顿地顺时针滑行，
  // 全部入圆后在行进中平滑延长各自弧长，无中顿地合拢为完整闭环圆圈。
  if (elapsedMs < tSolidStart) {
    const rawT = clamp((elapsedMs - tOrbitStart) / orbitMergeDur);
    const strokeW = lerp(barStroke, ringStroke, easeInOutQuad(clamp(rawT / mergeStartRatio)));
    const mergeBlend = easeInOutQuad(clamp((rawT - mergeStartRatio) / (1 - mergeStartRatio)));
    const staggerMax = 0.08;

    for (let i = 0; i < 4; i++) {
      const orderFromRight = 3 - i;
      // 出发时从右到左依次错峰起步，行进中错峰平滑收敛为 0，确保四段同时合拢闭环。
      const lag = (orderFromRight / 3) * staggerMax;
      const segT = clamp(rawT - lag * (1 - rawT));
      const travelEase = easeInOutCubic(segT);

      const seg = segments[i];
      const startCenterS = (seg.left + seg.right) / 2 - track.x0;
      const endCenterS = leaderEndCenterS - orderFromRight * slotLen;
      const curCenterS = lerp(startCenterS, endCenterS, travelEase);

      const startLen = Math.max(1, seg.right - seg.left - barStroke);
      const orbitLen = lerp(startLen, targetArcLen, easeInOutQuad(clamp(segT / mergeStartRatio)));
      const curLen = lerp(orbitLen, closedArcLen, mergeBlend);

      drawTrackInterval(
        ctx,
        track,
        curCenterS - curLen / 2,
        curCenterS + curLen / 2,
        strokeW,
        ACCENT_COLOR,
      );
    }
    return { phase: elapsedMs < tMergeStart ? 'orbit' : 'merge', copyReady: false };
  }

  // Phase 3：闭环圆圈向内平滑填满，变成实心圆（外径从 radius 平滑衔接，零跳变）。
  if (elapsedMs < tCheckStart) {
    const rawT = clamp((elapsedMs - tSolidStart) / PHASE_TIMINGS.solidDuration);
    const fillEase = easeInOutCubic(rawT);
    const outerR = radius * (1 + 0.045 * Math.sin(Math.PI * rawT));
    const startInnerR = Math.max(0, radius - ringStroke);
    const innerR = startInnerR * (1 - fillEase);

    ctx.save();
    if (fillEase > 0.05) {
      ctx.shadowColor = `rgba(71, 117, 250, ${(0.24 * fillEase).toFixed(3)})`;
      ctx.shadowBlur = 14 * fillEase;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 5 * fillEase;
    }
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, TAU, false);
    if (innerR > 0.5) {
      ctx.moveTo(cx + innerR, cy);
      ctx.arc(cx, cy, innerR, 0, TAU, true);
    }
    ctx.fillStyle = ACCENT_COLOR;
    ctx.fill();
    ctx.restore();

    return { phase: 'solid', copyReady: rawT >= 0.4 };
  }

  // Phase 4 & Done：顶部居中实心蓝圆 + 中间平滑绘制白色对勾图标。
  const checkT = clamp((elapsedMs - tCheckStart) / PHASE_TIMINGS.checkDuration);
  const checkProgress = easeOutCubic(checkT);

  ctx.save();
  ctx.shadowColor = 'rgba(71, 117, 250, 0.24)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU, false);
  ctx.fillStyle = ACCENT_COLOR;
  ctx.fill();
  ctx.restore();

  drawCheckmark(ctx, cx, cy, radius, checkProgress);

  return {
    phase: elapsedMs >= tEnd ? 'done' : 'check',
    copyReady: true,
  };
}

module.exports = {
  ACCENT_COLOR,
  TRACK_COLOR,
  CHECK_COLOR,
  AVATAR_DIAMETER_RPX,
  PHASE_TIMINGS,
  getTotalDuration,
  buildMorphTrack,
  drawCompleteMorphFrame,
};
