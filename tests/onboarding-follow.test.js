const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { runSource } = require('./helpers/vm-source');
const { FollowMotion } = require('../miniprogram/pages/onboarding/components/follow-surface/motion');

const { PopupMotion } = require('../miniprogram/pages/onboarding/components/liquid-glass-select/popup-motion');

test('性别框和推荐卡逐帧对照，断开后保留反冲，合拢后双轴过冲再回落', () => {
  const select = new PopupMotion(4);
  const row = new FollowMotion(353, 108, 67, 10, false);
  const ref = { width: 353, pad: 0, triggerY: 0, triggerHeight: 67 * 98 / 128,
    panelY: 67 * 98 / 128 + 12, panelHeight: 144, panelRadius: 26, direction: 1 };
  let recoil = false, stretch = false, rebound = false;
  for (const split of [true, false]) {
    for (let i = 0; i < 360; i++) {
      const moving = select.step(1 / 60, split, false, 3, ref.width, split || select.open.x >= .004);
      const { body } = select.shape(ref, split || select.open.x >= .004);
      const frame = row.step(1 / 60, split);
      const { body: card, blob, fusion, dw } = frame.shape;
      assert.equal(frame.moving, moving);
      assert.ok(Math.abs(card.hx - 54 - (body.hx - 176.5)) < 1e-6);
      assert.equal(dw, body.hy - ref.triggerHeight / 2);
      if (fusion === 1) {
        const gap = blob.y - blob.hy - card.y - card.hy;
        assert.equal(blob.softness > 2 * gap, select.joined);
        if (!select.joined && card.hx > 54.9 && dw < -.5) recoil = true;
      }
      if (!split && !fusion) {
        if (card.hx > 58 && dw > 4) stretch = true;
        if (stretch && card.hx < 54 && dw < -1) rebound = true;
      }
      if (!moving) break;
    }
  }
  assert.ok(recoil && stretch && rebound);
});

test('横向液态连接先拉丝再断开，首次关注可反向融合，快速往返保持有效轮廓', () => {
  for (const hz of [30, 60, 120]) {
    for (const width of [289, 353, 390]) {
      const rail = width * 128 / 678, gap = width * 20 / 678;
      for (const split of [true, false]) {
        const motion = new FollowMotion(width, 108, rail, gap, !split);
        let neck = false, frame;
        for (let i = 0; i < hz * 6; i++) {
          frame = motion.step(1 / hz, split);
          const { body, blob, fusion } = frame.shape;
          const separation = blob ? blob.y - blob.hy - body.y - body.hy : 0;
          if (fusion === 1 && separation > 0 && blob.softness > 2 * separation) neck = true;
          assert.ok(body.hy > 0 && (!blob || blob.hy > 0) && fusion >= 0 && fusion <= 1);
          if (!frame.moving) break;
        }
        assert.ok(neck);
        assert.equal(frame.moving, false);
        assert.equal(frame.shape.fusion, Number(split));
        if (split) {
          const { body, blob } = frame.shape;
          assert.ok(Math.abs(blob.y + blob.hy - width) < .1);
          assert.ok(Math.abs(blob.y - blob.hy - 2 * body.hy - gap) < .15);
        }
        for (let i = 0; i < hz * 5; i++) {
          frame = motion.step(1 / hz, i < hz && i % 12 < 7);
          assert.ok(Number.isFinite(frame.shape.blob?.softness ?? 0));
        }
        assert.equal(frame.shape.fusion, 0);
        assert.equal(frame.moving, false);
      }
    }
  }
});

