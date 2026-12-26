const GRID = 0.82;
// Shared timing for compact buttons and the onboarding rail.
const TEMPO = 1.6;
const DURATION = 1160 * TEMPO;

// 附件勾图标的路径，沿用 1024 × 1024 视口。
function fillCheck(ctx) {
  ctx.beginPath();
  ctx.moveTo(479.287, 761.117);
  ctx.bezierCurveTo(450.525, 789.156, 403.798, 789.156, 375.036, 761.117);
  ctx.lineTo(140.297, 531.414);
  ctx.bezierCurveTo(111.535, 503.375, 111.535, 457.362, 140.297, 429.327);
  ctx.bezierCurveTo(169.059, 401.292, 215.786, 401.288, 244.548, 429.327);
  ctx.lineTo(427.163, 607.985);
  ctx.lineTo(779.09, 263.249);
  ctx.bezierCurveTo(807.852, 235.21, 854.579, 235.21, 883.341, 263.249);
  ctx.bezierCurveTo(912.103, 291.288, 912.103, 337.301, 883.341, 365.336);
  ctx.closePath();
  ctx.fill();
}

function readPoints(ctx, width, height) {
  const pixels = ctx.getImageData(0, 0, Math.ceil(width / GRID), Math.ceil(height / GRID));
  const points = [];
  for (let y = 0; y < pixels.height; y += 1) {
    for (let x = 0; x < pixels.width; x += 1) {
      const alpha = pixels.data[(y * pixels.width + x) * 4 + 3];
      if (alpha >= 65) points.push({ x: (x + 0.5) * GRID, y: (y + 0.5) * GRID, alpha: alpha / 255 });
    }
  }
  return points;
}

function prepareSand(width, height) {
  if (typeof wx.createOffscreenCanvas !== 'function') return;
  const mask = wx.createOffscreenCanvas({
    type: '2d', width: Math.ceil(width / GRID), height: Math.ceil(height / GRID),
  });
  const ctx = mask.getContext('2d');
  if (!ctx) return;
  ctx.scale(1 / GRID, 1 / GRID);
  ctx.fillStyle = '#171b20';
  ctx.font = '600 ' + (width * 25 / 104) + 'px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('关注', width / 2, height / 2);
  const sources = readPoints(ctx, width, height);

  ctx.clearRect(0, 0, width, height);
  const checkSize = width * 36 / 104;
  ctx.translate((width - checkSize) / 2, (height - checkSize) / 2);
  ctx.scale(checkSize / 1024, checkSize / 1024);
  fillCheck(ctx);
  const targets = readPoints(ctx, width, height);
  if (!sources.length || !targets.length) return;

  // 从左到右配对，保持沙粒的流向连贯。
  sources.sort((a, b) => a.x - b.x || a.y - b.y);
  targets.sort((a, b) => a.x - b.x || a.y - b.y);
  return prepareSweep(width, height, sources, targets);
}

// A single diagonal front releases the strokes, then draws the check
// left to right. Keep the intact portions as vectors at the device DPR.
const SWEEP_START = 45;
const SWEEP_MS = 340;
const INK_START = 610;
const INK_MS = 420;
const PARTICLE_INK = '#000000';

function prepareSweep(width, height, sources, targets) {
  const cx = width / 2, cy = height / 2;
  const size = width * 36 / 104;
  let seed = 47;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const count = Math.min(240, sources.length);
  const particles = Array.from({ length: count }, (_, i) => {
    const source = sources[Math.floor(i * sources.length / count)];
    const target = targets[Math.floor(i * targets.length / count)];
    const start = SWEEP_START + SWEEP_MS * ((source.x - cx + .22 * (source.y - cy)) / (width * .6) + .5);
    const end = INK_START + INK_MS * ((target.x - cx) / size + .5);
    const side = source.y < cy ? -1 : 1;
    const phase = random();
    return {
      source, target, start, end, side, phase,
      radius: width * (.095 + .115 * random()),
      lift: Math.min(height * (.21 + .15 * phase),
        cy - 1.6 - Math.max(0, (source.y - cy) * side, (target.y - cy) * side)),
      weight: .45 + .65 * random(),
      opacity: .72 + .28 * random(),
      spark: i % 13 === 0,
    };
  });
  return { particles, size };
}

