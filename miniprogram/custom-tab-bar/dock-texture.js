// Exact rasterizations of /images/tab-bar SVGs. Each atlas cell is 192 × 192 px.
const ICONS = ['home', 'home-active', 'paper-plane', 'paper-plane-active',
  'plus', 'bell', 'bell-active', 'search', 'search-active'];
const CELL = 192;
const ATLAS = '/images/tab-bar/tab-icons.png';
const INSET_RPX = 10;
const ICON_RPX = 44;
const EDGE_WIDTH = .65;
// Inset white box shadows and the masked border in custom-tab-bar/index.wxss.
const HIGHLIGHT_BLUR = 1.4;
const TOP_HIGHLIGHT = { offset: 1.4, opacity: .94 };
const BOTTOM_HIGHLIGHT = { offset: -1.4, opacity: .88 };
const SIDE_STOPS = [[0, .155], [8, .125], [20, .078], [36, .028], [52, 0]];
const EDGE_STOPS = [[0, .042], [.5, .05], [1, .068]];
const INSET_SHADOW_COLOR = [18, 28, 48];
// Horizontal offset, vertical offset, blur, spread and opacity.
const INSET_SHADOWS = [
  [0, 8, 12, -4, .034],
  [0, -3, 6, -2, .016],
  [6, 0, 10, -4, .024],
  [-6, 0, 10, -4, .024],
];
const SUBPIXEL_OFFSETS = [-.375, -.125, .125, .375];
const COVERAGE_SAMPLES = SUBPIXEL_OFFSETS.length ** 2;
const MAX_CACHED_TEXTURES = 6; // 2 layouts (e.g. main dock + preview) × 3 layers.

let sharedAtlas = null;
let sharedAtlasPromise = null;
let lastTextureHost = null;
const texturePixelCache = new Map();

function getCachedDockAtlas() {
  return sharedAtlas;
}

function loadDockTexture(api = typeof wx !== 'undefined' ? wx : null) {
  const sameHost = api && api === lastTextureHost;
  if (sameHost && sharedAtlas) return Promise.resolve(sharedAtlas);
  if (sameHost && sharedAtlasPromise) return sharedAtlasPromise;
  if (!api || typeof api.createOffscreenCanvas !== 'function') {
    return Promise.reject(new Error('当前环境不支持 OffscreenCanvas'));
  }
  lastTextureHost = api;
  sharedAtlas = null;
  const promise = new Promise((resolve, reject) => {
    let timer;
    function fail(reason) {
      if (timer) clearTimeout(timer);
      if (sharedAtlasPromise === promise) sharedAtlasPromise = null;
      reject(new Error(reason));
    }
    try {
      const source = api.createOffscreenCanvas({ type: '2d', width: 1, height: 1 });
      const atlas = source.createImage();
      timer = setTimeout(() => fail('读取正式图标纹理超时'), 5000);
      atlas.onerror = () => fail('正式图标纹理加载失败');
      atlas.onload = () => {
        clearTimeout(timer);
        if (atlas.width !== CELL * ICONS.length || atlas.height !== CELL) {
          fail('正式图标纹理尺寸不符');
          return;
        }
        if (api === lastTextureHost) sharedAtlas = atlas;
        resolve(atlas);
      };
      atlas.src = ATLAS;
    } catch (error) {
      fail(error.message || String(error));
    }
  });
  sharedAtlasPromise = promise;
  return promise;
}

function gradientAt(stops, position) {
  for (let i = 1; i < stops.length; i++) {
    const [end, endAlpha] = stops[i];
    if (position <= end) {
      const [start, startAlpha] = stops[i - 1];
      return startAlpha + (endAlpha - startAlpha) * (Math.max(position, start) - start) / (end - start);
    }
  }
  return stops[stops.length - 1][1];
}

function blurCoverage(coverage, width, height, step, horizontal) {
  // CSS box-shadow blur radius corresponds to a Gaussian with half that sigma.
  const sigma = HIGHLIGHT_BLUR / (2 * step);
  const radius = Math.ceil(3 * sigma);
  const weights = Array.from({ length: 2 * radius + 1 },
    (_, i) => Math.exp(-.5 * ((i - radius) / sigma) ** 2));
  const total = weights.reduce((sum, value) => sum + value, 0);
  const blurred = new Float32Array(coverage.length);
  const stride = horizontal ? 1 : width;
  const extent = horizontal ? width : height;
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const i = row * width + column;
      const position = horizontal ? column : row;
      const min = Math.max(-radius, -position);
      const max = Math.min(radius, extent - 1 - position);
      let value = 0;
      for (let offset = min; offset <= max; offset++) {
        value += coverage[i + offset * stride] * weights[offset + radius];
      }
      blurred[i] = value / total;
    }
  }
  return blurred;
}

