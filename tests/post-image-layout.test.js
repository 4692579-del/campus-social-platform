const { runSource } = require('./helpers/vm-source');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const layout = require('../miniprogram/utils/post-image-layout');
const { applyPageData } = require('./helpers/post-actions-fixture');

test('视频播放面铺满细小取整缝隙，但保留横竖比例明显不同的画框留白', () => {
  const size = { width: 1920, height: 1080 };
  assert.equal(layout.videoSurfaceStyle(628, 353.25, size), 'width:100%;height:100%;');
  assert.equal(layout.videoSurfaceStyle(628, 352, size), 'width:100%;height:100%;');
  assert.equal(layout.videoSurfaceStyle(540, 405, size), 'width:100%;height:75%;');
  assert.equal(layout.videoSurfaceStyle(540, 405, { width: 1080, height: 1920 }), 'width:42.19%;height:100%;');
  assert.equal(layout.videoSurfaceStyle(540, 405, { width: 200, height: 0 }), '');
  assert.equal(layout.videoSurfaceStyle(540, 405), '');
});

test('单图遵循 X MediaSingle 与 Cui 安全区间 [0.42, 2.50]：常规零裁切、竖图缩宽、极端长图/全景触发保护与角标', () => {
  const normal = [
    ['layout-wide', 1600, 900],
    ['layout-21x9', 2520, 1080],
    ['layout-square', 1000, 1000],
    ['layout-square-alt', 901, 901],
    ['layout-portrait', 900, 1200],
    ['layout-long', 900, 1600],
    ['layout-tall-1to2', 1024, 2048],
  ];
  const values = normal.map(([file, w, h]) => { layout.rememberSize(file, w, h); return layout.imageLayout([file]); });
  assert.equal(values[0].galleryWidth, 100);
  assert.equal(values[0].galleryHeight, 330.75);
  assert.equal(values[1].galleryWidth, 100);
  assert.equal(values[1].singleBadge, '');
  // 同比例不同分辨率渲染完全一致
  assert.deepEqual(values[2], values[3]);
  assert.equal(values[2].galleryHeight, 588);
  assert.ok(values[0].galleryHeight < values[2].galleryHeight && values[2].galleryHeight < values[4].galleryHeight);
  // 9:16 与 1:2 竖图在 840rpx 封顶并按比例缩宽，零裁切无角标
  assert.equal(values[5].galleryHeight, 840);
  assert.ok(values[5].galleryWidth < 100);
  assert.equal(values[6].galleryHeight, 840);
  assert.ok(values[6].galleryWidth < values[5].galleryWidth);
  for (let i = 0; i < normal.length; i++) {
    assert.equal(values[i].singleBadge, '');
    assert.equal(values[i].mediaOverflows, false);
    assert.ok(Math.abs(588 * values[i].galleryWidth / 100 / values[i].galleryHeight - normal[i][1] / normal[i][2]) < .002);
  }
  // 详情主帖 686rpx 列宽、900rpx 竖图上限
  const detailSquare = layout.imageLayout(['layout-square'], true);
  assert.equal(detailSquare.galleryHeight, 686);
  assert.equal(detailSquare.galleryWidth, 100);
  const detailLong = layout.imageLayout(['layout-long'], true);
  assert.equal(detailLong.galleryHeight, 900);
  assert.ok(detailLong.galleryWidth < 100);

  // Cui 极端比例保护：1:3 钳位至 0.42 并标「长图」，4:1 钳位至 2.50 并标「全景」
  layout.rememberSize('single-extreme-tall', 600, 1800);
  const tall = layout.imageLayout(['single-extreme-tall']);
  assert.equal(tall.galleryHeight, 840);
  assert.equal(tall.galleryWidth, 60);
  assert.equal(tall.singleBadge, '长图');

  layout.rememberSize('single-extreme-wide', 4000, 1000);
  const pano = layout.imageLayout(['single-extreme-wide']);
  assert.equal(pano.galleryWidth, 100);
  assert.equal(pano.galleryHeight, 235.2);
  assert.equal(pano.singleBadge, '全景');
});

