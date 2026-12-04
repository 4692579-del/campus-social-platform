const { SLIDER_STYLE } = require('./slider-settings');
const {
  defaultClock,
  mix,
  elasticValue,
  makeHermiteTrack,
  createLensLift: createBaseLensLift,
  createLensReflection: createBaseLensReflection,
} = require('../../../../utils/liquid-glass-lens');

const PRESS_RISE_MS = 240;
const PRESS_RELEASE_MS = 320;
const REFLECTION_RELEASE_MS = 400;
const RUNOUT_MS = 36;
const SHAPE_SETTLE_MS = 280;
const SNAP_MS = 340;
const FOLLOW_SETTLE_MS = 140;

const TRACK_START = SLIDER_STYLE.trackStart;
const TRACK_END = SLIDER_STYLE.trackEnd;
const MAX_OVERTRAVEL = 2.6;
const RUBBER_SCALE = 18;
const MAX_STRETCH = 0.22;
const BOUNDARY_STRETCH = 0.08;
const VELOCITY_SCALE = 0.24;

const TAP_SAMPLES = [
  [  0, [0,     1,    1   ], [0,     1,    1   ], 0   ],
  [ 16, [.03,   1.06, 1.07], [.04,   1.07, 1.07], .10 ],
  [ 45, [.18,   1.22, 1.19], [.20,   1.26, 1.19], .38 ],
  [ 75, [.38,   1.38, 1.27], [.42,   1.44, 1.27], .72 ],
  [105, [.57,   1.46, 1.32], [.63,   1.52, 1.32], .92 ],
  [135, [.72,   1.48, 1.35], [.78,   1.54, 1.35], 1   ],
  [175, [.87,   1.38, 1.42], [.905,  1.42, 1.42], 1   ],
  [220, [.965,  1.18, 1.46], [.98,   1.18, 1.47], .98 ],
  [265, [1.018, 1.01, 1.42], [1.016, .99,  1.43], .86 ],
  [310, [1.040, .95,  1.32], [1.028, .92,  1.33], .66 ],
  [355, [1.042, .94,  1.22], [1.030, .91,  1.23], .42 ],
  [390, [1.035, .95,  1.14], [1.025, .92,  1.15], .14 ],
  [445, [1.020, .97,  1.07], [1.016, .95,  1.08], 0   ],
  [530, [1.006, .99,  1.02], [1.005, .985, 1.03], 0   ],
  [620, [1,     1,    1   ], [1,     1,    1   ], 0   ],
];

const TAP_DURATION = TAP_SAMPLES[TAP_SAMPLES.length - 1][0];

const tapProfiles = [1, 2].map(col =>
  [0, 1, 2].map(axis => makeHermiteTrack(TAP_SAMPLES, TAP_SAMPLES.map(row => row[col][axis]))));
const tapGlassTrack = makeHermiteTrack(TAP_SAMPLES, TAP_SAMPLES.map(row => row[3]));

const createLensLift = (now = defaultClock) =>
  createBaseLensLift(now, { riseMs: PRESS_RISE_MS, releaseMs: PRESS_RELEASE_MS });
const createLensReflection = (now = defaultClock) =>
  createBaseLensReflection(now, { releaseMs: REFLECTION_RELEASE_MS });

function clampPosition(position) {
  return Math.max(TRACK_START - MAX_OVERTRAVEL, Math.min(TRACK_END + MAX_OVERTRAVEL, position));
}

function sliderLensGeometry(layout, frame, lift = 0) {
  const thumbW = SLIDER_STYLE.thumbWidthRpx * layout.rpx;
  const thumbH = SLIDER_STYLE.thumbHeightRpx * layout.rpx;
  const scaleX = (frame.scaleX ?? 1) * (1 + SLIDER_STYLE.liftScaleX * lift);
  const scaleY = (frame.scaleY ?? 1) * (1 + SLIDER_STYLE.liftScaleY * lift);
  return {
    x: layout.layoutWidth * frame.position / 100,
    y: layout.layoutHeight / 2,
    width: thumbW * scaleX,
    height: thumbH * scaleY,
    scaleX,
    scaleY,
  };
}

