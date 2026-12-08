const GRID = 0.82;
const SCATTER_MS = 510;
const GATHER_MS = 650;
const DURATION = SCATTER_MS + GATHER_MS;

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
  const count = Math.max(sources.length, targets.length);
  return Array.from({ length: count }, (_, index) => {
    const source = sources[Math.floor(index * sources.length / count)];
    const target = targets[Math.floor(index * targets.length / count)];
    const drift = 3 + Math.random() * 9;
    return {
      source, target,
      spreadX: Math.max(3, Math.min(width - 3, source.x + (source.x < width / 2 ? -drift : drift))),
      spreadY: 3 + Math.random() * (height - 6),
      delay: Math.random() * 62 + source.x / width * 35,
      size: 0.46 + Math.random() * 0.31,
      bend: (Math.random() - 0.5) * 8,
    };
  });
}

function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

function paintSand(ctx, width, height, grains, elapsed) {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#111318';
  for (const grain of grains) {
    const { source, target, spreadX, spreadY, delay } = grain;
    const scatter = 1 - (1 - clamp((elapsed - delay) / (SCATTER_MS + 65))) ** 2;
    const progress = clamp((elapsed - SCATTER_MS - delay * 0.65) / (GATHER_MS - 65));
    const gather = progress * progress * (3 - 2 * progress);
    const x = source.x + (spreadX - source.x) * scatter;
    const y = source.y + (spreadY - source.y) * scatter;
    const size = GRID + (grain.size - GRID) * scatter + (GRID - grain.size) * gather;
    const alpha = source.alpha + (target.alpha - source.alpha) * gather;
    ctx.globalAlpha = alpha * (1 - 0.18 * scatter * (1 - gather));
    ctx.fillRect(
      x + (target.x - x) * gather - size / 2,
      y + (target.y - y) * gather + Math.sin(gather * Math.PI) * grain.bend - size / 2,
      size, size,
    );
  }
  ctx.globalAlpha = 1;
}

module.exports = { DURATION, prepareSand, paintSand };
