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

test('单图按真实比例展示：横图矮、方图适中、竖图较高，长图收窄且保留完整比例', () => {
  const sizes = [['layout-wide', 1600,900], ['layout-square',1000,1000], ['layout-portrait',900,1200], ['layout-long',900,1600]];
  const values = sizes.map(([file,w,h]) => { layout.rememberSize(file,w,h); return layout.imageLayout([file]); });
  assert.equal(values[0].galleryWidth, 100); assert.equal(values[1].galleryHeight, 602);
  assert.ok(values[0].galleryHeight < values[1].galleryHeight && values[1].galleryHeight < values[2].galleryHeight);
  assert.equal(values[3].galleryHeight, 840); assert.ok(values[3].galleryWidth < 100);
  for (let i=0;i<sizes.length;i++) assert.ok(Math.abs(602 * values[i].galleryWidth / 100 / values[i].galleryHeight - sizes[i][1] / sizes[i][2]) < .001);
  const detail = layout.imageLayout(['layout-square'], true);
  assert.equal(detail.galleryHeight, 702); assert.equal(detail.galleryWidth, 100);
});

test('多图轮播高度稳定，横图和竖图分别以各自的长宽比确定帧尺寸', () => {
  layout.rememberSize('carousel-first',1600,900); layout.rememberSize('carousel-second',900,1600);
  const value = layout.imageLayout(['carousel-first','carousel-second']);
  assert.equal(value.galleryWidth,100); assert.equal(value.galleryHeight,360);
  const [wide, tall] = value.photoFrames;
  assert.ok(Math.abs(wide.widthRpx / wide.height - 1600 / 900) < .001);
  assert.ok(Math.abs(tall.widthRpx / tall.height - 900 / 1600) < .001);
  assert.ok(wide.widthRpx > tall.widthRpx && wide.height < tall.height);
  layout.rememberSize('carousel-second',1000,1000);
  const updated = layout.imageLayout(['carousel-first','carousel-second']);
  assert.equal(updated.galleryHeight, value.galleryHeight);
  assert.deepEqual(updated.photoFrames[0], wide);
  assert.notDeepEqual(updated.photoFrames[1], tall);
  const portrait = layout.imageLayout(['layout-portrait','carousel-first']);
  assert.equal(portrait.galleryHeight,640);
});

test('无效尺寸不污染缓存，极端图片有可见边界，尺寸缓存有数量上限', () => {
  for (const size of [[0,1],[-1,10],[NaN,100],[100,Infinity],['100',100],[1000001,1]])
    assert.equal(layout.rememberSize('invalid-size',...size),false);
  assert.deepEqual(layout.imageLayout(['invalid-size']), {galleryWidth:100,galleryHeight:451.5});
  for (const [w,h] of [[1,1000000],[1000000,1]]) {
    layout.rememberSize('extreme-size',w,h); const value=layout.imageLayout(['extreme-size']);
    assert.ok(value.galleryWidth>0 && value.galleryHeight>0 && value.galleryHeight<=840);
  }
  layout.rememberSize('evict-first',1,1);
  for(let i=0;i<256;i++)layout.rememberSize('cache-'+i,100,100);
  assert.equal(layout.imageLayout(['evict-first']).galleryHeight,451.5);
});

function fixture(files) {
  let definition; const writes=[];
  vm.runInNewContext(fs.readFileSync('miniprogram/components/square-post/index.js','utf8'), {
    Component: value=>{definition=value;}, require:name=>name.endsWith('/post-media') ? require('../miniprogram/utils/post-media') : layout, wx:{},
  });
  const c={...definition.methods,data:{...structuredClone(definition.data),post:{_id:'test',images:files}},setData(value){writes.push(value);applyPageData(this.data,value);}};
  definition.observers['post.images'].call(c,files);
  return {c,writes,definition,load(file,width,height){c.photoLoaded({currentTarget:{dataset:{file}},detail:{width,height}});}};
}

test('真实图片加载后仅修正尺寸，不重写图片源；同组点赞/时间更新与重复load不触发重绘', () => {
  const f=fixture(['loaded-first','loaded-second']); const files=f.c.data.imageFiles;
  f.load('loaded-first',1200,900);
  f.load('loaded-second',900,1600);
  assert.deepEqual(Object.keys(f.writes.at(-1)), ['photoFrames[1]']);
  const count=f.writes.length;
  f.load('loaded-first',1200,900);
  f.load('not-current',100,200);
  f.definition.observers['post.images'].call(f.c,['loaded-first','loaded-second']);
  assert.equal(f.writes.length,count); assert.equal(f.c.data.imageFiles,files);
});