test('X 2026 双图 Nh 决策：方/竖图零滚动并排、全横图转 20:17 横向轮播，且呈现顺序敏感翻转效应', () => {
  layout.rememberSize('x2-sq-a', 1080, 1080);
  layout.rememberSize('x2-sq-b', 901, 901);
  const sq2 = layout.imageLayout(['x2-sq-a', 'x2-sq-b']);
  assert.equal(sq2.mediaOverflows, false);
  assert.equal(sq2.galleryHeight, 290);
  assert.deepEqual(sq2.photoFrames, [{ widthRpx: 290, height: 290 }, { widthRpx: 290, height: 290 }]);

  // 3:4 × 2（MKBHD 实测案例）：零滚动并排，右缘与 588rpx 严格齐平
  layout.rememberSize('x2-p34-a', 3072, 4096);
  layout.rememberSize('x2-p34-b', 3072, 4096);
  const p34 = layout.imageLayout(['x2-p34-a', 'x2-p34-b']);
  assert.equal(p34.mediaOverflows, false);
  assert.equal(p34.photoFrames[0].widthRpx + layout.STRIP_GAP_RPX + p34.photoFrames[1].widthRpx, 588);
  assert.equal(p34.photoFrames[0].height, p34.photoFrames[1].height);

  // 9:16 × 2：Oh 放大高于 0.68 基准并排零滚动展示
  layout.rememberSize('x2-p916-a', 1080, 1920);
  layout.rememberSize('x2-p916-b', 1080, 1920);
  const p916 = layout.imageLayout(['x2-p916-a', 'x2-p916-b']);
  assert.equal(p916.mediaOverflows, false);
  assert.ok(p916.galleryHeight > 588 * 0.68);
  assert.equal(p916.photoFrames[0].widthRpx + layout.STRIP_GAP_RPX + p916.photoFrames[1].widthRpx, 588);

  // 16:9 × 2：Th = 25% < 33%，kh 拒绝压扁，保持 0.68 基准进入横向轮播且每卡 20:17
  layout.rememberSize('x2-w169-a', 1920, 1080);
  layout.rememberSize('x2-w169-b', 1920, 1080);
  const w169 = layout.imageLayout(['x2-w169-a', 'x2-w169-b']);
  assert.equal(w169.mediaOverflows, true);
  assert.equal(w169.galleryHeight, 399.84);
  assert.equal(w169.photoFrames[0].widthRpx, 470.4);
  assert.equal(w169.photoFrames[1].widthRpx, 470.4);
  assert.ok(Math.abs(w169.photoFrames[0].widthRpx / w169.photoFrames[0].height - 20 / 17) < .002);

  // 顺序敏感翻转：[16:9, 1:1] 触发轮播，[1:1, 16:9] 触发零滚动并排
  const wideFirst = layout.imageLayout(['x2-w169-a', 'x2-sq-a']);
  const squareFirst = layout.imageLayout(['x2-sq-a', 'x2-w169-a']);
  assert.equal(wideFirst.mediaOverflows, true);
  assert.equal(wideFirst.galleryHeight, 399.84);
  assert.equal(squareFirst.mediaOverflows, false);
  assert.ok(squareFirst.galleryHeight < wideFirst.galleryHeight);
  assert.equal(squareFirst.photoFrames[0].widthRpx + layout.STRIP_GAP_RPX + squareFirst.photoFrames[1].widthRpx, 588);
});

test('X 2026 3-9 图 Nh（Ah 抬高露边、等高混排）与 Cui 护栏（行高上限 1.10、最小卡宽 28% 及引用模式）', () => {
  // 3 张 9:16 竖图（NASA 实测案例）：Ah 抬高高度使第 2 张右缘裁切约 33%，但受 1.10 上限约束
  const tall3 = ['x3-a', 'x3-b', 'x3-c'];
  tall3.forEach(id => layout.rememberSize(id, 1080, 1920));
  const nasa3 = layout.imageLayout(tall3);
  assert.equal(nasa3.mediaOverflows, true);
  assert.ok(nasa3.galleryHeight > 399.84 && nasa3.galleryHeight <= 588 * 1.10 + 0.1);
  assert.ok(nasa3.photoFrames.every(frame => frame.height === nasa3.galleryHeight));
  const visibleSecond = 588 - nasa3.photoFrames[0].widthRpx - layout.STRIP_GAP_RPX;
  const clippedFrac = 1 - visibleSecond / nasa3.photoFrames[1].widthRpx;
  assert.ok(clippedFrac >= 0.32 && clippedFrac <= 0.34);

  // SpaceX 4 图横竖混排 [3:2, 2:3, 2:3, 3:2]：全部严格等高，横图 20:17，竖图零裁切
  const spacex = [['sx-0', 4000, 2666], ['sx-1', 2390, 3585], ['sx-2', 2000, 3000], ['sx-3', 3961, 2640]];
  spacex.forEach(([id, w, h]) => layout.rememberSize(id, w, h));
  const sxLayout = layout.imageLayout(spacex.map(([id]) => id));
  assert.equal(sxLayout.mediaOverflows, true);
  assert.equal(sxLayout.galleryHeight, 399.84);
  assert.ok(sxLayout.photoFrames.every(frame => frame.height === 399.84));
  assert.equal(sxLayout.photoFrames[0].widthRpx, 470.4);
  assert.ok(Math.abs(sxLayout.photoFrames[1].widthRpx / sxLayout.photoFrames[1].height - 2 / 3) < .002);

  // Cui 9 图混排 + 极端比例护栏（最小宽 28% + 长图/全景角标）
  const nine = [
    ['c9-0', 1920, 1080], ['c9-1', 600, 1800], ['c9-2', 4000, 1000],
    ['c9-3', 1080, 1350], ['c9-4', 1080, 1080], ['c9-5', 1600, 1200],
    ['c9-6', 1080, 1920], ['c9-7', 1280, 720], ['c9-8', 900, 1200],
  ];
  nine.forEach(([id, w, h]) => layout.rememberSize(id, w, h));
  const nineLayout = layout.imageLayout(nine.map(([id]) => id));
  assert.equal(nineLayout.photoFrames.length, 9);
  assert.equal(nineLayout.mediaOverflows, true);
  assert.ok(nineLayout.photoFrames.every(frame => frame.height === nineLayout.galleryHeight));
  assert.ok(nineLayout.photoFrames[1].widthRpx >= Math.floor(588 * 0.28));
  assert.equal(nineLayout.photoFrames[0].badge, undefined);
  assert.equal(nineLayout.photoFrames[1].badge, '长图');
  assert.equal(nineLayout.photoFrames[2].badge, '全景');

  // 引用模式遵循 X Vh=0.85 / Uh=0.66 与 640rpx 竖图上限
  const quoteWide = layout.imageLayout(['sx-0', 'sx-1', 'sx-2'], false, 520, { quote: true });
  assert.ok(quoteWide.galleryHeight <= 520 * 0.66 + 0.1);
  assert.ok(Math.abs(quoteWide.galleryHeight - 520 * 0.68 * 0.85) < 0.2);
});

