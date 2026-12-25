// Page bindings express the normalized value in the original 6..94 percent range.
// The actual thumb center travels between half-thumb insets in logical points.
const SLIDER_STYLE = { trackStart: 6, trackEnd: 94, trackHeight: 6, w: 37, h: 24 };
const normalized = position => (position - SLIDER_STYLE.trackStart) /
  (SLIDER_STYLE.trackEnd - SLIDER_STYLE.trackStart);

module.exports = { SLIDER_STYLE, normalized };
