const { drawLogo } = require('../../utils/cui-refresh-drawing');
const { drawCompleteMorphFrame, getTotalDuration } = require('../../utils/onboarding-complete-motion');

const COPY = {
  title: '一切准备就绪！',
  subtitle: '欢迎成为Cui 萃的一员 荟萃从这里开始',
};
const PAGE_COLOR = '#f2f2f6';
const MAX_PIXEL_RATIO = 3;
const MAX_CANVAS_PIXELS = 4000000;
const MAX_CANVAS_SIDE = 4096;

function localBox(page, rect) {
  return { ...rect, left: rect.left - page.left, top: rect.top - page.top };
}

function paintText(ctx, rect, text, defaults) {
  const size = parseFloat(rect.fontSize) || defaults.size;
  const lineHeight = parseFloat(rect.lineHeight) || size * defaults.lineHeight;
  const weight = rect.fontWeight || defaults.weight;
  const family = rect.fontFamily || '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
  ctx.font = `${weight} ${size}px ${family}`;
  ctx.fillStyle = rect.color || defaults.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const letterSpacing = parseFloat(rect.letterSpacing) || 0;
  const nativeSpacing = typeof ctx.letterSpacing === 'string';
  if (nativeSpacing) ctx.letterSpacing = `${letterSpacing}px`;
  const measure = value => ctx.measureText(value).width + (nativeSpacing ? 0 : Math.max(0, Array.from(value).length - 1) * letterSpacing);
  const lineLimit = Math.max(1, Math.round(rect.height / lineHeight));
  const lines = [];
  let line = '';
  for (const char of text) {
    if (line && lines.length < lineLimit - 1 && measure(line + char) > rect.width + 1) {
      lines.push(line.trimEnd());
      line = char.trimStart();
    } else {
      line += char;
    }
  }
  if (line) lines.push(line);
  const x = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  for (let i = 0; i < lines.length; i++) {
    const y = centerY + (i - (lines.length - 1) / 2) * lineHeight;
    if (nativeSpacing || !letterSpacing) {
      ctx.fillText(lines[i], x, y, rect.width);
    } else {
      const lineWidth = measure(lines[i]);
      let left = -lineWidth / 2;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(Math.min(1, rect.width / lineWidth), 1);
      ctx.textAlign = 'left';
      for (const char of lines[i]) {
        ctx.fillText(char, left, 0);
        left += ctx.measureText(char).width + letterSpacing;
      }
      ctx.restore();
    }
  }
  const width = Math.min(rect.width, Math.max(...lines.map(measure)));
  if (nativeSpacing) ctx.letterSpacing = '0px';
  return { left: x - width / 2, top: rect.top, width, height: rect.height };
}

function createSweepScene(api, page, rects, morph) {
  const { width, height } = page;
  const density = Math.min(
    api.getWindowInfo?.()?.pixelRatio || 1,
    MAX_PIXEL_RATIO,
    Math.sqrt(MAX_CANVAS_PIXELS / (width * height)),
    MAX_CANVAS_SIDE / Math.max(width, height),
  );
  const canvas = api.createOffscreenCanvas({
    type: '2d',
    width: Math.max(1, Math.round(width * density)),
    height: Math.max(1, Math.round(height * density)),
  });
  const ctx = canvas.getContext('2d');
  const rpx = width / 750;
  const { logo, title, subtitle } = Object.fromEntries(
    Object.entries(rects).map(([key, rect]) => [key, localBox(page, rect)]),
  );
  ctx.scale(canvas.width / width, canvas.height / height);
  if (morph) drawCompleteMorphFrame(ctx, morph, getTotalDuration());
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = PAGE_COLOR;
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'source-over';

  ctx.save();
  ctx.globalAlpha = 0.9;
  ctx.translate(logo.left, logo.top);
  drawLogo(ctx, logo.width, logo.height, { fit: true });
  ctx.restore();
  const source = paintText(ctx, title, COPY.title, { size: 50 * rpx, lineHeight: 1.25, weight: 700, color: '#0f1419' });
  paintText(ctx, subtitle, COPY.subtitle, { size: 28 * rpx, lineHeight: 1.5, weight: 400, color: '#536471' });
  return { canvas, ctx, width, height, source };
}

module.exports = { COPY, createSweepScene };
