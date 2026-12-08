// Trace the same signed distance field as the WebGL shader. The outline is
// symmetric about its horizontal axis, so trace one half and reflect it.
function traceContour({ body, droplet }, canvasWidth) {
  const distance = (x, y) => {
    const qx = Math.abs(x - body.x) - body.hx + body.radius;
    const qy = y - body.hy + body.radius;
    const capsule = Math.hypot(Math.max(0, qx), Math.max(0, qy)) +
      Math.min(Math.max(qx, qy), 0) - body.radius;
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

function drawRim(ctx, { canvasWidth, canvasHeight }, body, parts, material) {
  ctx.clearRect(0, 0, canvasWidth, canvasHeight);
  ctx.beginPath();
  for (const top of parts) {
    ctx.moveTo(top[0][0], body.y - top[0][1]);
    for (const [x, y] of top) ctx.lineTo(x, body.y - y);
    for (let i = top.length - 1; i >= 0; i--) ctx.lineTo(top[i][0], body.y + top[i][1]);
    ctx.closePath();
  }
  ctx.save();
  ctx.clip();
  const rim = ctx.createLinearGradient(0, body.y - body.hy, 0, body.y + body.hy);
  rim.addColorStop(0, 'rgba(255,255,255,' + material.topHighlight / 120 + ')');
  rim.addColorStop(0.5, 'rgba(255,255,255,0)');
  rim.addColorStop(1, 'rgba(255,255,255,' + material.bottomHighlight / 125 + ')');
  ctx.strokeStyle = rim;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(0,0,0,.085)';
  ctx.lineWidth = material.edgeWidth * 2;
  ctx.stroke();
  ctx.restore();
}

module.exports = { drawRim, tintClip, traceContour };
