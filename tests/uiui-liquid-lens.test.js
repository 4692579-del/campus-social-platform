const test = require('node:test');
const assert = require('node:assert/strict');
const { createLiquidLens } = require('../miniprogram/utils/motion/liquid-lens');
const { createSwitchSession } = require('../miniprogram/components/liquid-glass-switch/switch-motion');

const rest = { w: 37, h: 24 };
const raised = { w: 58, h: 115 / 3 };
function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);
}

// Independent closed form for the two underdamped UiUi ScalarSpring channels.
function reference(x, v, target, response, ratio, time) {
  const w = 2 * Math.PI / response;
  const a = w * ratio, b = w * Math.sqrt(1 - ratio * ratio);
  const dx = x - target;
  const c = Math.cos(b * time), s = Math.sin(b * time), decay = Math.exp(-a * time);
  return {
    x: target + decay * (dx * c + (v + a * dx) * s / b),
    v: decay * (v * c - (a * v + w * w * dx) * s / b),
  };
}
const up = t => reference(0, (2 * Math.PI / .27) ** 2 * .032, 1, .27, .625, t);

test('小透镜抬起时使用未阻尼频率施加冲量，尺寸可过冲，玻璃进度不超过 1', () => {
  for (const hz of [60, 90, 120]) {
    const lens = createLiquidLens(rest, raised);
    lens.setLifted(true);
    for (let i = 0; i <= hz / 3; i++) {
      lens.step(i ? 1 / hz : 0, 20.5);
      const frame = lens.frame(20.5);
      const expected = up(i / hz).x;
      near(frame.expansion, expected);
      near(frame.w, 37 + 21 * expected);
      near(frame.h, 24 + (115/3 - 24) * expected);
      near(frame.lift, Math.min(1, expected));
      near(frame.x, 20.5);
    }
  }
});

test('快点按的 220ms 截止点按帧内真实时间拆分，降落时透明度和尺寸独立收敛', () => {
  const start = up(.22);
  const x = reference(start.x, start.v - (2*Math.PI/.5) ** 2 * .016, 0, .5, .7, .09).x;
  const w = 2*Math.PI/.4;
  const alpha = (start.x + (start.v + w*start.x) * .09) * Math.exp(-w*.09);
  for (const steps of [[.28], [.19, .09], [.06,.09,.04,.03,.06]]) {
    const lens = createLiquidLens(rest, raised);
    lens.setLifted(true);
    lens.step(.03, 0);
    lens.setLifted(false);
    for (const dt of steps) lens.step(dt, 0);
    near(lens.frame(0).expansion, x);
    near(lens.frame(0).lift, alpha);
    lens.step(3, 0);
    assert.equal(lens.step(.01, 0), false);
    assert.equal(lens.frame(0).w, 37);
  }
});

test('延迟降落期间再次按下不会在指下回落，降落中重按无位置跳变', () => {
  const lens = createLiquidLens(rest, raised);
  lens.setLifted(true);
  lens.step(.1, 0);
  lens.setLifted(false);
  lens.step(.1, 0);
  lens.setLifted(true);
  lens.step(.08, 0);
  near(lens.frame(0).expansion, up(.28).x);
  lens.setLifted(false);
  lens.step(.28, 0);
  const previous = lens.frame(0);
  assert.ok(previous.lift < .5);
  lens.setLifted(true);
  lens.step(0, 0);
  assert.deepEqual(lens.frame(0), previous);
  lens.step(.15, 0);
  assert.equal(lens.frame(0).lift, 1);
});

test('大透镜使用 0.25 秒临界阻尼，运动形变随拖动方向镜像，静止复位', () => {
  const large = createLiquidLens({ w: 70, h: 42 }, { w: 92, h: 50 }, false);
  large.setLifted(true);
  large.step(.08, 0);
  const wt = 2 * Math.PI * .08 / .25;
  near(large.frame(0).expansion, 1 - (1 + wt) * Math.exp(-wt));
  const pair = [-1, 1].map(direction => {
    const lens = createLiquidLens(rest, raised);
    lens.setLifted(true);
    for (let i = 0; i <= 8; i++) lens.step(i ? 1/60 : 0, i * direction * 3);
    const moving = lens.frame(direction * 24);
    for (let i = 0; i < 200; i++) lens.step(1/60, direction * 24);
    assert.equal(lens.frame(0).scaleX, 1);
    assert.equal(lens.frame(0).scaleY, 1);
    return moving;
  });
  assert.ok(pair[0].scaleX > 1 && pair[0].scaleY < 1);
  near(pair[0].scaleX, pair[1].scaleX);
  near(pair[0].x, -pair[1].x);
});

test('拖动跟随起始侧并按设备像素对齐，越界阻尼渐近 12pt，反向保持中心速度', () => {
  const s = createSwitchSession(false);
  s.setScale(3);
  s.down({ id: 1, x: 0 }, false);
  s.step(false, 0);
  s.step(false, 2);
  near(s.frame().center, 29 - 26 / 3);
  s.move({ id: 1, x: 200 });
  s.step(false, 2);
  const target = 42.5 + 12 * (1 - 1 / (1 + 178 * .55 / 12));
  near(s.frame().center, 29 + Math.round((target - 29)*3) / 3);
  s.reset(false);
  s.step(true, .07);
  const start = s.frame();
  s.step(false, .001);
  assert.ok(s.frame().center > start.center);
  assert.ok(s.frame().well < start.well);
});
