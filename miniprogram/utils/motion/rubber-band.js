// UiUi cc7b613f ScrollPhysics.cpp (MIT, see LICENSE-UiUi.txt).
// All four arguments use the same coordinate space. Range is the asymptotic travel.
const COEFFICIENT = 0.55;

function rubberBandDistance(distance, range) {
  if (Math.abs(range) < Number.EPSILON) return distance;
  return Math.sign(distance) * range * (1 - 1 / (1 + Math.abs(distance) * COEFFICIENT / range));
}

function rubberBandOffset(offset, min, max, range) {
  const edge = Math.max(min, Math.min(max, offset));
  return edge + rubberBandDistance(offset - edge, range);
}

function unbandOffset(offset, min, max, range) {
  if (Math.abs(range) < Number.EPSILON) return offset;
  const edge = Math.max(min, Math.min(max, offset));
  const distance = offset - edge;
  // A programmatic animation can go beyond the drag asymptote.
  const bounded = Math.min(Math.abs(distance), range * (1 - 1e-9));
  return edge + Math.sign(distance) * (range * bounded / (range - bounded) / COEFFICIENT);
}

module.exports = { rubberBandDistance, rubberBandOffset, unbandOffset };