test('独立关注卡片按真实状态初始化，快速反向和离页取消迟到回调', () => {
  const filename = path.resolve('miniprogram/pages/onboarding/components/follow-surface/index.js');
  let def, pending, tick, lastShape, commit, disposed = 0;
  const renderer = {
    isReady: true, canAnimate: true, draw(w, h, scene) { lastShape = scene.shape; return { ok: true }; },
    requestFrame(fn) { tick = fn; return 0; }, cancelFrame() {}, dispose() { disposed++; },
  };
  runSource(filename, {
    Component: value => { def = value; }, wx: { getWindowInfo: () => ({ pixelRatio: 2 }) },
    setTimeout, clearTimeout,
    require: id => id === './motion' ? { FollowMotion } : { createPopupRenderer: () => renderer },
  });
  const row = { ...def.methods, data: { ...def.data, active: true, followed: true, motionToken: 0 },
    setData(patch, done) {
      Object.assign(this.data, patch);
      if (patch.settled) commit = done;
      else done?.();
    },
    createSelectorQuery: () => ({ select() { return this; }, fields() { return this; }, exec(fn) { pending = fn; } }),
  };
  const change = token => {
    Object.assign(row.data, { motionToken: token, followed: token > 0 });
    def.observers['active, followed, motionToken'].call(row, true, token > 0, token);
  };
  def.lifetimes.ready.call(row);
  assert.ok(row.data.joined && !row.data.mounted);
  const boxes = [{ node: {}, width: 373, height: 128 }, { width: '67px' }, { width: '10px', height: '10px' }];
  change(-1);
  pending(boxes);
  for (let i = 0; i < 20; i++) tick(i * 16);
  assert.ok(row.data.drawing);
  change(2);
  let time = 320;
  function settle() {
    for (let i = 0; !row.data.settled && i < 360; i++) tick(time += 16);
    assert.ok(row.data.settled && row.data.drawing && row.data.mounted);
    assert.equal(row.data.joined, row.data.followed);
    assert.equal(lastShape.fusion, Number(!row.data.joined));
    assert.equal(lastShape.dw, 0);
    assert.equal(lastShape.body.hx, 54);
    assert.equal(disposed, 0);
  }
  settle();
  change(-3); // Reverse while the native view update is still pending.
  commit();
  tick(time += 16);
  assert.ok(row.data.drawing && !row.data.settled);
  settle();
  commit();
  tick(time += 16);
  assert.ok(!row.data.joined && !row.data.mounted);
  change(4);
  pending(boxes);
  for (let i = 0; !row.data.settled && i < 240; i++) tick(time += 16);
  assert.ok(row.data.drawing && row.data.joined && row.data.settled);
  commit();
  tick(time += 16);
  assert.ok(row.data.joined && !row.data.mounted);
  assert.equal(disposed, 2);
  change(-5);
  def.pageLifetimes.hide.call(row);
  pending(boxes);
  tick(2200);
  assert.ok(!row.data.joined && !row.data.mounted);
  def.pageLifetimes.show.call(row);
  change(6);
  pending([]);
  assert.ok(row.data.joined && !row.data.mounted);
  def.lifetimes.detached.call(row);
});

test('横排关注沿用原始粒子尺寸和对勾动画，整块按钮可点', () => {
  const css = fs.readFileSync('miniprogram/components/follow-button/index.wxss', 'utf8');
  assert.match(css, /button\.follow-button\.is-rail\s*\{[^}]*width: 100%;[^}]*height: 100%;/);
  assert.match(css, /\.is-rail \.follow-sand\s*\{[^}]*width: 104rpx;[^}]*height: 52rpx;/);
  assert.match(css, /\.follow-label\s*\{[^}]*white-space: nowrap;/);
  assert.doesNotMatch(css, /writing-mode: vertical/);
});

test('推荐关注的勾按整列高度滑出，取关文字在收窄的圆角区域内移动', () => {
  const css = fs.readFileSync('miniprogram/components/follow-button/index.wxss', 'utf8');
  const markup = fs.readFileSync('miniprogram/components/follow-button/index.wxml', 'utf8');
  const window = markup.split('class="follow-window">')[1].split('</view>')[0];
  for (const name of ['label-original', 'label-followed', 'follow-check']) assert.ok(window.includes(name));
  assert.match(css, /\.is-rail \.follow-window\s*\{[^}]*overflow: hidden;[^}]*clip-path: inset/);
  assert.match(css, /\.is-rail\.is-reverse \.follow-window\s*\{[^}]*inset: 22% 12%;/);
  assert.match(css, /\.is-rail \.follow-check\s*\{[^}]*top: 0;[^}]*height: 100%;/);
  assert.match(css, /@keyframes rail-check-out[^@]*translate\(-50%, 100%\)/);
});
