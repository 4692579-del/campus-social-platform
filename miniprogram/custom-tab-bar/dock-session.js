// UiUi TabBar::handleSelection / advanceAnimations. The spring persists across
// retargets. Only displayed frames advance time, never touch or route callbacks.
const { defaultClock } = require('../utils/liquid-glass-lens');
const { createDockMotion, dockMetrics } = require('./dock-motion');

function createDockSession(clock = defaultClock) {
  let released, layout, metrics, motion, selected, last, tracking, frame;

  function reset(next, index) {
    layout = next;
    selected = index;
    released = tracking = last = null;
    if (!layout) { motion = frame = null; return; }
    metrics = dockMetrics(layout);
    motion = createDockMotion(metrics, Math.max(0, index));
    frame = motion.advance(0);
  }

  function start(next, current, tab) {
    if (layout !== next || current !== selected) reset(next, current);
    released = null;
    tracking = { tab, highlight: tab };
    last = clock();
    if (!layout.reduced) motion.press(tab);
  }

  function contactPoint(x, y, dx, dy) {
    if (!tracking) return;
    if (layout.reduced) return;
    motion.contactPoint(x, y, dx, dy);
    if (last == null) last = clock();
  }

  function drag(dx, finger) {
    if (!tracking) return;
    const { center, rest, inset, slot } = metrics;
    if (!layout.reduced) motion.move(center(tracking.tab) + dx);
    const hit = Math.floor((finger - inset) / slot);
    if (layout.metricKey) {
      tracking.highlight = Math.max(0, Math.min(layout.items.length - 1, hit));
    } else if (hit === layout.publishSlot) tracking.highlight = selected;
    else if (Math.abs(finger - center(selected)) < rest.w / 2) tracking.highlight = selected;
    else if (hit >= 0 && hit <= layout.items.length) {
      tracking.highlight = hit - Number(hit > layout.publishSlot);
    }
    if (last == null) last = clock();
  }

  function finish(cancelled) {
    const tab = cancelled || !tracking ? selected : tracking.highlight;
    tracking = null;
    if (last == null) last = clock();
    released = tab;
    if (!layout.reduced) motion.settle(tab);
    return tab;
  }

  function select(next, previous, index) {
    if (!next || next.reduced) return reset(next, index);
    if (layout !== next || previous !== selected) reset(next, previous);
    if (released !== index) {
      start(next, previous, index);
      finish(false);
    }
    released = null;
    selected = index;
  }

  function read(next, index) {
    if (layout !== next || index !== selected) reset(next, index);
    if (last != null) {
      const now = Math.max(last, clock());
      frame = motion.advance((now - last) / 1000);
      last = frame.active ? now : null;
    }
    return frame;
  }

  return { clock, reset, start, contactPoint, drag, finish, select, read, current: () => frame,
    isMoving: () => !!tracking || !!(frame && frame.lens.lift > .01) };
}
module.exports = { createDockSession };
