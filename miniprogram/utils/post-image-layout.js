const { campusMediaPath } = require('./campus');
// 校园尺寸只保留在当前会话，键使用文件路径，签名更新不改变媒体比例。
const sizes = new Map(), campusSizes = new Map(), MAX_ENTRIES = 256;
const round = value => Math.round(value * 100) / 100;
const postContentWidth = detail => detail ? 686 : 588;

// X 2026 x-web MediaCarouselLayout::Nh 核心常数（实证来源：nL4nWUbL.js / CFORgqry.js）
const X_BASE_H = 0.68;               // Fh: 信息流多图基准高宽比
const X_MAX_ITEM_W = 0.80;           // Ih: 轮播单卡最大占列宽比（0.80/0.68 = 20:17）
const X_TWO_ITEM_PEEK = 0.33;        // zh: 双图压高并排触发阈值（第2图初始可见度 >= 33%）
const X_MULTI_MIN_CLIP = 0.33;       // Bh: 3+ 图确保第2图至少被裁切 33%（提示可滑动）
const X_QUOTE_BASE_SCALE = 0.85;     // Vh: 引用卡片基准高度系数（0.68 * 0.85 = 0.578）
const X_QUOTE_MAX_H = 0.66;          // Uh: 引用卡片多图最大高宽比
const X_UNKNOWN_MAX_H = 0.80;        // Wh: 含未知尺寸图片时的最大高宽比

// 萃 Cui 移动端 1-9 张媒体适配扩展常数（与 X 原版常数严格区隔）
const CUI_STRIP_GAP_RPX = 8;         // 等价 X gap-1 (4px ≈ 8rpx)
const CUI_SINGLE_MAX_H_FEED = 840;   // 信息流单张竖图最大高度 (rpx)
const CUI_SINGLE_MAX_H_DETAIL = 900; // 详情主帖单张竖图最大高度 (rpx)
const CUI_SINGLE_MAX_H_QUOTE = 640;  // 引用卡片单张竖图最大高度 (rpx)
const CUI_SINGLE_MIN_RATIO = 0.42;   // 单图极端长图保护下限（<0.42 钳位并标「长图」）
const CUI_SINGLE_MAX_RATIO = 2.50;   // 单图极端全景保护上限（>2.50 钳位并标「全景」）
const CUI_MULTI_MAX_H = 1.10;        // 移动端多图最大高宽比（略紧凑于 X 1.24446）
const CUI_MIN_ITEM_W = 0.28;         // 多图单卡最小占列宽比（防止超长图在横图轮播中缩成细缝）
const CUI_MIN_MULTI_H_FEED = 180;    // 信息流多图最小行高兜底 (rpx)
const CUI_MIN_MULTI_H_QUOTE = 150;   // 引用多图最小行高兜底 (rpx)
const CUI_MAX_MEDIA_ITEMS = 9;       // 萃 Cui 单条动态最多 9 项媒体（最多 3 视频 + 6 图片）

function rememberSize(file, width, height) {
  if (typeof file !== 'string' || !file || !Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || width > 1000000 || height > 1000000) return false;
  const path = campusMediaPath(file), cache = path ? campusSizes : sizes, key = path || file;
  const previous = cache.get(key);
  if (previous && previous.width === width && previous.height === height) return false;
  cache.delete(key); cache.set(key, { width, height });
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
  return true;
}

const evalHeight = (spec, available) => spec.ratio * available + spec.offset;
const minHeightSpec = (a, b, available) => (evalHeight(a, available) <= evalHeight(b, available) ? a : b);
const maxHeightSpec = (a, b, available) => (evalHeight(a, available) >= evalHeight(b, available) ? a : b);

