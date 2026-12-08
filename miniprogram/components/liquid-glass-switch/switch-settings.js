// Liquid Glass UI Switch.tsx and controls/glass/tokens.ts (MIT, see LICENSE-switch.txt).
const TRACK = { w: 137, h: 60 };
const KNOB = { w: 81, h: 51 };
const MARGIN = { x: 60, top: 50, bottom: 130 };
const PAD = (TRACK.h - KNOB.h) / 2;
const TRAVEL = TRACK.w - KNOB.w - PAD * 2;
const UNIT = 28 / TRACK.h;
const CANVAS_WIDTH = (TRACK.w + MARGIN.x * 2) * UNIT;
const CANVAS_HEIGHT = (TRACK.h + MARGIN.top + MARGIN.bottom) * UNIT;
const TOKENS = { surface: '#dedfe2', track: '#c6c5c9', accent: '#3291FF' };

module.exports = { TRACK, KNOB, MARGIN, PAD, TRAVEL, UNIT, CANVAS_WIDTH, CANVAS_HEIGHT, TOKENS };