function createSliderDrag(now = defaultClock) {
  let drag = null, snap = null;

  function shapeAt(time) {
    const elapsed = Math.max(0, time - drag.lastInputAt);
    if (elapsed >= RUNOUT_MS + SHAPE_SETTLE_MS) return drag.boundaryStretch;
    if (elapsed <= RUNOUT_MS) return elasticValue(drag.fromStretch, drag.targetStretch, elapsed);
    const moving = elasticValue(drag.fromStretch, drag.targetStretch, RUNOUT_MS);
    const stopping = elapsed - RUNOUT_MS;
    const tail = Math.min(1, (SHAPE_SETTLE_MS - stopping) / 60);
    return elasticValue(moving, drag.boundaryStretch, stopping) * tail + drag.boundaryStretch * (1 - tail);
  }

  function followAt(time) {
    if (!drag || !drag.followOffset) return 0;
    const elapsed = Math.max(0, time - drag.followStartedAt);
    if (elapsed >= FOLLOW_SETTLE_MS) {
      drag.followOffset = 0;
      return 0;
    }
    const u = elapsed / FOLLOW_SETTLE_MS;
    return drag.followOffset * (1 - u * u * (3 - 2 * u));
  }

  function read(layout, lift, time = now()) {
    if (drag) {
      if (!layout) return null;
      const { velocity, lastInputAt } = drag;
      const offset = followAt(time);
      const position = clampPosition(drag.position + offset);
      let scaleX = 1 + shapeAt(time);
      const rect = sliderLensGeometry(layout, { position }, lift);
      const room = Math.min(rect.x, layout.layoutWidth - rect.x) + layout.padX;
      const maxWidth = 2 * (room - layout.canvasWidth / layout.buffer[0]);
      scaleX = Math.min(scaleX, maxWidth / Math.max(rect.width, 1e-4));
      const scaleY = 1 / (1 + (scaleX - 1) * 0.85);
      return {
        position,
        velocity,
        scaleX,
        scaleY,
        active: Math.abs(offset) > 1e-4 || (time - lastInputAt < RUNOUT_MS + SHAPE_SETTLE_MS),
        gesture: 'drag',
        inputAt: lastInputAt,
      };
    }
    if (!snap) return null;
    const elapsed = Math.max(0, time - snap.at);
    if (elapsed >= SNAP_MS) {
      snap = null;
      return null;
    }
    const { from, position, velocity } = snap;
    const decay = .022;
    const delta = from.position - position;
    const tail = Math.min(1, (SNAP_MS - elapsed) / 80);
    const momentum = (velocity + decay * delta) * elapsed;
    const remaining = Math.exp(-decay * elapsed) * tail;
    const shape = elasticValue(1, 0, elapsed) * tail;
    return {
      position: clampPosition(position + (delta + momentum) * remaining),
      velocity: (velocity - decay * momentum) * remaining,
      scaleX: 1 + (from.scaleX - 1) * shape,
      scaleY: 1 + (from.scaleY - 1) * shape,
      active: true,
      gesture: 'snap',
    };
  }

  function hold(position, fromPose = null, time = now()) {
    snap = null;
    const visualPos = fromPose?.position ?? position;
    const offset = Math.abs(visualPos - position) > 0.05 ? visualPos - position : 0;
    drag = {
      position,
      lastInputAt: time,
      fromStretch: (fromPose?.scaleX ?? 1) - 1,
      targetStretch: 0,
      boundaryStretch: 0,
      velocity: fromPose?.velocity ?? 0,
      hasMoved: false,
      followOffset: offset,
      followStartedAt: time,
    };
  }

  function move({ position, rawPosition }, time = now()) {
    if (!Number.isFinite(position)) return false;
    const raw = Number.isFinite(rawPosition) ? rawPosition : position;
    const excess = raw < TRACK_START ? raw - TRACK_START : (raw > TRACK_END ? raw - TRACK_END : 0);
    const rubber = Math.tanh(excess / RUBBER_SCALE);
    const visualPosition = clampPosition(position + MAX_OVERTRAVEL * rubber);
    if (!drag) {
      hold(visualPosition, null, time);
      return true;
    }
    const prevOffset = followAt(time);
    const prevVisual = drag.position + prevOffset;
    const rawElapsed = Math.max(4, time - drag.lastInputAt);
    const elapsed = drag.hasMoved ? rawElapsed : Math.min(32, rawElapsed);
    const velocity = (visualPosition - drag.position) / elapsed;
    const boundaryStretch = -BOUNDARY_STRETCH * Math.abs(rubber);
    const fromStretch = shapeAt(time);
    const targetStretch = MAX_STRETCH * Math.tanh(Math.abs(velocity) / VELOCITY_SCALE) * (1 - Math.abs(rubber)) + boundaryStretch;
    const nextOffset = Math.abs(prevOffset) > 0.05 ? prevVisual - visualPosition : 0;
    Object.assign(drag, {
      position: visualPosition,
      velocity,
      hasMoved: true,
      lastInputAt: time,
      fromStretch,
      targetStretch,
      boundaryStretch,
      followOffset: nextOffset,
      followStartedAt: nextOffset ? time : drag.followStartedAt,
    });
    return true;
  }

  function settle(targetPosition, from, time = now()) {
    const distance = targetPosition - from.position;
    const recent = from.inputAt == null || time - from.inputAt < RUNOUT_MS;
    const speed = recent ? (from.velocity ?? 0) * Math.sign(distance) : 0;
    const velocity = Math.min(Math.abs(distance) * .016, Math.max(0, speed)) * Math.sign(distance);
    drag = null;
    if (Math.abs(distance) < 0.02 && Math.abs((from.scaleX ?? 1) - 1) < 0.005 && Math.abs((from.scaleY ?? 1) - 1) < 0.005) {
      snap = null;
      return 0;
    }
    snap = { position: targetPosition, from, velocity, at: time };
    return SNAP_MS;
  }

  return {
    read,
    hold,
    move,
    settle,
    isDragging: () => Boolean(drag),
    isSnapping: () => Boolean(snap),
    reset() { drag = null; snap = null; },
  };
}