function solveFitAll(ratios, gapRpx, maxItemW) {
  if (ratios.length < 2 || ratios.some(r => r == null || !(r > 0))) return null;
  const totalGap = gapRpx * (ratios.length - 1);
  let remaining = ratios;
  let capped = 0;
  while (remaining.length > 0) {
    const sum = remaining.reduce((acc, r) => acc + r, 0);
    if (!(sum > 0)) return null;
    const ratio = (1 - capped * maxItemW) / sum;
    if (!(ratio > 0)) return null;
    const uncapped = remaining.filter(r => ratio * r <= maxItemW);
    if (uncapped.length === remaining.length) {
      return { ratio, offset: -totalGap * ratio };
    }
    capped += remaining.length - uncapped.length;
    remaining = uncapped;
  }
  return null;
}

function itemWidthFrac(heightRatio, aspect, maxItemW) {
  return aspect == null ? heightRatio : Math.min(heightRatio * aspect, maxItemW);
}

function secondVisibleFrac(heightRatio, ratios, maxItemW) {
  const w0 = itemWidthFrac(heightRatio, ratios[0] ?? null, maxItemW);
  const w1 = itemWidthFrac(heightRatio, ratios[1] ?? null, maxItemW);
  return w1 <= 0 ? 0 : Math.min(Math.max(1 - w0, 0), w1) / w1;
}

function maxUncroppedPrefix(ratios, count, maxItemW) {
  const known = ratios.slice(0, count).filter(r => r != null && r > 0);
  if (!known.length) return null;
  let limit = Infinity;
  for (const r of known) limit = Math.min(limit, maxItemW / r);
  return limit;
}

function solveClipSecond(ratios, gapRpx, maxItemW, minClip, available) {
  const visibleTarget = 1 - minClip;
  const r0 = ratios[0] ?? 1;
  const r1 = ratios[1] ?? 1;
  if (!(r0 > 0) || !(r1 > 0)) return null;
  const has0 = ratios[0] != null;
  const has1 = ratios[1] != null;
  const candidates = [];
  const push = (num, den) => {
    if (!(den > 0)) return;
    const ratio = num / den;
    if (ratio > 0) candidates.push({ ratio, offset: -gapRpx * ratio });
  };
  const c1 = r0 + visibleTarget * r1;
  const h1 = c1 > 0 ? 1 / c1 : 0;
  if (h1 > 0 && (!has0 || h1 * r0 <= maxItemW) && (!has1 || h1 * r1 <= maxItemW)) {
    push(1, c1);
  }
  if (has0) {
    const den = visibleTarget * r1;
    const h2 = den > 0 ? (1 - maxItemW) / den : 0;
    if (h2 > 0 && h2 * r0 >= maxItemW && (!has1 || h2 * r1 <= maxItemW)) {
      push(1 - maxItemW, den);
    }
  }
  if (has1) {
    const num = 1 - visibleTarget * maxItemW;
    const h3 = r0 > 0 ? num / r0 : 0;
    if (h3 > 0 && h3 * r1 >= maxItemW && (!has0 || h3 * r0 <= maxItemW)) {
      push(num, r0);
    }
  }
  let best = null;
  for (const candidate of candidates) best = best == null ? candidate : minHeightSpec(best, candidate, available);
  return best;
}

function layoutSingle(first, available, detail, quote) {
  const hasSize = Boolean(first && first.width > 0 && first.height > 0);
  const rawRatio = hasSize ? first.width / first.height : 4 / 3;
  let ratio = rawRatio;
  let singleBadge = '';
  if (hasSize && rawRatio < CUI_SINGLE_MIN_RATIO) {
    ratio = CUI_SINGLE_MIN_RATIO;
    singleBadge = '长图';
  } else if (hasSize && rawRatio > CUI_SINGLE_MAX_RATIO) {
    ratio = CUI_SINGLE_MAX_RATIO;
    singleBadge = '全景';
  }
  const maxHeight = quote ? CUI_SINGLE_MAX_H_QUOTE : (detail ? CUI_SINGLE_MAX_H_DETAIL : CUI_SINGLE_MAX_H_FEED);
  // X MediaSingle 规则：仅竖图 (r < 1) 按 maxHeight * r 缩宽控高，横/方图 (r >= 1) 铺满列宽。
  const width = ratio < 1 ? Math.min(available, maxHeight * ratio) : available;
  const galleryWidth = Math.max(.1, round(width / available * 100));
  const galleryHeight = Math.max(1, round(width / ratio));
  return { galleryWidth, galleryHeight, mediaOverflows: false, singleBadge };
}