test('隐藏期首次解码延迟到返回时修正，保留轮播索引和节点；卸载及已替换图片的迟到事件无效', () => {
  const f=fixture(['hidden-first','hidden-second']); f.c.imageChanged({detail:{current:1}});
  const files=f.c.data.imageFiles, count=f.writes.length;
  f.definition.pageLifetimes.hide.call(f.c); f.load('hidden-first',900,1200);
  assert.equal(f.writes.length,count);
  f.definition.pageLifetimes.show.call(f.c); assert.equal(f.c.data.galleryHeight,640); assert.equal(f.c.data.imageIndex,1);
  assert.equal(f.c.data.imageFiles,files);
  const oldCount=f.writes.length; f.definition.pageLifetimes.hide.call(f.c);f.definition.pageLifetimes.show.call(f.c);
  assert.equal(f.writes.length,oldCount);
  f.definition.observers['post.images'].call(f.c,['replacement']); const replacement=f.c.data.imageFiles;
  f.load('hidden-first',2000,500); assert.equal(f.c.data.imageFiles,replacement);
  f.definition.lifetimes.detached.call(f.c); const final=f.writes.length; f.load('replacement',1000,1000);
  assert.equal(f.writes.length,final);
});

test('已测量的公开图片在其他卡片立即复用尺寸，详情使用自身可用宽度', () => {
  const first=fixture(['shared-photo']), second=fixture(['shared-photo']);
  first.load('shared-photo',1600,900); second.load('shared-photo',1600,900);
  assert.equal(second.c.data.galleryHeight,first.c.data.galleryHeight);
  const third=fixture(['shared-photo']); assert.equal(third.c.data.galleryHeight,first.c.data.galleryHeight);
  second.c.data.detail=true;second.definition.observers.detail.call(second.c);
  assert.ok(second.c.data.galleryHeight>first.c.data.galleryHeight);
});

test('图视频混排以共同高度完整显示，滑动维持组高和媒体源', () => {
  const f = fixture([]);
  const media = [
    { type: 'image', fileID: 'mixed-wide-photo' },
    { type: 'video', fileID: 'mixed-portrait-video', width: 900, height: 1600 },
  ];
  f.definition.observers['post.media'].call(f.c, media);
  const files = f.c.data.imageFiles;
  f.load(media[0].fileID, 1600, 900);
  const { galleryHeight, photoFrames: [photo, video] } = f.c.data;
  assert.equal(f.c.data.photoStrip, false);
  assert.equal(f.c.data.mediaStrip, true);
  assert.equal(photo.height, galleryHeight);
  assert.equal(video.height, galleryHeight);
  assert.ok(Math.abs(photo.widthRpx / photo.height - 16 / 9) < .001);
  assert.ok(Math.abs(video.widthRpx / video.height - 9 / 16) < .001);
  assert.equal(f.c.data.imageFiles, files);
  f.c.mediaScrolled({ detail: { scrollLeft: 160, scrollWidth: 600 } });
  assert.equal(f.c.data.galleryHeight, galleryHeight);
  assert.equal(f.c.data.imageFiles, files);
  assert.deepEqual(Object.keys(f.writes.at(-1)), ['imageIndex']);
  assert.equal(f.writes.at(-1).imageIndex, 1);
});

test('混排保持滚动宽度和组高，超宽照片按原比例提供独立的圆角裁切高度', () => {
  const f = fixture([]);
  const media = [
    { type: 'image', fileID: 'mixed-panorama-photo' },
    { type: 'video', fileID: 'mixed-wide-video', width: 1280, height: 720 },
  ];
  f.definition.observers['post.media'].call(f.c, media);
  const files = f.c.data.imageFiles;
  f.load(media[0].fileID, 4096, 256);
  const { galleryHeight, photoFrames: [panorama, video] } = f.c.data;
  assert.equal(galleryHeight, 280);
  assert.equal(panorama.widthRpx, 546);
  assert.equal(panorama.height, galleryHeight);
  assert.equal(panorama.imageHeight, 34.13);
  assert.equal(video.height, galleryHeight);
  assert.equal(f.c.data.imageFiles, files);

  // 宽度和组高保持不变时，新尺寸也应单独更新照片的裁切高度。
  f.load(media[0].fileID, 2048, 256);
  assert.equal(f.c.data.photoFrames[0].imageHeight, 68.25);
  assert.equal(f.c.data.galleryHeight, galleryHeight);
  assert.deepEqual(Object.keys(f.writes.at(-1)), ['photoFrames[0]']);
});

test('多视频从首帧按真实宽高排版，极宽媒体在稳定位高内留白', () => {
  const f = fixture([]);
  const media = [
    { type: 'video', fileID: 'multi-portrait-video', width: 720, height: 1280 },
    { type: 'video', fileID: 'multi-landscape-video', width: 1280, height: 720 },
  ];
  f.definition.observers['post.media'].call(f.c, media);
  const [portrait, landscape] = f.c.data.photoFrames;
  assert.equal(portrait.height, landscape.height);
  assert.ok(Math.abs(portrait.widthRpx / portrait.height - 9 / 16) < .001);
  assert.ok(Math.abs(landscape.widthRpx / landscape.height - 16 / 9) < .001);
  assert.equal(f.c.data.galleryHeight, layout.imageLayout(media.map(item => item.fileID).reverse(), false, undefined, { alignMediaHeight: true }).galleryHeight);
  layout.rememberSize('panoramic-media', 4096, 256);
  const panorama = layout.imageLayout(['panoramic-media', media[0].fileID], false, undefined, { alignMediaHeight: true });
  assert.equal(panorama.galleryHeight, 280);
  assert.equal(panorama.photoFrames[0].widthRpx, 546);
  assert.equal(panorama.photoFrames[0].height, panorama.photoFrames[1].height);
});