function paintSweep(ctx, width, height, { particles, size }, elapsed) {
  const cx = width / 2, cy = height / 2;
  if (elapsed < SWEEP_START + SWEEP_MS) {
    const edge = cx + .6 * width * ((elapsed - SWEEP_START) / SWEEP_MS - .5);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(edge + .22 * cy, 0);
    ctx.lineTo(width, 0);
    ctx.lineTo(width, height);
    ctx.lineTo(edge - .22 * cy, height);
    ctx.closePath();
    ctx.clip();
    const light = ctx.createLinearGradient(edge, cy, edge + width * .15, cy + width * .033);
    light.addColorStop(0, 'rgba(0,0,0,.32)');
    light.addColorStop(.35, 'rgba(0,0,0,.72)');
    light.addColorStop(1, '#171b20');
    ctx.fillStyle = light;
    ctx.font = '600 ' + (width * 25 / 104) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('关注', cx, cy);
    ctx.restore();
  }

  const ink = clamp((elapsed - INK_START) / INK_MS);
  if (ink > 0) {
    ctx.save();
    ctx.translate(cx - size / 2, cy - size / 2);
    ctx.scale(size / 1024, size / 1024);
    ctx.beginPath();
    ctx.rect(0, 0, 1024 * ink, 1024);
    ctx.clip();
    const edge = 1024 * (elapsed - INK_START) / INK_MS;
    const light = ctx.createLinearGradient(edge - 265, 0, edge, 0);
    light.addColorStop(0, '#272636');
    light.addColorStop(.72, 'rgba(0,0,0,.72)');
    light.addColorStop(1, 'rgba(0,0,0,.32)');
    ctx.fillStyle = light;
    fillCheck(ctx);
    ctx.restore();
  }

  for (const p of particles) {
    if (elapsed < p.start || elapsed >= p.end) continue;
    const t = (elapsed - p.start) / (p.end - p.start);
    const u = t * t * (3 - 2 * t);
    const arc = Math.sin(Math.PI * t);
    const angle = Math.PI * (1.45 * t - .28 + .36 * p.phase);
    const x = p.source.x + (p.target.x - p.source.x) * u + p.side * p.radius * arc * Math.cos(angle);
    const y = p.source.y + (p.target.y - p.source.y) * u + p.side * arc * p.lift;
    if (p.spark && t > .08 && t < .9) {
      // A short tangent follows only the brightest grains, independent of FPS.
      const du = 6 * t * (1 - t);
      const da = Math.PI * Math.cos(Math.PI * t);
      const dx = (p.target.x - p.source.x) * du +
        p.side * p.radius * (da * Math.cos(angle) - 1.45 * Math.PI * arc * Math.sin(angle));
      const dy = (p.target.y - p.source.y) * du + p.side * da * p.lift;
      ctx.globalAlpha = .36 * arc;
      ctx.strokeStyle = PARTICLE_INK;
      ctx.lineWidth = width / 90;
      ctx.beginPath();
      ctx.moveTo(x - dx * .055, y - dy * .055);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    const shine = p.spark ? Math.max(0, 1 - Math.abs(t - .22 - p.phase * .52) * 9) : 0;
    const r = width / 104 * (p.weight * (1 - .26 * arc) + shine);
    ctx.globalAlpha = p.opacity * (.55 + .45 * p.source.alpha) * (1 - .32 * arc);
    ctx.fillStyle = PARTICLE_INK;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
    if (shine > 0) {
      ctx.globalAlpha = shine * .85;
      ctx.fillRect(x - r * 1.9, y - .25, r * 3.8, .5);
      ctx.fillRect(x - .25, y - r * 1.9, .5, r * 3.8);
    }
  }
  ctx.globalAlpha = 1;
}

function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

function paintSand(ctx, width, height, grains, elapsed) {
  ctx.clearRect(0, 0, width, height);
  paintSweep(ctx, width, height, grains, elapsed / TEMPO);
}

module.exports = { DURATION, prepareSand, paintSand };
