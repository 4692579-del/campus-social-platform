const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { applyPageData } = require('./helpers/post-actions-fixture');
const quote = { _id: 'p_' + 'a'.repeat(40), content: '原动态全文', author: { nickname: '真实作者' }, images: ['one', 'two'] };
function fixture() {
  let definition;
  const patches = [], routes = [], events = [], toasts = [];
  vm.runInNewContext(fs.readFileSync(require.resolve('../miniprogram/components/quote-card/index.js'), 'utf-8'), {
    Component: value => { definition = value; },
    require: name => require('../miniprogram/utils/' + name.split('/').pop()),
    wx: { navigateTo: args => routes.push(args.url), showToast: args => toasts.push(args.title) },
  });
  const c = { ...definition.methods, data: { ...structuredClone(definition.data), removable: false, disabled: false },
    setData(values) { patches.push(values); applyPageData(this.data, values); }, triggerEvent(name) { events.push(name); } };
  return { c, patches, routes, events, toasts, show: () => definition.pageLifetimes.show.call(c), hide: () => definition.pageLifetimes.hide.call(c),
    set(value) { c.data.quote = value; definition.observers.quote.call(c, value); } };
}
test('引用卡片保留图片节点；点击跳到被引用详情，编辑态只能移除', () => {
  const f = fixture(); f.set(quote);
  const images = f.c.data.frames[0].images;
  f.patches.length = 0;
  f.set({ ...quote, images: [...quote.images] });
  assert.equal(f.c.data.frames[0].images, images); assert.equal(f.patches.length, 0);
  f.c.open({ currentTarget: { dataset: { id: quote._id } } }); assert.equal(f.routes[0], `/pages/square-detail/index?id=${quote._id}`);
  f.show(); f.c.data.removable = true; f.c.open({ currentTarget: { dataset: { id: quote._id } } }); assert.equal(f.routes.length, 1);
  f.c.remove(); assert.equal(f.events[0], 'remove');
  f.c.data.disabled = true; f.c.remove(); assert.equal(f.events.length, 1);
});
test('删除的引用不保留正文图片，不可见卡片不假装跳转成功', () => {
  const f = fixture(); f.set(quote); f.set({ _id: quote._id, unavailable: true });
  assert.equal(f.c.data.frames[0].content, ''); assert.equal(f.c.data.frames[0].images.length, 0);
  f.c.open({ currentTarget: { dataset: { id: quote._id } } }); assert.equal(f.routes.length, 0); assert.equal(f.toasts.length, 1);
});
test('引用图片沿用 X 2026 引用比例，按引用正文实际宽度适配，横图矮竖图高且超长图收窄', () => {
  const { rememberSize, imageLayout } = require('../miniprogram/utils/post-image-layout');
  const f = fixture(), file = 'quote-original-ratio';
  f.c.createSelectorQuery = () => ({ selectAll() { return this; }, fields() { return this; }, exec(fn) { fn([[{ width: 260, dataset: { frame: 0 } }]]); } });
  for (const [width, height] of [[1200, 600], [600, 600], [600, 1200]]) {
    rememberSize(file, width, height); f.set({ ...quote, images: [file] }); f.c.measureImages();
    const expected = imageLayout([file], false, 520, { quote: true }), row = f.c.data.frames[0];
    assert.equal(row.galleryWidth, expected.galleryWidth); assert.equal(row.galleryHeight, expected.galleryHeight);
    assert.ok(Math.abs(520 * row.galleryWidth / 100 / row.galleryHeight - width / height) < 0.002);
  }
  assert.ok(f.c.data.frames[0].galleryWidth < 100);
  // 引用双竖图零滚动并排
  rememberSize('quote-2up-a', 900, 1200); rememberSize('quote-2up-b', 900, 1200);
  f.set({ ...quote, images: ['quote-2up-a', 'quote-2up-b'] }); f.c.measureImages();
  assert.equal(f.c.data.frames[0].mediaOverflows, false);
  assert.equal(f.c.data.frames[0].photoFrames[0].widthRpx + 8 + f.c.data.frames[0].photoFrames[1].widthRpx, 520);
});
test('引用多图由原生滚动保留位置，隐藏期解码返回时只修正几何', () => {
  const f = fixture(), images = ['quote-delayed-first', 'quote-delayed-second'];
  f.set({ ...quote, images });
  const rowImages = f.c.data.frames[0].images;
  f.patches.length = 0; f.hide();
  f.c.photoLoaded({ currentTarget: { dataset: { frame: 0, file: images[0] } }, detail: { width: 600, height: 1000 } });
  assert.equal(f.patches.length, 0); f.show();
  assert.equal(f.c.data.frames[0].images, rowImages);
  const markup = fs.readFileSync('miniprogram/components/quote-card/index.wxml', 'utf8');
  const strip = markup.match(/<scroll-view[\s\S]*?<\/scroll-view>/)[0];
  assert.match(strip, /wx:key="fileID"/);
  assert.match(strip, /scroll-x="{{item\.mediaOverflows}}"/);
  assert.doesNotMatch(markup, /scaleToFill/);
  assert.doesNotMatch(strip, /scroll-left=|scroll-into-view=/);
  assert.ok(f.patches.every(patch => Object.keys(patch).every(key => /(?:gallery(?:Width|Height)|mediaOverflows|singleBadge|photoFrames(?:\[\d+\])?)$/.test(key))));
});

