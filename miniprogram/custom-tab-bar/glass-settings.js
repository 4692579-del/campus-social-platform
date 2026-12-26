const { DEFAULT_BLUR, clampBlur } = require('../utils/dock-blur');
const { regularGlass, backdrop } = require('../utils/regular-glass/material');

const GLASS_DEFAULTS = Object.freeze({ backdropBlur: DEFAULT_BLUR });

function settingsForBlur(blur) {
  return { backdropBlur: clampBlur(blur) };
}

function backdropStyle(settings = GLASS_DEFAULTS, layout) {
  const { layoutWidth = 335, layoutHeight = 52, buffer, canvasWidth } = layout || {};
  const dpr = buffer ? buffer[0] / canvasWidth : 2;
  const glass = regularGlass(layoutWidth, layoutHeight, dpr, settings.backdropBlur, Infinity);
  return `--lab-backdrop-filter:${backdrop(glass).filter};`;
}

module.exports = { GLASS_DEFAULTS, settingsForBlur, backdropStyle };
