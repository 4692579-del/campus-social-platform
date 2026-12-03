const { dockSlotWidth, lensGeometry } = require('./dock-motion');

const DRAG_THRESHOLD_PX = 4;
const RUNOUT_MS = 36;
const SHAPE_SETTLE_MS = 300;
const SNAP_MS = 400;
const MAX_OVERTRAVEL = 9; // Percent of one slot.
const MAX_STRETCH = .24;
const HANDOFF_WAIT_LIMIT_MS = 1000;

function elasticValue(from, to, elapsed) {
  return to + (from - to) * Math.exp(-elapsed / 72) * Math.cos(elapsed / 34);
}

function createDockDrag(now) {
  let drag, snap;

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
      let scaleX = 1 + shapeAt(time);
      const rect = lensGeometry(layout, { position }, lift);
      const room = Math.min(rect.x, layout.layoutWidth - rect.x) + layout.padX;
      // Keep the lens and its antialiased edge inside the existing buffer.
      const maxWidth = 2 * (room - layout.canvasWidth / layout.buffer[0]);
      scaleX = Math.min(scaleX, maxWidth / rect.width);
      return {
        position, velocity, scaleX, scaleY: 1 / scaleX,
        active: time - lastInputAt < RUNOUT_MS + SHAPE_SETTLE_MS,
        gesture: 'drag', inputAt: lastInputAt,
      };
    }
    if (!snap) return null;
    if (snap.at === null) {
      if (time - snap.queuedAt < HANDOFF_WAIT_LIMIT_MS) {
        return {
          position: snap.from.position,
          velocity: snap.velocity,
          scaleX: snap.from.scaleX ?? 1,
          scaleY: snap.from.scaleY ?? 1,
          active: false,
          waiting: true,
          gesture: 'snap',
        };
      }
      snap = null;
      return null;
    }
    const elapsed = Math.max(0, time - snap.at);
    if (elapsed >= SNAP_MS) {
      snap = null;
      return null;
    }
    const { from, position, velocity } = snap;
    const decay = .021;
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
      active: true, gesture: 'snap',
    };
  }

  function move(touch, x, frame, layout) {
    const travel = x - touch.clientX;
    if (!drag && Math.abs(travel) < DRAG_THRESHOLD_PX) return false;
    const time = now();
    const max = layout.items.length * 100;
    if (!drag) {
      snap = null;
      drag = { origin: frame.position, position: frame.position, lastX: touch.clientX, lastInputAt: touch.at,
        fromStretch: frame.scaleX - 1 || 0, targetStretch: 0, boundaryStretch: 0, velocity: 0 };
    }
    if (x === drag.lastX) return false;
    const rate = 100 * touch.layoutPixelsPerScreenPixel / dockSlotWidth(layout);
    const elapsed = Math.max(4, time - drag.lastInputAt);
    const velocity = (x - drag.lastX) * rate / elapsed;
    const raw = drag.origin + travel * rate;
    const edge = Math.max(0, Math.min(max, raw));
    const excess = raw - edge;
    const rubber = Math.tanh(excess / 65);
    const boundaryStretch = -.075 * Math.abs(rubber);
    const position = edge + MAX_OVERTRAVEL * rubber;
    const fromStretch = shapeAt(time);
    const targetStretch = MAX_STRETCH * Math.tanh(Math.abs(velocity) / .85) * (1 - Math.abs(rubber)) + boundaryStretch;
    Object.assign(drag, { position, velocity: (position - drag.position) / elapsed, lastX: x, lastInputAt: time,
      fromStretch, targetStretch, boundaryStretch });
    return true;
  }

  function settle(position, from, waiting = false) {
    const started = now();
    const distance = position - from.position;
    const recent = from.inputAt == null || started - from.inputAt < RUNOUT_MS;
    const speed = recent ? (from.velocity ?? 0) * Math.sign(distance) : 0;
    const velocity = Math.min(Math.abs(distance) * .016, Math.max(0, speed)) * Math.sign(distance);
    drag = null;
    snap = { position, from, velocity, at: waiting ? null : started, queuedAt: started };
    return SNAP_MS;
  }

  function resume(time = now()) {
    if (!snap || snap.at !== null) return false;
    snap.at = time;
    return true;
  }

  return {
    read, move, settle, resume,
    isDragging: () => Boolean(drag),
    isSnapping: () => Boolean(snap),
    reset() { drag = null; snap = null; },
  };
}

function nearestTab(position, items, publishSlot, current) {
  const slot = index => (index < publishSlot ? index : index + 1) * 100;
  let nearest = current;
  for (let index = 0; index < items.length; index++) {
    if (Math.abs(slot(index) - position) < Math.abs(slot(nearest) - position)) nearest = index;
  }
  return nearest;
}

module.exports = { createDockDrag, nearestTab, SNAP_MS };
