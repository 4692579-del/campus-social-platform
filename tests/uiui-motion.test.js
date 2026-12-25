// UI motion parity against UiUi cc7b613f. See miniprogram/utils/motion/LICENSE-UiUi.txt.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Spring } = require('../miniprogram/utils/motion/spring');
const { VelocityIntegrator, FLEX_MOVEMENT } = require('../miniprogram/utils/motion/velocity');
const { rubberBandDistance, rubberBandOffset, unbandOffset } = require('../miniprogram/utils/motion/rubber-band');
const reference = require('./fixtures/uiui-spring-reference');

function near(actual, expected, tolerance = 1e-10, where = '') {
  if (actual === expected || (Number.isNaN(actual) && Number.isNaN(expected))) return;
  assert.ok(Number.isFinite(actual) && Number.isFinite(expected) &&
    Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    where + ' ' + actual + ' != ' + expected);
}

test('UiUi SpringTests referenceParity: all 28 × 14 upstream fields, including degenerate inputs', () => {
  const springs = [
    new Spring(),
    new Spring(0.7, 0.2),
    new Spring(0.3, 1.2),
    new Spring(0.7, -0.2),
    new Spring(0.7, -1.2),
    Spring.fromResponse(0.4, 0.8),
    Spring.fromResponse(0.2, 1.8),
    Spring.fromResponse(1.3, -0.1),
    Spring.fromResponse(1, 1),
    Spring.fromPhysical(0.6, 120, 1.1),
    Spring.fromPhysical(0.6, 0.1, 10, true),
    Spring.fromPhysical(0, 50, 0.4),
    Spring.fromSettlingDuration(0.5, 0.3),
    Spring.fromSettlingDuration(0.4, 0.8),
    Spring.fromSettlingDuration(0.1, 0.1),
    Spring.fromSettlingDuration(0.456, 0.321),
    Spring.fromSettlingDuration(11, 0.9),
    Spring.fromSettlingDuration(2, 20),
    Spring.fromSettlingDuration(0, 0),
    Spring.fromSettlingDuration(Infinity, Infinity),
    Spring.fromSettlingDuration(NaN, NaN),
    Spring.fromSettlingDuration(-Infinity, -Infinity),
    Spring.fromSettlingDuration(-Infinity, Infinity),
    Spring.fromSettlingDuration(Infinity, -Infinity),
    Spring.fromSettlingDuration(0, Infinity),
    Spring.fromSettlingDuration(Infinity, 0),
    Spring.fromSettlingDuration(1e2, 1e3),
    Spring.fromSettlingDuration(0.7, 0.6, 0.02)
  ];
  assert.equal(springs.length, 28);
  assert.equal(reference.length, springs.length);
  springs.forEach((s, row) => {
    const expected = reference[row].slice();
    // UiUi corrects Respring's signed stiffness and constant term in the overdamped derivative.
    if (expected[0] < 0) {
      const difference = -2 * expected[2] * expected[0] * expected[0];
      expected[7] += difference;
      expected[10] -= 1.2;
      expected[11] += difference * (1.2 - 0.1);
    }
    const actual = [s.angularFrequency, s.decayConstant, s.mass, s.duration, s.bounce, s.response,
      s.dampingRatio, s.stiffness, s.damping, s.value(1.2, 0.1, 0.2), s.velocity(1.2, 0.1, 0.2),
      s.force(1.2, 0.1, 0.2), s.settlingDuration(), s.settlingDuration(10, 1, 0.01)];
    assert.equal(expected.length, actual.length);
    actual.forEach((value, column) => near(value, expected[column], 1e-10, 'row ' + row + ', column ' + column));
  });
});

test('spring presets, raw/physical overloads and UiUi duration estimator', () => {
  near(Spring.smooth().bounce, 0);
  near(Spring.snappy().bounce, 0.15);
  near(Spring.bouncy(0.7, 0.1).bounce, 0.4);
  near(Spring.fromPhysical(2, 200, 80).dampingRatio, 1);
  near(Spring.fromPhysical(100, 10).mass, 1);
  const overdamped = Spring.fromPhysical(2, 200, 80, true);
  near(overdamped.stiffness, 200);
  near(overdamped.bounce, -0.5);
  assert.deepEqual(new Spring(overdamped.angularFrequency, overdamped.decayConstant, 2), overdamped);
  const critical = Spring.fromResponse(2 * Math.PI, 1);
  near(critical.value(1, 1), 1 - 2 / Math.E);
  near(critical.velocity(1, 1), 1 / Math.E);
  near(critical.settlingDuration(1.2, 0.01), critical.settlingDuration(1.2, 0, 0.01));
  near(critical.settlingDuration(0), 0);
  near(Spring.fromResponse(1000, 1).settlingDuration(), 0);
  assert.equal(new Spring(0.5, 1).settlingDuration(), Infinity);
});