function restingPose(position, gesture) {
  return { position, scaleX: 1, scaleY: 1, lift: 0, glassMix: 0, active: false, gesture };
}

function createSliderTapFlight(now = defaultClock) {
  let flight = null;

  function start(target, currentPose, time = now()) {
    const from = { ...restingPose(target, 'idle'), ...currentPose };
    const distance = Math.abs(target - from.position);
    const weight = Math.min(1, Math.max(0, (distance - 20) / 68));
    const overshootScale = Math.min(1, distance / 14);
    flight = { from, target, time, weight, overshootScale };
    return TAP_DURATION;
  }

  function read(restPosition, time = now()) {
    if (!flight) return restingPose(restPosition, 'idle');
    const { from, target, time: startedAt, weight, overshootScale } = flight;
    const elapsed = Math.max(0, time - startedAt);
    if (elapsed >= TAP_DURATION) {
      flight = null;
      return restingPose(target, 'tap');
    }
    const i = TAP_SAMPLES.findIndex(row => row[0] > elapsed) - 1;
    const span = TAP_SAMPLES[i + 1][0] - TAP_SAMPLES[i][0];
    const t = (elapsed - TAP_SAMPLES[i][0]) / span;
    const axis = idx => mix(tapProfiles[0][idx](i, t, span), tapProfiles[1][idx](i, t, span), weight);
    const u = Math.min(1, elapsed / 140);
    const carry = 1 - u * u * (3 - 2 * u);
    const rawProgress = axis(0);
    const progress = rawProgress > 1 ? 1 + (rawProgress - 1) * overshootScale : rawProgress;
    const height = axis(2);
    const glass = tapGlassTrack(i, t, span);
    return {
      position: clampPosition(mix(from.position, target, progress)),
      scaleX: axis(1) + (from.scaleX - 1) * carry,
      scaleY: height + (from.scaleY - 1) * carry,
      lift: Math.min(1, (height - 1) / SLIDER_STYLE.liftScaleY + from.lift * carry),
      glassMix: glass + (1 - glass) * from.glassMix * carry,
      active: true,
      gesture: 'tap',
      direction: target >= from.position ? 1 : -1,
    };
  }

  return { start, read, isActive: () => Boolean(flight), reset() { flight = null; } };
}