test('引用卡片使用 1px 极细实线与同心圆角嵌套且删除发布态 × 按钮；媒体帧与卡片统一 32rpx 边距和细描边', () => {
  const quoteMarkup = fs.readFileSync('miniprogram/components/quote-card/index.wxml', 'utf8');
  const quoteCss = fs.readFileSync('miniprogram/components/quote-card/index.wxss', 'utf8');
  const mediaFrameCss = fs.readFileSync('miniprogram/styles/post-media-frame.wxss', 'utf8');
  const postCss = fs.readFileSync('miniprogram/components/square-post/index.wxss', 'utf8');
  const commentsCss = fs.readFileSync('miniprogram/components/comments-sheet/index.wxss', 'utf8');

  // 引用卡片不再渲染发布态移除按钮与虚线拐角，但保留 .quote-border 用于 0.5px 细实线描边与像素消散
  assert.match(quoteMarkup, /class="quote-border"/);
  assert.doesNotMatch(quoteMarkup, /quote-remove|quote-border-corner|is-removable/);
  assert.match(quoteCss, /\.quote-border\s*\{[^}]*border-radius:\s*28rpx;/);
  assert.match(quoteCss, /\.quote-border::after\s*\{[^}]*width:\s*200%;[^}]*border:\s*1px solid rgba\(15,\s*20,\s*25,\s*0\.14\);[^}]*border-radius:\s*56rpx;[^}]*transform:\s*scale\(0\.5\);/);
  assert.doesNotMatch(quoteCss, /dashed|quote-remove|quote-border-corner/);
  assert.match(quoteCss, /\.quote-frame \.quote-gallery\s*\{[^}]*--post-media-radius:\s*18rpx;/);
  assert.match(quoteCss, /\.quote-entry\.is-nested\s*\{[^}]*border-radius:\s*20rpx;/);
  assert.match(quoteCss, /\.quote-entry\.is-nested::after\s*\{[^}]*width:\s*200%;[^}]*border:\s*1px solid rgba\(15,\s*20,\s*25,\s*0\.12\);[^}]*border-radius:\s*40rpx;[^}]*transform:\s*scale\(0\.5\);/);
  assert.match(quoteCss, /\.quote-entry\.is-nested \.quote-gallery[\s\S]*--post-media-radius:\s*14rpx;/);

  // 媒体帧 0.5px 极细内描边通过 200% + scale(0.5) 稳定输出，并显式复用 2 倍 --post-media-radius
  assert.match(mediaFrameCss, /\.post-media-clip::after\s*\{[^}]*width:\s*200%;[^}]*border:\s*1px solid rgba\(15,\s*20,\s*25,\s*0\.055\);[^}]*border-radius:\s*calc\(var\(--post-media-radius\) \* 2\);[^}]*transform:\s*scale\(0\.5\);/);

  // 信息流卡片、置顶行、多图轨道、详情回复排序栏与评论区统一对齐 32rpx 水平安全边距
  assert.match(postCss, /--post-padding-x:\s*32rpx;/);
  assert.match(postCss, /\.post-pin\s*\{[^}]*padding:\s*22rpx 32rpx 0 130rpx;/);
  assert.match(postCss, /--photo-track-start:\s*130rpx;/);
  assert.match(commentsCss, /\.embedded-comments-title\s*\{[^}]*padding:\s*22rpx 32rpx 18rpx;/);
  assert.match(commentsCss, /\.comment-group\s*\{[^}]*--comment-gutter:\s*32rpx;\s*--comment-reply-gutter:\s*114rpx;/);
});
