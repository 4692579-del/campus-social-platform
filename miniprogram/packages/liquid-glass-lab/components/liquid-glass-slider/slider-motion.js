// UiUi SliderGlassVisualElement.cpp (MIT, utils/motion/LICENSE-UiUi.txt).
const { defaultClock } = require('../../../../utils/liquid-glass-lens');
const { createLensDriver, frameMethods } = require('../../../../utils/motion/lens-drag');
const { Spring } = require('../../../../utils/motion/spring');
const { rubberBandOffset } = require('../../../../utils/motion/rubber-band');
const { SLIDER_STYLE: style, normalized } = require('./slider-settings');

const jump = Spring.fromResponse(.4, .8);
const pan = Spring.fromResponse(.4, 1);
const clamp = x => Math.min(1, Math.max(0, x));

function sliderGeometry(value, width, interactive) {
  const raw = value * width;
  const overflow = rubberBandOffset(raw, 0, width, 12) - clamp(value) * width;
  const amount = Math.abs(overflow);
  const w = width + .73 * amount;
  const x = .77 * overflow - .365 * amount;
  const h = style.trackHeight - 4 * amount / 12;
  const t = clamp(value);
  const thumb = style.w * Math.min(1, t / .02, (1 - t) / .02);
  const fill = thumb * .5 + t * (w - thumb);
  const origin = x + (w - style.w) * t;
  const center = (interactive ? origin : Math.round(origin)) + style.w / 2;
  return { center, track: { x, w, h, fill } };
}

function createSliderSession(clock = defaultClock) {
  let driver, pressed, position;
  function reset(layout, initial) {
    pressed = false;
    position = initial;
    const raised = { w: style.w * 1.55, h: style.h * 1.55 };
    driver = createLensDriver(clock, normalized(initial), style, raised, true,
      (value, interactive) => sliderGeometry(value, layout.layoutWidth, interactive));
  }
  function aim(next, interactive, held, raw = next) {
    position = next;
    pressed = held;
    const outside = raw < style.trackStart || raw > style.trackEnd;
    driver.aim(normalized(outside && held ? raw : next), interactive ? pan : jump, held);
  }
  function sync(next) {
    if (driver && !pressed && next !== position) aim(next, false, false);
  }
  return {
    clock, reset, aim, sync, read: () => driver.read(),
    presented: () => driver?.position(),
  };
}

module.exports = { createSliderSession, sliderGeometry, frameMethods };