function buildOutlineTexture(width, height, scene) {
  const { layoutWidth: w, layoutHeight: h, rpx, padX, padY } = scene;
  const dx = scene.canvasWidth / width, dy = scene.canvasHeight / height;
  const radius = h / 2, halfW = w / 2, halfLine = halfW - radius;
  const reach = Math.hypot(dx, dy) / 2;
  const coverage = new Float32Array(width * height);
  const edgeCoverage = new Float32Array(width * height);
  const insetAt = (x, y) => radius - Math.hypot(Math.max(0, Math.abs(x - halfW) - halfLine), y - radius);
  const sideAlpha = Array.from({ length: width }, (_, column) => {
    const x = (column + .5) * dx - padX;
    return gradientAt(SIDE_STOPS, Math.min(x, w - x) / rpx);
  });
  for (let row = 0; row < height; row++) {
    const y = (row + .5) * dy - padY;
    if (y < -reach || y > h + reach) continue;
    for (let column = 0; column < width; column++) {
      const x = (column + .5) * dx - padX;
      const inset = insetAt(x, y);
      const i = row * width + column;
      if (inset < -reach) continue;
      if (inset > EDGE_WIDTH + reach) {
        coverage[i] = 1;
        continue;
      }
      let inside = 0, edge = 0;
      for (const oy of SUBPIXEL_OFFSETS) {
        for (const ox of SUBPIXEL_OFFSETS) {
          const sample = insetAt(x + ox * dx, y + oy * dy);
          if (sample < 0) continue;
          inside++;
          if (sample < EDGE_WIDTH) edge++;
        }
      }
      coverage[i] = inside / COVERAGE_SAMPLES;
      edgeCoverage[i] = edge / COVERAGE_SAMPLES;
    }
  }

  const blurred = blurCoverage(blurCoverage(coverage, width, height, dx, true), width, height, dy, false);
  const sampleShadow = (column, row, { offset, opacity }) => {
    const source = row - offset / dy;
    const first = Math.floor(source), fraction = source - first;
    const a = blurred[first * width + column] ?? 0;
    const b = blurred[(first + 1) * width + column] ?? 0;
    return opacity * (1 - (a * (1 - fraction) + b * fraction));
  };
  const pixels = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const vertical = gradientAt(EDGE_STOPS, ((row + .5) * dy - padY) / h);
    for (let column = 0; column < width; column++) {
      const source = row * width + column;
      if (!coverage[source]) continue;
      const top = sampleShadow(column, row, TOP_HIGHLIGHT);
      const bottom = sampleShadow(column, row, BOTTOM_HIGHLIGHT);
      const dark = (1 - (1 - vertical) * (1 - sideAlpha[column])) * edgeCoverage[source];
      // Clip the inset shadows at the capsule edge and put the border above them,
      // like the formal dock. Store bottom-up premultiplied RGBA for WebGL.
      const white = (1 - (1 - top) * (1 - bottom)) * (coverage[source] - dark);
      const i = ((height - 1 - row) * width + column) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = Math.round(255 * white);
      pixels[i + 3] = Math.round(255 * (dark + white));
    }
  }
  return pixels;
}

function computeDockLayerPixels(atlas, width, height, scene, layer, api) {
  if (layer === 'outline') return buildOutlineTexture(width, height, scene);
  const { layoutWidth, layoutHeight, rpx, items, publishSlot } = scene;
  const host = api || lastTextureHost || (typeof wx !== 'undefined' ? wx : null);
  const canvas = host.createOffscreenCanvas({ type: '2d', width, height });
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建底栏纹理的 2D 离屏画布');
  ctx.scale(width / scene.canvasWidth, height / scene.canvasHeight);
  ctx.translate(scene.padX, scene.padY);
  const inset = INSET_RPX * rpx;
  const iconSize = ICON_RPX * rpx;
  const slotWidth = (layoutWidth - 2 * inset) / (items.length + 1);
  const centerAt = slot => inset + (slot + .5) * slotWidth;
  const paintIcon = (name, slot) => {
    const cell = ICONS.indexOf(name);
    if (cell < 0) throw new Error('图标纹理缺少 ' + name);
    ctx.drawImage(atlas, cell * CELL, 0, CELL, CELL,
      centerAt(slot) - iconSize / 2, (layoutHeight - iconSize) / 2, iconSize, iconSize);
  };
  items.forEach(({ icon }, index) => {
    paintIcon(layer === 'active' ? icon + '-active' : icon, index < publishSlot ? index : index + 1);
  });
  paintIcon('plus', publishSlot);

  // Canvas2D readback is top-down and straight alpha. GL expects a bottom-up premultiplied texture.
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const pixels = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width * 4; x += 4) {
      const src = y * width * 4 + x, dst = (height - 1 - y) * width * 4 + x;
      const alpha = rgba[src + 3];
      pixels[dst] = Math.round(rgba[src] * alpha / 255);
      pixels[dst + 1] = Math.round(rgba[src + 1] * alpha / 255);
      pixels[dst + 2] = Math.round(rgba[src + 2] * alpha / 255);
      pixels[dst + 3] = alpha;
    }
  }
  return pixels;
}

function buildDockTexture(atlas, width, height, scene, layer, api) {
  const iconsKey = (scene.items || []).map(item => item.icon).join(',');
  const cacheKey = [
    width, height, scene.canvasWidth, scene.canvasHeight,
    scene.layoutWidth, scene.layoutHeight, scene.rpx,
    scene.publishSlot, iconsKey, layer,
  ].join(':');
  if (texturePixelCache.has(cacheKey)) {
    const cached = texturePixelCache.get(cacheKey);
    texturePixelCache.delete(cacheKey);
    texturePixelCache.set(cacheKey, cached);
    return cached;
  }
  const pixels = computeDockLayerPixels(atlas, width, height, scene, layer, api);
  if (texturePixelCache.size >= MAX_CACHED_TEXTURES) {
    const oldest = texturePixelCache.keys().next().value;
    texturePixelCache.delete(oldest);
  }
  texturePixelCache.set(cacheKey, pixels);
  return pixels;
}

function clearDockTextureCache() {
  texturePixelCache.clear();
  sharedAtlas = null;
  sharedAtlasPromise = null;
  lastTextureHost = null;
}

module.exports = {
  ATLAS, loadDockTexture, getCachedDockAtlas, buildDockTexture, clearDockTextureCache,
  HIGHLIGHT_BLUR, TOP_HIGHLIGHT, BOTTOM_HIGHLIGHT,
  EDGE_WIDTH, SIDE_STOPS, EDGE_STOPS, INSET_SHADOW_COLOR, INSET_SHADOWS,
};