test('无效尺寸不污染缓存，极端图片有可见边界，尺寸缓存有数量上限', () => {
  for (const size of [[0, 1], [-1, 10], [NaN, 100], [100, Infinity], ['100', 100], [1000001, 1]])
    assert.equal(layout.rememberSize('invalid-size', ...size), false);
  assert.deepEqual(layout.imageLayout(['invalid-size']), { galleryWidth: 100, galleryHeight: 441, mediaOverflows: false, singleBadge: '' });
  for (const [w, h] of [[1, 1000000], [1000000, 1]]) {
    layout.rememberSize('extreme-size', w, h);
    const value = layout.imageLayout(['extreme-size']);
    assert.ok(value.galleryWidth > 0 && value.galleryHeight > 0 && value.galleryHeight <= 840);
    assert.ok(value.singleBadge === '长图' || value.singleBadge === '全景');
  }
  layout.rememberSize('evict-first', 1, 1);
  for (let i = 0; i < 256; i++) layout.rememberSize('cache-' + i, 100, 100);
  assert.equal(layout.imageLayout(['evict-first']).galleryHeight, 441);
});

function fixture(files) {
  let definition; const writes = [];
  runSource('miniprogram/components/square-post/index.js', {
    Component: value => { definition = value; },
    require: name => name.endsWith('/post-media') ? require('../miniprogram/utils/post-media') : layout,
    wx: {},
  });
  const c = { ...definition.methods, data: { ...structuredClone(definition.data), post: { _id: 'test', images: files } },
    setData(value) { writes.push(value); applyPageData(this.data, value); } };
  definition.observers['post.images'].call(c, files);
  return { c, writes, definition, load(file, width, height) { c.photoLoaded({ currentTarget: { dataset: { file } }, detail: { width, height } }); } };
}

test('真实图片加载后仅修正几何，不重写图片源；同组点赞/时间更新与重复load不触发重绘', () => {
  const f = fixture(['loaded-first', 'loaded-second']);
  const files = f.c.data.imageFiles;
  f.load('loaded-first', 1920, 1080);
  f.load('loaded-second', 1920, 1080);
  assert.deepEqual(Object.keys(f.writes.at(-1)), ['photoFrames[1]']);
  const count = f.writes.length;
  f.load('loaded-first', 1920, 1080);
  f.load('not-current', 100, 200);
  f.definition.observers['post.images'].call(f.c, ['loaded-first', 'loaded-second']);
  assert.equal(f.writes.length, count);
  assert.equal(f.c.data.imageFiles, files);
});