function createSliderSession(clock = defaultClock) {
  const lift = createLensLift(clock);
  const reflection = createLensReflection(clock);
  const drag = createSliderDrag(clock);
  const tap = createSliderTapFlight(clock);

  function readFrame(restPosition, layout, liftState = lift.read(), time = clock()) {
    return drag.read(layout, liftState.value, time) || tap.read(restPosition, time);
  }

  function currentPoseForCarry(restPosition, layout, displayed, time = clock()) {
    const liftState = lift.read(time);
    const reflectionState = reflection.read(time);
    const carried = layout ? drag.read(layout, liftState.value, time) : null;
    if (carried && layout) {
      const rect = sliderLensGeometry(layout, carried, liftState.value);
      return {
        position: carried.position,
        scaleX: rect.scaleX,
        scaleY: rect.scaleY,
        lift: liftState.value,
        glassMix: reflectionState.value,
      };
    }
    const currentTap = tap.read(restPosition, time);
    if (displayed && displayed.gesture === 'tap') return displayed;
    return tap.isActive() ? currentTap : {
      ...currentTap,
      scaleX: currentTap.scaleX * (1 + SLIDER_STYLE.liftScaleX * liftState.value),
      scaleY: currentTap.scaleY * (1 + SLIDER_STYLE.liftScaleY * liftState.value),
      lift: liftState.value,
      glassMix: reflectionState.value,
    };
  }

  function beginTapFlight({ from, to, layout, displayed }) {
    const now = clock();
    const fromPose = currentPoseForCarry(from, layout, displayed, now);
    drag.reset();
    lift.reset();
    reflection.reset();
    tap.start(to, fromPose, now);
  }

  function engageDrag({ position, layout, displayed }) {
    const now = clock();
    const liftState = lift.read(now);
    const frame = readFrame(position, layout, liftState, now);
    const liftMultiplier = frame.gesture === 'tap' ? 1 : 1 + SLIDER_STYLE.liftScaleX * liftState.value;
    if (frame.gesture === 'tap' && frame.active) {
      lift.seed(frame.lift);
      reflection.seed(frame.glassMix);
      tap.reset();
      const baseLiftScaleX = 1 + SLIDER_STYLE.liftScaleX * frame.lift;
      drag.hold(position, {
        position: frame.position,
        scaleX: frame.scaleX / Math.max(baseLiftScaleX, 1e-4),
        velocity: 0,
      }, now);
    } else if (!drag.isDragging()) {
      tap.reset();
      const fromPose = displayed && displayed.gesture === 'tap'
        ? { position: displayed.position, scaleX: displayed.scaleX / Math.max(liftMultiplier, 1e-4), velocity: 0 }
        : { position: frame.position, scaleX: frame.scaleX ?? 1, velocity: frame.velocity ?? 0 };
      drag.hold(position, fromPose, now);
    }
    lift.set(true);
    reflection.activate();
  }

  function settleDrag({ target, restPosition, layout, releaseLens = true }) {
    const now = clock();
    const liftState = lift.read(now);
    const from = readFrame(restPosition, layout, liftState, now);
    tap.reset();
    drag.settle(target, from, now);
    if (releaseLens) {
      lift.set(false);
      reflection.release();
    }
  }

  function resetAll() {
    drag.reset();
    tap.reset();
    lift.reset();
    reflection.reset();
  }

  return {
    clock, lift, reflection, drag, tap, readFrame,
    beginTapFlight, engageDrag, settleDrag, resetAll,
  };
}

module.exports = {
  defaultClock,
  PRESS_RISE_MS,
  PRESS_RELEASE_MS,
  REFLECTION_RELEASE_MS,
  SNAP_MS,
  TAP_DURATION,
  MAX_OVERTRAVEL,
  sliderLensGeometry,
  createLensLift,
  createLensReflection,
  createSliderDrag,
  createSliderTapFlight,
  createSliderSession,
};
