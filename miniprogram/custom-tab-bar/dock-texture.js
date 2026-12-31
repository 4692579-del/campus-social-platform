// Exact rasterizations of /images/tab-bar SVGs. Each atlas cell is 192 × 192 px.
const ICONS = ['home', 'home-active', 'paper-plane', 'paper-plane-active',
  'plus', 'bell', 'bell-active', 'search', 'search-active'];
const CELL = 192;
const ATLAS = '/images/tab-bar/tab-icons.png';
const INSET_RPX = 10;
const ICON_RPX = 44;
const { regularGlass } = require('../utils/regular-glass/material');
const { raster } = require('../utils/regular-glass/field');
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

// Use the same Regular Glass light field as menus. Only its premultiplied
// rim and shadows go into GL. The live page stays in the native view.
function buildOutlineTexture(width, height, scene) {
  const { layoutWidth: w, layoutHeight: h, canvasWidth, padX, padY } = scene;
  const glass = regularGlass(w, h, width / canvasWidth, undefined, Infinity);
  const bytes = raster({ ...glass, pad: padX, padY }, width, height);
  const rows = new Uint32Array(bytes.buffer);
  for (let y = 0; y < (height >> 1); y++) {
    let a = y * width, b = (height - 1 - y) * width;
    for (let x = 0; x < width; x++, a++, b++) {
      const value = rows[a];
      rows[a] = rows[b];
      rows[b] = value;
    }
  }
  return bytes;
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
  const slotWidth = (layoutWidth - 2 * inset) / (items.length + Number(!scene.metricKey));
  const centerAt = slot => inset + (slot + .5) * slotWidth;
  const paintIcon = (name, slot) => {
    const cell = ICONS.indexOf(name);
    if (cell < 0) throw new Error('图标纹理缺少 ' + name);
    ctx.drawImage(atlas, cell * CELL, 0, CELL, CELL,
      centerAt(slot) - iconSize / 2, (layoutHeight - iconSize) / 2, iconSize, iconSize);
  };
  if (scene.metricKey) {
    // Draw both rows into the same optical plane. The shader samples the
    // active atlas at displaced coordinates, even between two columns.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = layer === 'active' ? '#0088FF' : '#59616d';
    const font = ' -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    items.forEach(({ label, value, vector }, index) => {
      const x = centerAt(index);
      if (vector) {
        ctx.save();
        ctx.translate(x-iconSize/2,layoutHeight/2-40*rpx);
        ctx.scale(iconSize/vector.size,iconSize/vector.size);
        ctx.translate(-vector.origin,-vector.origin);
        ctx.fillStyle = ctx.strokeStyle = '#0088FF';
        ctx.lineJoin = 'round';
        const solid = layer === 'active';
        const paths = solid ? vector.solid : vector.paths;
        for (const [i,path] of paths.entries()) {
          if (solid && vector.cutout && i===1) ctx.globalCompositeOperation='destination-out';
          ctx.beginPath();
          for (const [op,...args] of path) ctx[op](...args);
          ctx.fill();
          if (vector.stroke) { ctx.lineWidth=vector.stroke; ctx.stroke(); }
        }
        ctx.restore();
        ctx.font = '600 ' + (24*rpx) + 'px' + font;
        ctx.fillText(label,x,layoutHeight/2+24*rpx);
        return;
      }
      ctx.font = '500 ' + (24*rpx) + 'px' + font;
      ctx.fillText(label, x, layoutHeight/2 - 24*rpx);
      ctx.font = '600 ' + (40*rpx) + 'px' + font;
      ctx.fillText(String(value), x, layoutHeight/2 + 17*rpx, slotWidth*.81);
    });
  } else {
    items.forEach(({ icon }, index) => {
      paintIcon(layer === 'active' ? icon + '-active' : icon, index < publishSlot ? index : index + 1);
    });
    paintIcon('plus', publishSlot);
  }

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
  // Per-account numbers live only in this component's GL textures.
  if (scene.metricKey && layer !== 'outline') return computeDockLayerPixels(atlas, width, height, scene, layer, api);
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
};
