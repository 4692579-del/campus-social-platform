const { TABS_STYLE } = require('./tabs-settings');

const MAX_CACHED_TEXTURES = 6; // 2 layers × up to 3 layout sizes
const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif';

// 放大及移动过程中的液态玻璃轮廓与内阴影常量（静止态不应用）。
const TRACK_SIDE_STOPS = [[0, .14], [8, .11], [18, .065], [32, .02], [44, 0]];
const TRACK_EDGE_STOPS = [[0, .048], [.5, .036], [1, .052]];
const INSET_SHADOW_COLOR = [18, 28, 48];
const INSET_SHADOWS = [
  [0, 6, 10, -3, .034],
  [0, -2.5, 5, -1.5, .016],
  [5, 0, 8, -3, .024],
  [-5, 0, 8, -3, .024],
];

const texturePixelCache = new Map();

// 仅光栅化轨道自身紧致区域（layoutWidth × layoutHeight），省去四周溢出区，大幅缩短冷启动耗时。
function textTextureSize(width, height, scene) {
  const sx = width / scene.canvasWidth;
  const sy = height / scene.canvasHeight;
  return [
    Math.max(1, Math.round(scene.layoutWidth * sx)),
    Math.max(1, Math.round(scene.layoutHeight * sy)),
  ];
}

function buildTextTexture(texWidth, texHeight, scene, layer, api) {
  const host = api || (typeof wx !== 'undefined' ? wx : null);
  if (!host || typeof host.createOffscreenCanvas !== 'function') {
    throw new Error('当前环境不支持 OffscreenCanvas');
  }
  const canvas = host.createOffscreenCanvas({ type: '2d', width: texWidth, height: texHeight });
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建顶部标签栏文字离屏画布');

  const { layoutWidth, layoutHeight, rpx, tabs } = scene;
  const active = layer === 'active';
  const sx = texWidth / layoutWidth;
  const sy = texHeight / layoutHeight;
  ctx.clearRect(0, 0, texWidth, texHeight);
  ctx.scale(sx, sy);

  const inset = TABS_STYLE.insetRpx * rpx;
  const count = Math.max(1, tabs.length);
  const slotWidth = (layoutWidth - 2 * inset) / count;
  const fontSize = TABS_STYLE.fontSizeRpx * rpx;
  const weight = active ? TABS_STYLE.activeFontWeight : TABS_STYLE.idleFontWeight;

  ctx.font = `${weight} ${fontSize}px ${FONT_FAMILY}`;
  ctx.fillStyle = active ? TABS_STYLE.activeTextColor : TABS_STYLE.idleTextColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const centerY = layoutHeight / 2;
  for (let i = 0; i < tabs.length; i++) {
    const label = String(tabs[i]?.label || '');
    if (!label) continue;
    const centerX = inset + (i + .5) * slotWidth;
    let drawY = centerY;
    try {
      const metrics = ctx.measureText(label);
      if (metrics && Number.isFinite(metrics.actualBoundingBoxAscent) && Number.isFinite(metrics.actualBoundingBoxDescent)) {
        const ascent = metrics.actualBoundingBoxAscent;
        const descent = metrics.actualBoundingBoxDescent;
        if (ascent + descent > 0) drawY = centerY + (ascent - descent) / 2;
      }
    } catch (_) {}
    ctx.fillText(label, centerX, drawY);
  }

  // Canvas2D readback is top-down straight alpha; WebGL expects bottom-up premultiplied RGBA.
  const rgba = ctx.getImageData(0, 0, texWidth, texHeight).data;
  const pixels = new Uint8Array(rgba.length);
  const rowBytes = texWidth * 4;
  for (let y = 0; y < texHeight; y++) {
    const srcRow = y * rowBytes;
    const dstRow = (texHeight - 1 - y) * rowBytes;
    for (let x = 0; x < rowBytes; x += 4) {
      const alpha = rgba[srcRow + x + 3];
      if (!alpha) continue;
      if (alpha === 255) {
        pixels[dstRow + x] = rgba[srcRow + x];
        pixels[dstRow + x + 1] = rgba[srcRow + x + 1];
        pixels[dstRow + x + 2] = rgba[srcRow + x + 2];
        pixels[dstRow + x + 3] = 255;
      } else {
        pixels[dstRow + x] = (rgba[srcRow + x] * alpha + 127) / 255 | 0;
        pixels[dstRow + x + 1] = (rgba[srcRow + x + 1] * alpha + 127) / 255 | 0;
        pixels[dstRow + x + 2] = (rgba[srcRow + x + 2] * alpha + 127) / 255 | 0;
        pixels[dstRow + x + 3] = alpha;
      }
    }
  }
  return pixels;
}

function buildTabsTexture(width, height, scene, layer, api) {
  const [texWidth, texHeight] = textTextureSize(width, height, scene);
  const labelsKey = (scene.tabs || []).map(tab => tab.label).join('|');
  const cacheKey = [
    texWidth, texHeight, scene.layoutWidth, scene.layoutHeight, scene.rpx, labelsKey, layer,
  ].join(':');
  if (texturePixelCache.has(cacheKey)) {
    const cached = texturePixelCache.get(cacheKey);
    texturePixelCache.delete(cacheKey);
    texturePixelCache.set(cacheKey, cached);
    return cached;
  }
  const pixels = buildTextTexture(texWidth, texHeight, scene, layer, api);
  if (texturePixelCache.size >= MAX_CACHED_TEXTURES) {
    const oldest = texturePixelCache.keys().next().value;
    texturePixelCache.delete(oldest);
  }
  texturePixelCache.set(cacheKey, pixels);
  return pixels;
}

function clearTabsTextureCache() {
  texturePixelCache.clear();
}

module.exports = {
  textTextureSize,
  buildTabsTexture,
  clearTabsTextureCache,
  TRACK_SIDE_STOPS,
  TRACK_EDGE_STOPS,
  INSET_SHADOW_COLOR,
  INSET_SHADOWS,
};
