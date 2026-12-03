const { TABS_STYLE } = require('./tabs-settings');
const {
  defaultClock,
  mix,
  elasticValue,
  makeHermiteTrack,
  createLensLift: createBaseLensLift,
  createLensReflection: createBaseLensReflection,
} = require('../../utils/liquid-glass-lens');

const PRESS_RISE_MS = 260;
const PRESS_RELEASE_MS = 340;
const REFLECTION_RELEASE_MS = 420;
const DRAG_THRESHOLD_PX = 4;
const RUNOUT_MS = 36;
const SHAPE_SETTLE_MS = 280;
const SNAP_MS = 380;
const MAX_OVERTRAVEL = 5.5;
const RUBBER_SCALE = 40;
const MAX_STRETCH = 0.135;
const BOUNDARY_STRETCH = 0.055;
const VELOCITY_SCALE = 0.52;

const TAP_SAMPLES = [
  [  0, [0,     1,    1   ], [0,     1,    1   ], 0   ],
  [ 16, [.03,   1.01, 1.03], [.04,   1.01, 1.03], .08 ],
  [ 45, [.18,   1.06, 1.08], [.20,   1.07, 1.08], .32 ],
  [ 75, [.38,   1.11, 1.10], [.42,   1.13, 1.10], .64 ],
  [105, [.57,   1.15, 1.11], [.63,   1.18, 1.11], .88 ],
  [135, [.72,   1.16, 1.12], [.78,   1.19, 1.12], 1   ],
  [175, [.87,   1.12, 1.18], [.905,  1.14, 1.18], 1   ],
  [220, [.965,  1.05, 1.23], [.98,   1.05, 1.24], .98 ],
  [265, [1.018, .99,  1.25], [1.016, .97,  1.25], .86 ],
  [310, [1.042, .96,  1.23], [1.030, .92,  1.23], .66 ],
  [355, [1.045, .95,  1.19], [1.032, .91,  1.20], .42 ],
  [390, [1.038, .955, 1.15], [1.028, .92,  1.16], .12 ],
  [445, [1.024, .97,  1.09], [1.019, .95,  1.10], 0   ],
  [530, [1.008, .99,  1.03], [1.007, .985, 1.04], 0   ],
  [640, [1,     1,    1   ], [1,     1,    1   ], 0   ],
];

const TAP_DURATION = TAP_SAMPLES[TAP_SAMPLES.length - 1][0];

const tapProfiles = [1, 2].map(col =>
  [0, 1, 2].map(axis => makeHermiteTrack(TAP_SAMPLES, TAP_SAMPLES.map(row => row[col][axis]))));
const tapGlassTrack = makeHermiteTrack(TAP_SAMPLES, TAP_SAMPLES.map(row => row[3]));

const createLensLift = (now = defaultClock) =>
  createBaseLensLift(now, { riseMs: PRESS_RISE_MS, releaseMs: PRESS_RELEASE_MS });
const createLensReflection = (now = defaultClock) =>
  createBaseLensReflection(now, { releaseMs: REFLECTION_RELEASE_MS });

function tabSlotWidth(layout) {
  const inset = TABS_STYLE.insetRpx * layout.rpx;
  const count = Math.max(1, layout.tabs?.length || 3);
  return (layout.layoutWidth - 2 * inset) / count;
}

function lensGeometry(layout, frame, lift = 0) {
  const inset = TABS_STYLE.insetRpx * layout.rpx;
  const slot = tabSlotWidth(layout);
  const scaleX = (frame.scaleX ?? 1) * (1 + TABS_STYLE.liftScaleX * lift);
  const scaleY = (frame.scaleY ?? 1) * (1 + TABS_STYLE.liftScaleY * lift);
  return {
    x: inset + slot * (.5 + frame.position / 100),
    y: layout.layoutHeight / 2,
    width: slot * scaleX,
    height: (layout.layoutHeight - 2 * inset) * scaleY,
    scaleX,
    scaleY,
  };
}

function containsLensPoint(rect, box, layout, touch) {
  if (!(box?.width > 0 && box.height > 0)) return false;
  const localX = (touch.clientX - box.left) * layout.layoutWidth / box.width;
  const localY = (touch.clientY - box.top) * layout.layoutHeight / box.height;
  if (localY < -6 || localY > layout.layoutHeight + 6) return false;
  return Math.abs(localX - rect.x) <= rect.width / 2 + 4;
}