test('velocity and force follow the derivative on both sides of critical damping', () => {
  const h = 1e-6;
  for (const z of [0, 0.2, 0.7, 0.999999999, 1, 1.000000001, 2, 20]) {
    const s = Spring.fromResponse(0.5, z);
    near(s.value(3, -2, 0), 0);
    near(s.velocity(3, -2, 0), -2);
    for (const t of [0.01, 0.1, 0.5, 2]) {
      const dx = (s.value(3, -2, t + h) - s.value(3, -2, t - h)) / (2 * h);
      const dv = (s.velocity(3, -2, t + h) - s.velocity(3, -2, t - h)) / (2 * h);
      near(s.velocity(3, -2, t), dx, 1e-5);
      near(s.force(3, s.value(3, -2, t), s.velocity(3, -2, t)), dv, 1e-4);
    }
  }
});

test('60/90/120 Hz, dropped frames and retargeting preserve position and momentum', () => {
  for (const [response, z] of [[0.27, 0.625], [0.5, 0.7], [0.4, 0.85], [0.2, 0.85], [0.3, 1], [0.5, 2]]) {
    const s = Spring.fromResponse(response, z);
    for (const hz of [60, 90, 120]) {
      const state = { x: 5, v: -2 };
      for (let i = 0; i < hz / 10; i++) s.update(state, 8, 1 / hz);
      near(state.x, 5 + s.value(3, -2, 0.1));
      near(state.v, s.velocity(3, -2, 0.1));
      const start = { ...state };
      for (const dt of [0, -1, NaN, Infinity]) s.update(state, -4, dt);
      assert.deepEqual(state, start);
      for (const dt of [0.005, 0.084, 0.011]) s.update(state, -4, dt);
      near(state.x, start.x + s.value(-4 - start.x, start.v, 0.1));
      near(state.v, s.velocity(-4 - start.x, start.v, 0.1));
    }
  }
});

test('VelocityIntegratorTests: generic, Flex, directionless and signed derivatives', () => {
  const start = { x: 0, y: 0 };
  const right = { x: 10, y: -10 };
  const generic = new VelocityIntegrator();
  generic.sample(start, 1);
  near(generic.sample(right, 1.01).velocity.x, 1000);
  assert.ok(generic.hasVelocity());
  near(generic.sample(start, 1.02).velocity.x, 0);
  generic.reset();
  assert.equal(generic.hasVelocity(), false);
  assert.equal(generic.sampleCount(), 0);
  const flex = new VelocityIntegrator(FLEX_MOVEMENT);
  flex.sample(start, 1);
  let m = flex.sample(right, 1.01);
  near(m.velocity.x, 300);
  near(m.velocity.y, -300);
  near(m.acceleration.x, 30000);
  m = flex.sample({ x: 30, y: -30 }, 1.02);
  near(m.velocity.x, 453);
  near(m.acceleration.x, 25590);
  near(m.acceleration.y, 25590);
  near(flex.position().x, 11.1);
  m.velocity.x = -1;
  for (const time of [1.02, 1, 1.02001, NaN]) near(flex.sample(right, time).velocity.x, 453);
  near(flex.sample({ x: Infinity, y: 0 }, 1.03).velocity.x, 453);
  near(flex.sample(right, 2).velocity.x, 0);
  near(flex.offset().x, 0);
  for (let i = 1; i < 20; i++) flex.sample({ x: 10 + i, y: 0 }, 2 + i * 0.01);
  assert.equal(flex.sampleCount(), 5);
  for (const directionlessAcceleration of [false, true]) {
    const vi = new VelocityIntegrator({ useSampleWindowForDifferentiation: false, directionlessAcceleration });
    vi.sample(start, 1);
    vi.sample(right, 1.01);
    near(vi.sample(start, 1.02).acceleration.x, directionlessAcceleration ? 0 : -200000);
  }
});

