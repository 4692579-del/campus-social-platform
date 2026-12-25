// UiUi cc7b613f SwitchModernVisualElement, light appearance (MIT, utils/motion/LICENSE-UiUi.txt).
const TRACK = { w: 63, h: 28 };
const KNOB = { w: 37, h: 24 };
const RAISED = { w: 58, h: 115 / 3 };
const MARGIN = { x: 48, top: 32, bottom: 40 };
const PAD = (TRACK.h - KNOB.h) / 2;
const TRAVEL = TRACK.w - KNOB.w - PAD * 2;
const CANVAS_WIDTH = TRACK.w + MARGIN.x * 2;
const CANVAS_HEIGHT = TRACK.h + MARGIN.top + MARGIN.bottom;
const TOKENS = { track: 'rgba(60,60,67,0.2980392157)', accent: '#34C759' };

module.exports = { TRACK, KNOB, RAISED, MARGIN, PAD, TRAVEL, CANVAS_WIDTH, CANVAS_HEIGHT, TOKENS };
