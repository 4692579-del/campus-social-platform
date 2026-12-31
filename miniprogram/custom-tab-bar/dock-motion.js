// UiUi TabBar + Automatic Flex. Logical points, seconds. See utils/motion/LICENSE-UiUi.txt.
const { Spring } = require('../utils/motion/spring');
const { createLiquidLens } = require('../utils/motion/liquid-lens');

const slide = Spring.fromResponse(.4, .85);
const follow = Spring.fromResponse(.2, .85);
const contact = Spring.fromResponse(.314, .625);
const release = Spring.fromResponse(.36, .6);
const glowIn = Spring.fromResponse(.1, 1);
const glowOut = Spring.fromResponse(.5, 1);
const glowTrack = Spring.fromResponse(.15, 1);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

function dockMetrics({ layoutWidth: width, layoutHeight: height, items, rpx, publishSlot, metricKey }) {
  // Preserve the five equal Cui touch cells and icon centres. The rest inset
  // is 4pt on every side, just as in TabBar::layoutSubviews.
  const inset = 10 * rpx;
  const slot = (width - 2 * inset) / (items.length + Number(!metricKey));
  const rest = { w: slot + 2 * (inset - 4), h: height - 8 };
  const raised = { w: rest.w + 16, h: rest.h + 16 };
  const center = index => inset + slot * (.5 + index + Number(index >= publishSlot));
  return { width, height, inset, slot, rest, raised, center };
}

function createDockMotion(metrics, index) {
  const { center, rest, raised, width, height } = metrics;
  const lens = createLiquidLens(rest, raised, false);
  const position = { x: center(index), v: 0 };
  const t = clamp((height - 44) / 116, 0, 1);
  const liftScale = 1 + (16 - 12 * t) / width;
  const threshold = 6000 + 18000 * t;
  const axis = x => ({ x, v: 0 });
  const platter = [axis(1), axis(1), axis(0), axis(0)];
  const glow = axis(0), spot = axis(0), diameter = axis(1);
  const lightX = axis(position.x), lightY = axis(height / 2);
  let target = position.x, held = false, changed = false, pending = false;
  let fingerX = position.x, fingerY = height / 2, stretchX = 0, stretchY = 0;
  let samplePress = false, dissipated = false;
  function press(tab) {
    target = center(tab);
    held = samplePress = true;
    changed = pending = dissipated = false;
    stretchX = stretchY = 0;
    lightX.x = fingerX = target;
    lightY.x = fingerY = height / 2;
    lightX.v = lightY.v = diameter.v = 0;
    diameter.x = 1;
    lens.setLifted(true);
  }
  function contactPoint(x, y, dx, dy) {
    fingerX = clamp(x, 0, width);
    fingerY = clamp(y, 0, height);
    // Automatic Flex weights movement inside the platter by one quarter.
    stretchX = (dx - .75 * (fingerX - (x - dx))) / threshold;
    stretchY = (dy - .75 * (fingerY - (y - dy))) / threshold;
    dissipated ||= Math.hypot(dx, dy) > 50;
  }
  function move(x) {
    changed = true;
    target = clamp(x, rest.w / 2, width - rest.w / 2);
  }
  function lowerWhenNear() {
    if (pending && Math.abs(position.x - target) < 8) {
      pending = false;
      lens.setLifted(false);
      return true;
    }
  }
  function settle(tab) {
    held = changed = false;
    target = center(tab);
    pending = true;
    lowerWhenNear();
  }
  function advance(dt) {
    (changed ? follow : slide).update(position, target, dt);
    const moving = Math.abs(position.x - target) >= .001 || Math.abs(position.v) >= .001;
    if (!moving) { position.x = target; position.v = 0; }
    const changing = lens.step(dt, position.x);
    const lowering = lowerWhenNear();
    const up = held || samplePress;
    const scale = up ? liftScale : 1;
    const extra = up ? Math.abs(stretchX) - Math.abs(stretchY) : 0;
    const goals = [scale + extra, scale - extra, up ? width * stretchX : 0, up ? height * stretchY : 0];
    let scaling = false;
    platter.forEach((value, i) => {
      const goal = goals[i];
      (up ? contact : release).update(value, goal, dt);
      if (Math.abs(value.x - goal) > .0001 || Math.abs(value.v) > .001) scaling = true;
      else { value.x = goal; value.v = 0; }
    });
    (up ? glowIn : glowOut).update(glow, Number(up), dt);
    const spotSpring = dissipated || !up ? glowOut : glowIn;
    spotSpring.update(spot, up ? dissipated ? .5 : 1 : 0, dt);
    spotSpring.update(diameter, up ? 1 : 4, dt);
    glowTrack.update(lightX, fingerX, dt);
    glowTrack.update(lightY, fingerY, dt);
    const glowing = up ? Math.abs(glow.x - 1) > .001 || Math.abs(spot.x - (dissipated ? .5 : 1)) > .001 ||
      Math.hypot(lightX.x - fingerX, lightY.x - fingerY) > .01 : glow.x > .001;
    if (dt > 0) samplePress = false;
    return {
      lens: lens.frame(position.x), center: position.x, scale: platter[0].x, scaleY: platter[1].x,
      tx: platter[2].x, ty: platter[3].x,
      glow: up || glowing ? [(1 - t) * glow.x, (.3 - .1 * t) * spot.x, lightX.x, lightY.x, diameter.x] : null,
      active: moving || lowering || changing || scaling || glowing || pending || (up && !held) || samplePress,
    };
  }
  return { press, contactPoint, move, settle, advance };
}

module.exports = { dockMetrics, createDockMotion };
