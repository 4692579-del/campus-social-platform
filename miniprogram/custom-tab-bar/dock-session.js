const { lensGeometry, createLensLift, createLensReflection } = require('./dock-motion');
const { createDockDrag } = require('./dock-drag');
const { createTapFlight, slotPosition } = require('./dock-tap-flight');

const defaultClock = () => (typeof performance !== 'undefined' && typeof performance.now === 'function'
  ? performance.now()
  : Date.now());

function createDockSession(clock = defaultClock) {
  const lift = createLensLift(clock);
  const reflection = createLensReflection(clock);
  const drag = createDockDrag(clock);
  const tap = createTapFlight(clock);

  function readFrame(selected, publishSlot, layout, liftState = lift.read(), time = clock()) {
    return drag.read(layout, liftState.value, time) || tap.read(selected, publishSlot, time);
  }

  function beginTapSwitch({ previous, target, publishSlot, itemCount, layout, displayed }) {
    const now = clock();
    const liftState = lift.read(now);
    const reflectionState = reflection.read(now);
    const carried = layout ? drag.read(layout, liftState.value, now) : null;
    if (carried && layout) {
      drag.reset();
      lift.reset();
      reflection.reset();
      const carriedRect = lensGeometry(layout, carried, liftState.value);
      tap.start(target, publishSlot, itemCount, {
        position: carried.position,
        scaleX: carriedRect.scaleX,
        scaleY: carriedRect.scaleY,
        lift: liftState.value,
        glassMix: reflectionState.value,
      }, now);
    } else {
      const origin = previous < 0 ? target : previous;
      const currentTap = tap.read(origin, publishSlot, now);
      const fromPose = displayed || (tap.isActive() ? currentTap : {
        ...currentTap,
        scaleX: currentTap.scaleX * (1 + .36 * liftState.value),
        scaleY: currentTap.scaleY * (1 + .38 * liftState.value),
        lift: liftState.value,
        glassMix: reflectionState.value,
      });
      lift.reset();
      reflection.reset();
      tap.start(target, publishSlot, itemCount, fromPose, now);
    }
  }

  function beginDragSnapSwitch({ target, publishSlot, from }) {
    tap.reset();
    const targetPos = slotPosition(target, publishSlot);
    drag.settle(targetPos, from, false);
    lift.set(false, false);
    reflection.release(false);
  }

  function settleCurrentDrag(index, publishSlot, from) {
    tap.reset();
    return drag.settle(slotPosition(index, publishSlot), from, false);
  }

  return {
    clock,
    lift,
    reflection,
    drag,
    tap,
    readFrame,
    beginTapSwitch,
    beginDragSnapSwitch,
    settleCurrentDrag,
  };
}

module.exports = { createDockSession, defaultClock };