function layoutFromSizes(dimensions = [], detail = false, contentWidth, { quote = false, gapRpx = CUI_STRIP_GAP_RPX } = {}) {
  const available = Number.isFinite(contentWidth) && contentWidth > 0 ? contentWidth : postContentWidth(detail);
  if (dimensions.length <= 1) {
    return layoutSingle(dimensions[0], available, detail, quote);
  }

  const active = dimensions.slice(0, CUI_MAX_MEDIA_ITEMS);
  const ratios = active.map(decoded => (decoded && decoded.width > 0 && decoded.height > 0 ? decoded.width / decoded.height : null));
  const hasUnknown = ratios.some(r => r == null);
  const gap = Number.isFinite(gapRpx) && gapRpx >= 0 ? gapRpx : CUI_STRIP_GAP_RPX;

  const baseH = quote ? X_BASE_H * X_QUOTE_BASE_SCALE : X_BASE_H;
  const rawMaxH = quote ? X_QUOTE_MAX_H : CUI_MULTI_MAX_H;
  const maxH = hasUnknown ? Math.min(rawMaxH, X_UNKNOWN_MAX_H) : rawMaxH;
  const cap = { ratio: maxH, offset: 0 };
  const base = minHeightSpec({ ratio: baseH, offset: 0 }, cap, available);

  // Step 1 (Oh): 若所有图片能无滚动撑满列宽且高于基准高，放大撑满（上限受 cap 约束）
  const fitAll = solveFitAll(ratios, gap, X_MAX_ITEM_W);
  let current = (fitAll == null || evalHeight(fitAll, available) < evalHeight(base, available))
    ? base
    : minHeightSpec(fitAll, cap, available);
  const secondVisible = secondVisibleFrac(current.ratio, ratios, X_MAX_ITEM_W);

  if (ratios.length === 2) {
    // Step 2 (kh): 双图在基准高下第 2 图可见度 >= 33% 时压高实现零滚动并排，否则保持基准高进入横向轮播
    if (fitAll != null && evalHeight(fitAll, available) < evalHeight(current, available) && secondVisible >= X_TWO_ITEM_PEEK) {
      current = fitAll;
    }
  } else if (ratios.length >= 3) {
    // Step 3 (Ah/Dh): 3-9 图确保第 2 图在右缘至少被裁切 33%，提供明确的可滑动视觉信号
    const clippedFrac = 1 - secondVisible;
    if (clippedFrac < X_MULTI_MIN_CLIP) {
      const clipTarget = solveClipSecond(ratios, gap, X_MAX_ITEM_W, X_MULTI_MIN_CLIP, available);
      if (clipTarget != null) {
        let next = minHeightSpec(clipTarget, cap, available);
        const maxNoCrop = maxUncroppedPrefix(ratios, 2, X_MAX_ITEM_W);
        if (maxNoCrop != null) next = minHeightSpec(next, maxHeightSpec({ ratio: maxNoCrop, offset: 0 }, current, available), available);
        if (evalHeight(next, available) > evalHeight(current, available)) current = next;
      }
    }
  }

  const minHeight = quote ? CUI_MIN_MULTI_H_QUOTE : CUI_MIN_MULTI_H_FEED;
  const rawHeight = current.ratio * available + current.offset;
  const height = Math.max(1, round(Math.max(minHeight, rawHeight)));
  const minWidth = available * CUI_MIN_ITEM_W;
  const maxWidth = available * X_MAX_ITEM_W;

  const photoFrames = ratios.map(rawRatio => {
    const effRatio = itemWidthFrac(current.ratio, rawRatio, X_MAX_ITEM_W) / current.ratio;
    let frameWidth = height * effRatio;
    if (frameWidth < minWidth) frameWidth = minWidth;
    else if (frameWidth > maxWidth) frameWidth = maxWidth;
    const widthRpx = Math.max(1, round(frameWidth));
    const renderedRatio = widthRpx / height;
    let badge = '';
    if (rawRatio != null) {
      if (rawRatio < CUI_SINGLE_MIN_RATIO && renderedRatio > rawRatio * 1.15) badge = '长图';
      else if (rawRatio > CUI_SINGLE_MAX_RATIO && rawRatio > renderedRatio * 1.15) badge = '全景';
    }
    return { widthRpx, height, ...(badge ? { badge } : {}) };
  });

  const totalGap = gap * (photoFrames.length - 1);
  const totalWidth = photoFrames.reduce((acc, frame) => acc + frame.widthRpx, 0) + totalGap;
  const mediaOverflows = totalWidth > available + 1.5;

  // 零滚动并排态（如双图并排）消除 0.01-1rpx 的四舍五入尾差，使右缘与正文严格齐平
  if (!mediaOverflows && photoFrames.length >= 2 && Math.abs(totalWidth - available) <= 1.5) {
    const last = photoFrames[photoFrames.length - 1];
    const adjusted = round(last.widthRpx + (available - totalWidth));
    if (adjusted >= 1) last.widthRpx = adjusted;
  }

  return { galleryWidth: 100, galleryHeight: height, mediaOverflows, singleBadge: '', photoFrames };
}

