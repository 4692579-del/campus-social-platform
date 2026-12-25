const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runSource } = require('./helpers/vm-source');
const { regularGlass, faceColor, backdrop, blurRadius } = require('../miniprogram/utils/regular-glass/material');
const { contour, distance, raster, falloff } = require('../miniprogram/utils/regular-glass/field');
const { texture, edgeImage, release } = require('../miniprogram/utils/regular-glass/renderer');
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, a + ' vs ' + b);

test('Options 250 × 520 matches the gallery light uniforms at 1.5x', () => {
  const g = regularGlass(250, 520, 1.5);
  near(g.extent, 48.91728);
  near(g.rim, .666667);
  near(g.side, -.275637);
  near(g.key, 0);
  near(g.bias, -.25);
  near(g.opacity, .12);
  near(g.shadow, 24);
  near(g.bleed, 87.5);
  near(g.base, 5);
  near(g.fill, 8);
  near(blurRadius(g, -125), 4);
  near(blurRadius(g, -1), 2);
  near(blurRadius(g, -.5), 2.25);
  near(blurRadius(g, 0), 5);
  near(g.scale, .25);
});

test('short side and DPR select distinct blur, shadow, stroke and light spreads', () => {
  const small = regularGlass(143, 44, 2);
  assert.equal(small.r, 22);
  assert.equal(small.oval, 0);
  near(small.opacity, .012);
  near(small.rim, .5);
  near(small.key, Math.cos(80 * Math.PI / 180));
  assert.equal(backdrop(small).weight, 0);
  const medium = regularGlass(112, 143, 3);
  near(medium.t, .5);
  near(medium.rim, 1.6 / 3);
  near(medium.bias, -.3);
  near(medium.shadow, 14);
  near(medium.opacity, .066);
  near(medium.diffuse, Math.cos((80 + 10 / 6) * .65 * Math.PI / 180));
  assert.equal(regularGlass(500, 500, 2).bleed, 160);
  assert.notEqual(backdrop(regularGlass(143, 81, 2, 3)).filter, backdrop(regularGlass(143, 81, 2, 13)).filter);
});

test('Rec.709, pre-matrix complement, fourth-power bleed and lighten/normal fill', () => {
  const g = regularGlass(250, 520, 1.5);
  const gray = x => [x, x, x];
  const y = .5 * .8 + .5 * .4;
  const primary = .52 + .504 * y * (1 - .06 * y);
  const face = d => faceColor(g, gray(.8), gray(.4), gray(.6), d)[0];
  near(face(1), primary);
  near(face(0), primary + (.96 - primary) * .5 * primary ** 4);
  near(face(.5) - primary, (face(0) - primary) / 4);
  const dark = .05 * .2 + .95 * .8;
  near(faceColor(g, gray(.2), gray(.8), gray(0), 1)[0], .52 + .504 * dark * (1 - .06 * dark));
  const blue = [153 / 255, 204 / 255, 250 / 255];
  const result = faceColor(g, blue, blue, blue, -10);
  near(result[0] * 255, 189.966, .15);
  near(result[1] * 255, 241.596, .15);
});

test('native clip follows the zero isocontour, including short and circular controls', () => {
  for (const [w, h] of [[250, 520], [143, 81], [143, 117], [44, 44], [81, 143]]) {
    const g = regularGlass(w, h, 3);
    near(distance(g, 0, 0), -Math.min(w, h) / 2);
    const points = contour(g).matchAll(/([\d.]+)% ([\d.]+)%/g);
    let count = 0;
    for (const [, x, y] of points) {
      near(distance(g, Math.abs(x / 100 - .5) * w, Math.abs(y / 100 - .5) * h), 0, .025);
      count++;
    }
    assert.equal(count, 132);
  }
});

