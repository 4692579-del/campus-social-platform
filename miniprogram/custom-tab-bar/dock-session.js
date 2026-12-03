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
  let handoff = null;

  function readFrame(selected, publishSlot, layout, liftState = lift.read(), time = clock()) {
    return drag.read(layout, liftState.value, time) || tap.read(selected, publishSlot, time);
  }

  function beginTapSwitch({ animationId, previous, target, publishSlot, itemCount, layout, waiting = false }) {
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
      }, now, waiting);
    } else {
      const origin = previous < 0 ? target : previous;
      const currentTap = tap.read(origin, publishSlot, now);
      const fromPose = tap.isActive() ? currentTap : {
        ...currentTap,
        scaleX: currentTap.scaleX * (1 + .36 * liftState.value),
        scaleY: currentTap.scaleY * (1 + .38 * liftState.value),
        lift: liftState.value,
        glassMix: reflectionState.value,
      };
      lift.reset();
      reflection.reset();
      tap.start(target, publishSlot, itemCount, fromPose, now, waiting);
    }
    handoff = { id: animationId, index: target, mode: 'tap' };
  }

  function beginDragSnapSwitch({ animationId, target, publishSlot, from, waiting = false }) {
    tap.reset();
    const targetPos = slotPosition(target, publishSlot);
    drag.settle(targetPos, from, waiting);
    lift.set(false, waiting);
    reflection.release(waiting);
    handoff = { id: animationId, index: target, mode: 'snap' };
  }

  function startHandoff(index, animationId) {
    if (!handoff || handoff.index !== index || (animationId !== undefined && handoff.id !== animationId)) {
      return false;
    }
    const now = clock();
    const resumedTap = tap.resume(now);
    const resumedSnap = drag.resume(now);
    const resumedLift = lift.resume(now);
    const resumedReflection = reflection.resume(now);
    return Boolean(resumedTap || resumedSnap || resumedLift || resumedReflection);
  }

  function rollbackHandoff({ animationId, previous, publishSlot, itemCount, layout }) {
    if (handoff && handoff.id !== animationId) return false;
    const now = clock();
    const liftState = lift.read(now);
    const reflectionState = reflection.read(now);
    const activeDrag = drag.read(layout, liftState.value, now);
    if (activeDrag) {
      drag.settle(slotPosition(previous, publishSlot), activeDrag, false);
      lift.resume(now);
      reflection.resume(now);
    } else {
      const currentTap = tap.read(handoff ? handoff.index : previous, publishSlot, now);
      tap.start(previous, publishSlot, itemCount, currentTap, now, false);
    }
    handoff = null;
    return true;
  }

  function settleCurrentDrag(index, publishSlot, from) {
    handoff = null;
    tap.reset();
    return drag.settle(slotPosition(index, publishSlot), from, false);
  }

  function resetAll() {
    handoff = null;
    lift.reset();
    reflection.reset();
    drag.reset();
    tap.reset();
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
    startHandoff,
    rollbackHandoff,
    settleCurrentDrag,
    hasActiveHandoff: index => Boolean(handoff && (index === undefined || handoff.index === index)),
    clearHandoff(index) {
      if (!handoff || index === undefined || handoff.index === index) handoff = null;
    },
    resetAll,
  };
}

const sharedDockSession = createDockSession();

module.exports = { createDockSession, sharedDockSession, defaultClock };