function imageLayout(files = [], detail = false, contentWidth, options = {}) {
  return layoutFromSizes(files.map(cachedSize), detail, contentWidth, options);
}

function videoSurfaceStyle(width, height, size, tolerance = 4) {
  if (![width, height, size?.width, size?.height].every(value => Number.isFinite(value) && value > 0)) return '';
  const scale = Math.min(width / size.width, height / size.height);
  const fitWidth = size.width * scale, fitHeight = size.height * scale;
  const widthPercent = width - fitWidth <= tolerance ? 100 : round(100 * fitWidth / width);
  const heightPercent = height - fitHeight <= tolerance ? 100 : round(100 * fitHeight / height);
  return `width:${widthPercent}%;height:${heightPercent}%;`;
}

function patchImageLayout(patch, current, next, prefix = '') {
  for (const key of ['galleryWidth', 'galleryHeight', 'mediaOverflows', 'singleBadge']) {
    if (next[key] !== undefined && current[key] !== next[key]) patch[prefix + key] = next[key];
  }
  const frames = next.photoFrames || [];
  const previous = current.photoFrames || [];
  if (frames.length !== previous.length) patch[prefix + 'photoFrames'] = frames;
  else frames.forEach((frame, index) => {
    const prev = previous[index];
    if (!prev || frame.widthRpx !== prev.widthRpx || frame.height !== prev.height || (frame.badge || '') !== (prev.badge || '')) {
      patch[`${prefix}photoFrames[${index}]`] = frame;
    }
  });
}

// 仅作已解码提示；新节点仍须收到自身load事件才能显示图片。
function hasDecodedSize(file) { return sizes.has(file); }
function cachedSize(file) {
  const path = campusMediaPath(file);
  return path ? campusSizes.get(path) : sizes.get(file);
}
function clearCampusSizes() { campusSizes.clear(); }

module.exports = {
  clearCampusSizes,
  rememberSize,
  imageLayout,
  layoutFromSizes,
  hasDecodedSize,
  patchImageLayout,
  cachedSize,
  postContentWidth,
  videoSurfaceStyle,
  STRIP_GAP_RPX: CUI_STRIP_GAP_RPX,
};