test('transparent centre, white key/fill, dark exterior rim, offset inner ring and drop shadow', () => {
  const g = regularGlass(200, 160, 2);
  const w = (200 + g.pad * 2) * 2, h = (160 + g.pad * 2) * 2;
  const data = raster(g, w, h);
  const at = (x, y, channel = 3) => data[4 * ((h / 2 + 2 * y) * w + w / 2 + 2 * x) + channel];
  assert.equal(at(0, 0), 0);
  assert.ok(at(0, -80, 0) > at(0, -78, 0) && at(0, -78, 0) > 0);
  assert.ok(at(0, 79.5, 0) > 0);
  assert.ok(at(100, 0) > at(103, 0));
  assert.equal(at(100, 0, 0), 0);
  assert.ok(at(0, -70) > at(0, 70));
  assert.ok(at(0, 86) > at(0, -86) && at(0, -86) > at(0, -100));
  near(falloff(.5) + falloff(-.5), 1);
});

test('failed GPU setup stays on CPU, reuses optical textures across blur settings and evicts old sizes', () => {
  let attempts = 0;
  const api = { createOffscreenCanvas() { attempts++; throw Error('no GPU'); } };
  const get = (w, blur) => texture(api, regularGlass(w, 81, 3, blur));
  const first = get(143, 8);
  assert.equal(first, get(143, 13));
  assert.ok(first.bytes.some(alpha => alpha > 0));
  for (let i = 0; i < 6; i++) get(150 + i);
  assert.notEqual(first, get(143));
  assert.equal(attempts, 1);
  const last = get(143);
  release();
  assert.notEqual(last, get(143));
  release();
});

