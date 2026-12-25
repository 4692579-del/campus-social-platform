// UiUi SegmentedControl, equal-width segments in physical order.
const TABS_STYLE = { insetRpx: 6, fontSize: 13, idleFontWeight: 400, activeFontWeight: 500 };

function segments(width, count) {
  const equal = width / count;
  let carry = 0, x = 0;
  return Array.from({ length: count }, (_, i) => {
    const w = i === count - 1 ? width - x : Math.floor(equal + carry);
    carry = equal - w;
    const segment = { x, w, center: x + w / 2 };
    x += w;
    return segment;
  });
}

module.exports = { TABS_STYLE, segments };
