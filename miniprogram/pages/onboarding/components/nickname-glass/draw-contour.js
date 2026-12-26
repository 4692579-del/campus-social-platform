const { cardDistance, cornerExtent } = require('../profile-card');

// Trace the same signed distance field as the WebGL shader. The outline is
// symmetric about its horizontal axis, so trace one half and reflect it.
function traceContour({ body, droplet }, canvasWidth) {
  const field = cardDistance(body.hx, body.hy);
  const distance = (x, y) => {
    const capsule = field(x - body.x, y);
    if (!droplet) return capsule;
    const circle = Math.hypot(x - droplet.x, y) - droplet.radius;
    const softness = droplet.softness;
    const blend = Math.max(0, softness - Math.abs(circle - capsule)) / softness;
    return Math.min(circle, capsule) - softness * blend * blend / 4;
  };
  const edge = (a, b) => {
    for (let i = 0; i < 8; i++) {
      const x = (a + b) / 2;
      if (distance(x, 0) < 0) a = x;
      else b = x;
    }
    return (a + b) / 2;
  };
  const parts = [];
  let top = null;
  const flat = body.hx - cornerExtent(body.hx, body.hy);
  for (let x = 0; x <= canvasWidth; x++) {
    if (distance(x, 0) >= 0) {
      if (top) top.push([edge(x - 1, x), 0]);
      top = null;
      continue;
    }
    if (!top) {
      top = [[edge(x, x - 1), 0]];
      parts.push(top);
    }
    // Skip the long straight run, leaving the droplet and neck fully sampled.
    if (Math.abs(x - body.x) < flat && (!droplet || x < droplet.x - droplet.radius - droplet.softness)) {
      const end = Math.min(body.x + flat, droplet ? droplet.x - droplet.radius - droplet.softness : Infinity);
      top.push([x, body.hy], [end, body.hy]);
      x = Math.floor(end);
      continue;
    }
    let lo = 0;
    let hi = body.hy + (droplet?.softness || 0) / 4;
    for (let i = 0; i < 9; i++) {
      const y = (lo + hi) / 2;
      if (distance(x, y) < 0) lo = y;
      else hi = y;
    }
    const y = (lo + hi) / 2;
    // Drop collinear points from the straight part of the pill.
    if (top.length >= 2 && top[top.length - 2][1] === y && top[top.length - 1][1] === y) {
      top[top.length - 1][0] = x;
    } else top.push([x, y]);
  }
  return parts;
}

function tintClip(parts, center) {
  // The forward and return paths share the centreline in a detached gap.
  const top = parts.flat();
  const format = (x, y) => x.toFixed(2) + 'px ' + y.toFixed(2) + 'px';
  const points = top.map(([x, y]) => format(x, center - y));
  for (let i = top.length - 1; i >= 0; i--) {
    points.push(format(top[i][0], center + top[i][1]));
  }
  return 'polygon(' + points.join(',') + ')';
}

module.exports = { tintClip, traceContour };
