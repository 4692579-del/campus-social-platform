// UiUi SegmentedControl.cpp, phone style (MIT, utils/motion/LICENSE-UiUi.txt).
const { defaultClock } = require('../../utils/liquid-glass-lens');
const { createLensDriver, frameMethods } = require('../../utils/motion/lens-drag');
const { Spring } = require('../../utils/motion/spring');
const { rubberBandOffset } = require('../../utils/motion/rubber-band');
const { segments, TABS_STYLE } = require('./tabs-settings');

const slide = Spring.fromResponse(0.4, 0.85);
const follow = Spring.fromResponse(0.2, 0.85);
const resize = Spring.fromResponse(0.25, 1);

function createTabsSession(clock = defaultClock) {
  let driver, slots, width, targetWidth;

  function reset(layout, index) {
    slots = segments(layout.layoutWidth, Math.max(1, layout.tabs.length));
    const start = slots[index] || slots[0];
    const inset = TABS_STYLE.insetRpx * layout.rpx;
    const rest = { w: Math.max(1, start.w - 2 * inset), h: Math.max(1, layout.layoutHeight - 2 * inset) };
    const raised = { w: start.w + 20, h: rest.h + 16 };
    width = { x: start.w, v: 0 };
    targetWidth = start.w;
    driver = createLensDriver(clock, start.center, rest, raised, false, (center, moving, dt) => {
      resize.update(width, targetWidth, dt);
      const resizing = Math.abs(width.x - targetWidth) >= .001 || Math.abs(width.v) >= .001;
      if (!resizing) { width.x = targetWidth; width.v = 0; }
      return { center, widthDelta: width.x - start.w, resizing };
    });
  }

  function indexAt(x) {
    const i = slots.findIndex(s => x < s.x + s.w);
    return i < 0 ? slots.length - 1 : i;
  }

  function drag(index, delta, fingerX) {
    const first = slots[0], last = slots[slots.length - 1];
    const x = slots[index].center + delta;
    targetWidth = slots[indexAt(fingerX)].w;
    driver.aim(first === last ? first.center : rubberBandOffset(x, first.center, last.center, 12), follow, true);
  }

  function select(index, tap = false) {
    const slot = slots[index];
    if (!slot) return;
    targetWidth = slot.w;
    // A tap on another segment lifts on touch-up. External index changes only slide.
    if (tap) driver.aim(slot.center, slide, true);
    driver.aim(slot.center, slide, false);
  }

  return { clock, reset, select, drag, indexAt, read: () => driver.read() };
}

module.exports = { createTabsSession, frameMethods };