test('velocity differentiates before trimming and retains per-sample offsets', () => {
  for (const options of [{ maximumSampleCount: 1 }, { hysteresisTimeInterval: 0 },
    { positionSmoothing: NaN }, { velocitySmoothing: 1.1 }, { accelerationSmoothing: -1 }]) {
    assert.throws(() => new VelocityIntegrator(options), RangeError);
  }
  const vi = new VelocityIntegrator({ maximumSampleCount: 2 });
  for (const [x, t] of [[0, 0], [10, 0.03]]) vi.sample({ x, y: 0 }, t);
  near(vi.sample({ x: 13, y: 0 }, 0.06).velocity.x, 13 / 0.06);
  near(vi.offset().x, 13);
  near(vi.sample({ x: 13, y: 0 }, 0.07).velocity.x, 3 / 0.04);
  near(vi.offset().x, 3);
});

test('ScrollPhysics rubber band is symmetric, bounded, reversible and safe at its asymptote', () => {
  near(rubberBandDistance(12, 12), 4.258064516129033);
  near(rubberBandDistance(-12, 12), -4.258064516129033);
  near(rubberBandOffset(123, 0, 100, 0), 123);
  near(unbandOffset(123, 0, 100, 0), 123);
  near(rubberBandOffset(15, 10, 5, 12), rubberBandOffset(15, 10, 10, 12));
  for (const x of [-200, -1, 0, 10, 90, 100, 101, 300]) {
    const value = rubberBandOffset(x, 0, 100, 12);
    assert.ok(value > -12 && value < 112);
    if (x >= 0 && x <= 100) assert.equal(value, x);
    near(unbandOffset(value, 0, 100, 12), x);
  }
  assert.ok(Number.isFinite(unbandOffset(114, 0, 100, 12)));
});

// Compute the undamped-frequency response independently of the production solver.
function unitResponse(response, damping, t) {
  const w = 2 * Math.PI / response;
  const a = w * damping, b = w * Math.sqrt(1 - damping * damping);
  return 1 - Math.exp(-a*t) * (Math.cos(b*t) + a/b * Math.sin(b*t));
}

test('SegmentedControl: 0.4/0.85 tap, 0.2/0.85 drag and 0.25/1 geometry at 60/90/120 Hz', () => {
  const { createTabsSession } = require('../miniprogram/components/home-glass-tabs/tabs-motion');
  for (const fps of [60,90,120]) {
    for (const tap of [true,false]) {
      let now = 0;
      const session = createTabsSession(() => now);
      session.reset({layoutWidth:300,layoutHeight:37,rpx:.5,tabs:[{},{},{}]},0);
      if (tap) session.select(2,true);
      else session.drag(0,200,250);
      for (let i = 1; i <= fps/5; i++) {
        now = i*1000/fps;
        const frame = session.read();
        near(frame.center, 50 + 200 * unitResponse(tap ? .4 : .2, .85, i/fps));
        const wt = 2*Math.PI*i/(.25*fps);
        near(frame.lens.w, 94 + 26 * (1 - (1+wt)*Math.exp(-wt)));
        near(frame.lens.h, 31 + 16 * (1 - (1+wt)*Math.exp(-wt)));
      }
    }
  }
});

test('SegmentedControl: rubber band in points at both ends and velocity-preserving reversal', () => {
  const { createTabsSession } = require('../miniprogram/components/home-glass-tabs/tabs-motion');
  for (const direction of [-1,1]) {
    const edge = direction < 0 ? 0 : 2;
    let now = 0;
    const session = createTabsSession(() => now);
    session.reset({layoutWidth:300,layoutHeight:37,rpx:.5,tabs:[{},{},{}]},edge);
    session.drag(edge, direction * 30, direction * 300);
    now = 50;
    const from = session.read();
    const dx = 12 * (1 - 1/(1 + 30*.55/12));
    near(from.center, 50 + edge*100 + direction*dx*unitResponse(.2,.85,.05));
    session.select(edge);
    near(session.read().center,from.center);
    now++;
    assert.ok((session.read().center - from.center)*direction > 0);
  }
});

test('Slider: raw overtravel and critical drag preserve the model and only round at rest', () => {
  const { createSliderSession } = require('../miniprogram/packages/liquid-glass-lab/components/liquid-glass-slider/slider-motion');
  let now = 0;
  const session = createSliderSession(() => now);
  session.reset({layoutWidth:250},50);
  session.aim(50,true,true,50.4);
  now = 10;
  near(session.read().value,.5);
  session.aim(94,true,true,116);
  for (const t of [8,17,83,190,280,330]) {
    now = 10+t;
    const wt = 2*Math.PI*t/400;
    near(session.read().value,.5+.75*(1-(1+wt)*Math.exp(-wt)));
  }
  session.aim(94,true,false);
  now += 3000;
  near(session.read().center,231.5);
  near(session.presented(),1);
});