function createTabsDrag(now = defaultClock) {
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

  function read(layout, lift, time = now()) {
    if (drag) {
      if (!layout) return null;
      const { position, velocity, lastInputAt } = drag;
      const stretch = shapeAt(time);
      let scaleX = 1 + stretch;
      const rect = lensGeometry(layout, { position }, lift);
      const room = Math.min(rect.x, layout.layoutWidth - rect.x) + layout.padX;
      const maxWidth = 2 * (room - layout.canvasWidth / layout.buffer[0]);
      scaleX = Math.min(scaleX, maxWidth / rect.width);
      const scaleY = 1 / (1 + (scaleX - 1) * 0.85);
      return {
        position,
        velocity,
        scaleX,
        scaleY,
        active: time - lastInputAt < RUNOUT_MS + SHAPE_SETTLE_MS,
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
      position: position + (delta + momentum) * remaining,
      velocity: (velocity - decay * momentum) * remaining,
      scaleX: 1 + (from.scaleX - 1) * shape,
      scaleY: 1 + (from.scaleY - 1) * shape,
      active: true,
      gesture: 'snap',
    };
  }

  function move(touch, x, frame, layout) {
    const travel = x - touch.clientX;
    if (!drag && Math.abs(travel) < DRAG_THRESHOLD_PX) return false;
    const time = now();
    const count = Math.max(1, layout.tabs?.length || 3);
    const max = (count - 1) * 100;
    if (!drag) {
      snap = null;
      drag = {
        origin: frame.position,
        position: frame.position,
        lastX: touch.clientX,
        lastInputAt: touch.at,
        fromStretch: (frame.scaleX ?? 1) - 1,
        targetStretch: 0,
        boundaryStretch: 0,
        velocity: 0,
      };
    }
    if (x === drag.lastX) return false;
    const rate = 100 * touch.layoutPixelsPerScreenPixel / tabSlotWidth(layout);
    const elapsed = Math.max(4, time - drag.lastInputAt);
    const velocity = (x - drag.lastX) * rate / elapsed;
    const raw = drag.origin + travel * rate;
    const edge = Math.max(0, Math.min(max, raw));
    const rubber = Math.tanh((raw - edge) / RUBBER_SCALE);
    const boundaryStretch = -BOUNDARY_STRETCH * Math.abs(rubber);
    const position = edge + MAX_OVERTRAVEL * rubber;
    const fromStretch = shapeAt(time);
    const targetStretch = MAX_STRETCH * Math.tanh(Math.abs(velocity) / VELOCITY_SCALE) * (1 - Math.abs(rubber)) + boundaryStretch;
    Object.assign(drag, {
      position,
      velocity: (position - drag.position) / elapsed,
      lastX: x,
      lastInputAt: time,
      fromStretch,
      targetStretch,
      boundaryStretch,
    });
    return true;
  }

  function hold(frame, touch) {
    snap = null;
    drag = {
      origin: frame.position,
      position: frame.position,
      lastX: touch.clientX,
      lastInputAt: touch.at,
      fromStretch: (frame.scaleX ?? 1) - 1,
      targetStretch: 0,
      boundaryStretch: 0,
      velocity: 0,
    };
  }

  function settle(position, from) {
    const started = now();
    const distance = position - from.position;
    const recent = from.inputAt == null || started - from.inputAt < RUNOUT_MS;
    const speed = recent ? (from.velocity ?? 0) * Math.sign(distance) : 0;
    const velocity = Math.min(Math.abs(distance) * .016, Math.max(0, speed)) * Math.sign(distance);
    drag = null;
    snap = { position, from, velocity, at: started };
    return SNAP_MS;
  }

  return {
    read,
    move,
    hold,
    settle,
    isDragging: () => Boolean(drag),
    isSnapping: () => Boolean(snap),
    reset() { drag = null; snap = null; },
  };
}

function restingPose(position, gesture) {
  return { position, scaleX: 1, scaleY: 1, lift: 0, glassMix: 0, active: false, gesture };
}

function createTabsTapFlight(now = defaultClock) {
  let flight = null;

  function start(targetIndex, tabCount, currentPose, time = now()) {
    const target = targetIndex * 100;
    const from = { ...restingPose(target, 'idle'), ...currentPose };
    const distance = Math.abs(target - from.position);
    const maxDistance = Math.max(100, (tabCount - 1) * 100);
    const weight = maxDistance > 100 ? Math.min(1, Math.max(0, (distance - 100) / (maxDistance - 100))) : 0;
    flight = { targetIndex, from, target, time, weight };
    return TAP_DURATION;
  }

  function read(selectedIndex, time = now()) {
    const defaultPos = Math.max(0, selectedIndex) * 100;
    if (!flight) return restingPose(defaultPos, 'idle');
    const { from, target, time: startedAt, weight } = flight;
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
    const height = axis(2);
    const glass = tapGlassTrack(i, t, span);
    return {
      position: mix(from.position, target, axis(0)),
      scaleX: axis(1) + (from.scaleX - 1) * carry,
      scaleY: height + (from.scaleY - 1) * carry,
      lift: Math.min(1, (height - 1) / .25 + from.lift * carry),
      glassMix: glass + (1 - glass) * from.glassMix * carry,
      active: true,
      gesture: 'tap',
      direction: target >= from.position ? 1 : -1,
    };
  }

  return { start, read, isActive: () => Boolean(flight), reset() { flight = null; } };
}

function nearestTab(position, count, current) {
  let nearest = current;
  for (let index = 0; index < count; index++) {
    if (Math.abs(index * 100 - position) < Math.abs(nearest * 100 - position)) nearest = index;
  }
  return nearest;
}

function createTabsSession(clock = defaultClock) {
  const lift = createLensLift(clock);
  const reflection = createLensReflection(clock);
  const drag = createTabsDrag(clock);
  const tap = createTabsTapFlight(clock);

  function readFrame(selectedIndex, layout, liftState = lift.read(), time = clock()) {
    return drag.read(layout, liftState.value, time) || tap.read(selectedIndex, time);
  }

  function beginTapSwitch({ previous, target, tabCount, layout, displayed }) {
    const now = clock();
    const liftState = lift.read(now);
    const reflectionState = reflection.read(now);
    const carried = layout ? drag.read(layout, liftState.value, now) : null;
    if (carried && layout) {
      drag.reset();
      lift.reset();
      reflection.reset();
      const carriedRect = lensGeometry(layout, carried, liftState.value);
      tap.start(target, tabCount, {
        position: carried.position,
        scaleX: carriedRect.scaleX,
        scaleY: carriedRect.scaleY,
        lift: liftState.value,
        glassMix: reflectionState.value,
      }, now);
    } else {
      const origin = previous < 0 ? target : previous;
      const currentTap = tap.read(origin, now);
      const fromPose = displayed || (tap.isActive() ? currentTap : {
        ...currentTap,
        scaleX: currentTap.scaleX * (1 + TABS_STYLE.liftScaleX * liftState.value),
        scaleY: currentTap.scaleY * (1 + TABS_STYLE.liftScaleY * liftState.value),
        lift: liftState.value,
        glassMix: reflectionState.value,
      });
      lift.reset();
      reflection.reset();
      tap.start(target, tabCount, fromPose, now);
    }
  }

  function beginDragSnapSwitch({ target, from }) {
    tap.reset();
    drag.settle(target * 100, from);
    lift.set(false);
    reflection.release();
  }

  function settleCurrentDrag(index, from) {
    tap.reset();
    return drag.settle(index * 100, from);
  }

  function resetAll() {
    drag.reset();
    tap.reset();
    lift.reset();
    reflection.reset();
  }

  return {
    clock, lift, reflection, drag, tap, readFrame,
    beginTapSwitch, beginDragSnapSwitch, settleCurrentDrag, resetAll,
  };
}

module.exports = {
  defaultClock,
  PRESS_RISE_MS,
  PRESS_RELEASE_MS,
  REFLECTION_RELEASE_MS,
  DRAG_THRESHOLD_PX,
  SNAP_MS,
  TAP_DURATION,
  tabSlotWidth,
  lensGeometry,
  containsLensPoint,
  createLensLift,
  createLensReflection,
  createTabsDrag,
  createTabsTapFlight,
  createTabsSession,
  nearestTab,
};