test('隐藏期首次解码延迟到返回时修正，保留轮播索引和节点；卸载及已替换图片的迟到事件无效', () => {
  const f = fixture(['hidden-first', 'hidden-second']);
  f.c.imageChanged({ detail: { current: 1 } });
  const files = f.c.data.imageFiles, count = f.writes.length;
  f.definition.pageLifetimes.hide.call(f.c);
  f.load('hidden-first', 900, 1200);
  f.load('hidden-second', 900, 1200);
  assert.equal(f.writes.length, count);
  f.definition.pageLifetimes.show.call(f.c);
  assert.equal(f.c.data.mediaOverflows, false);
  assert.equal(f.c.data.galleryHeight, 386.67);
  assert.equal(f.c.data.imageIndex, 1);
  assert.equal(f.c.data.imageFiles, files);
  const oldCount = f.writes.length;
  f.definition.pageLifetimes.hide.call(f.c); f.definition.pageLifetimes.show.call(f.c);
  assert.equal(f.writes.length, oldCount);
  f.definition.observers['post.images'].call(f.c, ['replacement']);
  const replacement = f.c.data.imageFiles;
  f.load('hidden-first', 2000, 500);
  assert.equal(f.c.data.imageFiles, replacement);
  f.definition.lifetimes.detached.call(f.c);
  const final = f.writes.length;
  f.load('replacement', 1000, 1000);
  assert.equal(f.writes.length, final);
});

test('已测量的公开图片在其他卡片立即复用尺寸，详情使用自身可用宽度', () => {
  const first = fixture(['shared-photo']), second = fixture(['shared-photo']);
  first.load('shared-photo', 1600, 900); second.load('shared-photo', 1600, 900);
  assert.equal(second.c.data.galleryHeight, first.c.data.galleryHeight);
  const third = fixture(['shared-photo']);
  assert.equal(third.c.data.galleryHeight, first.c.data.galleryHeight);
  second.c.data.detail = true; second.definition.observers.detail.call(second.c);
  assert.ok(second.c.data.galleryHeight > first.c.data.galleryHeight);
});

test('图视频混排与 4-9 图均以统一行高与 aspectFill 展示，滑动更新索引不重建媒体源', () => {
  const f = fixture([]);
  const media = [
    { type: 'image', fileID: 'mixed-wide-photo' },
    { type: 'video', fileID: 'mixed-portrait-video', width: 900, height: 1600 },
    { type: 'video', fileID: 'mixed-wide-video', width: 1280, height: 720 },
  ];
  f.definition.observers['post.media'].call(f.c, media);
  const files = f.c.data.imageFiles;
  f.load(media[0].fileID, 1600, 900);
  const { galleryHeight, photoFrames } = f.c.data;
  assert.equal(f.c.data.photoStrip, false);
  assert.equal(f.c.data.mediaStrip, true);
  assert.equal(f.c.data.mediaOverflows, true);
  assert.ok(photoFrames.every(frame => frame.height === galleryHeight));
  assert.equal(f.c.data.imageFiles, files);
  f.c.mediaScrolled({ detail: { scrollLeft: 160, scrollWidth: 900 } });
  assert.equal(f.c.data.galleryHeight, galleryHeight);
  assert.equal(f.c.data.imageFiles, files);
  assert.deepEqual(Object.keys(f.writes.at(-1)), ['imageIndex']);
  assert.equal(f.writes.at(-1).imageIndex, 1);

  // 4-9 纯图轮播同样在越过卡片中线时更新 imageIndex 以驱动右上计数胶囊，且不改图片源
  const five = ['p5-0', 'p5-1', 'p5-2', 'p5-3', 'p5-4'];
  five.forEach(id => layout.rememberSize(id, 1600, 1200));
  const f5 = fixture(five);
  assert.equal(f5.c.data.photoStrip, true);
  assert.equal(f5.c.data.mediaOverflows, true);
  f5.c.mediaScrolled({ detail: { scrollLeft: 260, scrollWidth: 1400 } });
  assert.equal(f5.c.data.imageIndex, 1);
  assert.deepEqual(Object.keys(f5.writes.at(-1)), ['imageIndex']);
});

test('动态卡片模板统一使用 aspectFill、同节点 scroll-x="{{mediaOverflows}}"、极端角标与 4+ 图计数胶囊', () => {
  const markup = fs.readFileSync('miniprogram/components/square-post/index.wxml', 'utf8');
  const css = fs.readFileSync('miniprogram/components/square-post/index.wxss', 'utf8');
  assert.doesNotMatch(markup, /scaleToFill/);
  assert.match(markup, /scroll-x="{{mediaOverflows}}"/);
  assert.match(markup, /class="post-media-badge"/);
  assert.match(markup, /wx:if="{{mediaStrip && mediaOverflows && imageFiles\.length >= 4}}" class="post-media-counter"/);
  assert.match(css, /\.post-image-track \.post-image-strip-item\s*\{[^}]*--post-media-radius:\s*20rpx;/);
  assert.match(css, /\.post-image-strip-item\.has-gap\s*\{\s*margin-left:\s*8rpx;\s*\}/);
});