test('floating sheets use their measured short side, unsubscribe on detach and ignore late measurements', () => {
  const root = path.resolve(__dirname, '../miniprogram/components/regular-glass');
  let def, callback;
  const wx = { getWindowInfo: () => ({ pixelRatio: 2, windowWidth: 375 }), setStorageSync() {},
    arrayBufferToBase64: data => Buffer.from(data).toString('base64') };
  runSource(path.join(root, 'index.js'), { wx, require: id => require(path.join(root, id)), Component: value => { def = value; } });
  const writes = [];
  function mount(props) {
    const view = { data: { fixed: true, ...props }, ...def.methods,
      setData(patch) { writes.push(patch); Object.assign(this.data, patch); },
      createSelectorQuery() { return { select() { return this; }, fields() { return this; }, exec(fn) { callback = fn; } }; } };
    def.lifetimes.attached.call(view);
    def.lifetimes.ready.call(view);
    return view;
  }
  const sheet = mount({ sheet: true });
  callback([{ width: '410px', height: '246px' }]);
  assert.equal(writes.length, 1);
  assert.match(sheet.data.paint, /--radius:32px;.*--bleed:blur\(86\.10px\).*--contour:polygon\(calc\(100% - .*--cut:113px;.*--tile-display:block;.*--edge-ready:1;/);
  sheet.measure();
  callback([{ width: '410px', height: '246px' }]);
  assert.equal(writes.length, 1);
  const circle = mount({ sizeRpx: 70, pill: true });
  assert.match(circle.data.paint, /--radius:17.5px;/);
  const measured = mount({ pill: true });
  callback([{ width: '322.5px', height: '204px' }]);
  assert.equal(measured._width, 322.5);
  assert.equal(measured._height, 204);
  measured.measure();
  for (const view of [circle, measured, sheet]) def.lifetimes.detached.call(view);
  callback([{ width: 250, height: 80 }]);
  require('../miniprogram/utils/dock-blur').saveBlur(wx, 12);
  assert.equal(writes.length, 3);
  release();
});

test('each popover uses one persistent native glass face with no late canvas swap', () => {
  const root = path.resolve(__dirname, '../miniprogram');
  const template = fs.readFileSync(path.join(root, 'templates/post-popover.wxml'), 'utf8');
  assert.match(template, /<regular-glass class="post-regular-glass"/);
  assert.doesNotMatch(template, /dock-glass-surface|menu.kind === 'post-actions'/);
  assert.equal(require('../miniprogram/app.json').usingComponents['regular-glass'], '/components/regular-glass/index');
  const view = fs.readFileSync(path.join(root, 'components/regular-glass/index.wxml'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'components/regular-glass/index.wxss'), 'utf8');
  assert.doesNotMatch(view, /canvas|wx:if|moving|painted/);
  assert.doesNotMatch(template, /menu\.opened|moving=/);
  assert.match(css, /backdrop-filter: var\(--transfer/);
  assert.match(css, /clip-path: var\(--contour\)/);
  assert.match(css, /background-image: var\(--edge-background, var\(--edge-image/);
  assert.match(css, /@keyframes menu-edge[\s\S]*62%, 100% \{ opacity: 1/);
  assert.doesNotMatch(css, /is-static|is-painted|transition:\s*(?:all|filter|backdrop-filter)/);
  assert.match(css, /alert-disappear 404ms linear both/);
  assert.doesNotMatch(css, /border-image[\w-]*\s*:/);
  assert.match(css, /\.tile \{[\s\S]*background-image: var\(--edge-image, none\)/);
  assert.match(view, /class="tile tile-\{\{item\}\}"/);
  let def;
  runSource(path.join(root, 'components/regular-glass/index.js'), { require: id => require(path.join(root, 'components/regular-glass', id)), Component: value => { def = value; } });
  assert.deepEqual(Array.from(def.data.tiles), ['tl', 'top', 'tr', 'right', 'br', 'bottom', 'bl', 'left']);
  const instance = { data: { fixed: false }, ...def.methods };
  def.lifetimes.attached.call(instance);
  def.lifetimes.ready.call(instance);
  assert.equal(instance._live, undefined);
  assert.equal(instance._unsubscribe, undefined);
});

test('Alert uses 34pt corners, sheets and tall alerts crop one atlas with unscaled borders', () => {
  const { menuMaterial } = require('../miniprogram/utils/post-menu-motion');
  const api = { getWindowInfo: () => ({ pixelRatio: 3 }), arrayBufferToBase64: data => Buffer.from(data).toString('base64') };
  const one = menuMaterial(api, { width: 320, height: 154, radius: 34 });
  assert.ok(one.startsWith('--radius:34px;') && one.includes('--bleed:blur(53.90px)'));
  assert.ok(one.includes('--edge-ready:1') && !one.includes('--tile-display'));
  for (const g of [{ width: 320, height: 174, radius: 34 }, { width: 420, height: 254, stretch: true }]) {
    const paint = menuMaterial(api, g);
    const cut = g.radius ? 116 : 113;
    assert.ok(paint.includes('--cut:' + cut + 'px;') && paint.includes('--tile-display:block'));
    assert.equal(paint.split('data:image/png;base64,').length, 2);
    assert.ok(paint.includes('--atlas-w:272px;--atlas-h:272px;'));
    for (const axis of ['x', 'y']) {
      const span = parseFloat(paint.split('--span-' + axis + ':')[1]);
      near(27200 / span, 272 - 2 * cut, .00001);
    }
    const fallback = menuMaterial({}, g);
    assert.ok(!fallback.includes('--edge-ready') && !fallback.includes('--tile-display'));
  }
  release();
});

test('prepared menu edge is the SDF texture, reused across openings and discarded on memory pressure', () => {
  const { menuMaterial } = require('../miniprogram/utils/post-menu-motion');
  let encoded = 0, clear, pixels;
  const api = {
    getWindowInfo: () => ({ pixelRatio: 2 }),
    onMemoryWarning(callback) { clear = callback; },
    createOffscreenCanvas: () => ({
      getContext: () => ({
        createImageData: (w, h) => ({ data: new Uint8Array(4 * w * h) }),
        putImageData(image) { pixels = image.data; },
      }),
      toDataURL: () => 'data:image/png;base64,' + ++encoded,
    }),
  };
  for (const [n, height] of [[1, 81], [2, 117]]) {
    const g = regularGlass(143, height, 2);
    const first = menuMaterial(api, g);
    assert.ok(first.includes('--contour:' + contour(g) + ';'));
    assert.ok(first.includes('--edge-image:url("data:image/png;base64,' + n + '")'));
    assert.deepEqual(pixels, texture(api, g).bytes);
    assert.equal(menuMaterial(api, g), first);
    assert.equal(encoded, n);
  }
  clear();
  menuMaterial(api, { width: 143, height: 81 });
  assert.equal(encoded, 3);
  release();
});

test('3x panels keep unscaled corners and distinct light fields for different aspect ratios', () => {
  const { menuMaterial } = require('../miniprogram/utils/post-menu-motion');
  const api = { getWindowInfo: () => ({ pixelRatio: 3 }),
    arrayBufferToBase64: data => Buffer.from(data).toString('base64') };
  const menu = texture(api, regularGlass(143, 81, 3));
  assert.equal(menu.width, 573);
  const dialog = menuMaterial(api, { width: 322, height: 204 });
  const large = menuMaterial(api, { width: 250, height: 520 });
  assert.match(dialog, /--cut:113px;--edge-background:none/);
  const image = style => style.split('--edge-image:')[1];
  assert.ok(image(dialog) !== image(large));
  assert.ok(image(dialog) === image(menuMaterial(api, { width: 322, height: 204 })));
  const png = Buffer.from(image(dialog).split('base64,')[1].split('"')[0], 'base64');
  assert.equal(png.readUInt32BE(16), 816);
  assert.equal(png.readUInt32BE(20), 816);
  assert.notEqual(dialog.split('--weight')[0], large.split('--weight')[0]);
  release();
});

test('packed light agrees with full-size SDF in all corners, including the shifted shadow', () => {
  const g = regularGlass(322, 204, 2);
  const full = raster(g, 868, 632);
  const packed = raster({ ...g, atlas: 160, span: 23 }, 544, 544);
  for (let y = 0; y < 226; y++) {
    for (const [row, actual] of [[y, y], [543 - y, 631 - y]]) {
      for (const [x, left] of [[0, 0], [318, 642]]) {
        const i = 4 * (row * 544 + x), j = 4 * (actual * 868 + left);
        assert.deepEqual(packed.subarray(i, i + 904), full.subarray(j, j + 904));
      }
    }
  }
});

test('five report options get their own full texture on compact and large phones', () => {
  const { popoverLayout } = require('../miniprogram/utils/post-popover');
  const { menuMaterial } = require('../miniprogram/utils/post-menu-motion');
  for (const windowWidth of [375, 430]) {
    const api = { getWindowInfo: () => ({ windowWidth, pixelRatio: 3 }),
      arrayBufferToBase64: data => Buffer.from(data).toString('base64') };
    const layout = popoverLayout(api, { left: windowWidth - 40, top: 220, bottom: 248, width: 28 }, 5);
    const style = menuMaterial(api, layout);
    assert.ok(!style.includes('--slices') && style.includes('--edge-ready:1;'));
    const png = Buffer.from(style.split('base64,')[1].split('"')[0], 'base64');
    assert.ok(png.readUInt32BE(20) > png.readUInt32BE(16));
  }
  release();
});

test('without native PNG export the indexed image preserves the optical alpha to one level', () => {
  const { inflateSync } = require('node:zlib');
  for (const height of [81, 117, 189]) {
    const g = regularGlass(143, height, 2);
    const url = edgeImage({ arrayBufferToBase64: data => Buffer.from(data).toString('base64') }, g);
    const png = Buffer.from(url.split(',')[1], 'base64');
    const { width, height: h, bytes } = texture({}, g);
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), h);
    const alpha = png.indexOf('tRNS') + 4, image = png.indexOf('IDAT') + 4;
    const rows = inflateSync(png.subarray(image, image + png.readUInt32BE(image - 8)));
    assert.equal(rows.length, (width + 1) * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < width; x++) {
        const index = rows[y * (width + 1) + 1 + x];
        assert.ok(Math.abs(png[alpha + index] - bytes[(y * width + x) * 4 + 3]) <= 1);
      }
    }
  }
  release();
});
