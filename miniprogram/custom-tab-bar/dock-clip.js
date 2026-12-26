const { WARP_AMOUNT, WARP_HEIGHT } = require('./dock-optics');

function bevel(d, height) {
  const t = Math.max(0, Math.min(1, d / Math.max(height, .0001)));
  return 1 - Math.sqrt(t * (2 - t));
}

function createCutField(scene) {
  const { x: cx, w, h, scaleX, scaleY, lift, expansion } = scene.frame.lens;
  const halfLine = Math.max(0, (w - h) / 2);
  const mid = scene.layoutWidth / 2, cy = scene.layoutHeight / 2;
  const m = Math.min(w, h);
  const amount = Math.min(.15 * m, 60) * lift, height = Math.min(.1 * m, 20) * lift;
  const reach = WARP_AMOUNT * expansion * lift;

  // Signed distance to the *sampled* track. Inside the lens, positive
  // values punch both the fill and the native blur out of the same view.
  function field(x, y) {
    const qx = (x - cx) / scaleX, qy = (y - cy) / scaleY;
    const nx = Math.sign(qx) * Math.max(0, Math.abs(qx) - halfLine);
    const len = Math.sqrt(nx * nx + qy * qy);
    const depth = h * .5 - len;
    if (depth <= 0) return depth;
    const shift = amount * bevel(depth, height) / Math.max(len, 1e-5);
    const bx = qx - nx * shift, by = qy * (1 - shift);
    const ax = Math.sign(bx) * Math.max(0, Math.abs(bx) - halfLine);
    const alen = Math.sqrt(ax * ax + by * by);
    const ry = by * w / h;
    const radial = 1 / Math.max(Math.sqrt(bx * bx + ry * ry), 1e-5);
    const vx = bx * radial + ax / Math.max(alen, 1e-5);
    const vy = ry * radial + by / Math.max(alen, 1e-5);
    const warp = reach * bevel(h * .5 - alen, WARP_HEIGHT) / Math.max(Math.sqrt(vx * vx + vy * vy), 1e-5);
    const dx = Math.max(0, Math.abs(cx + (bx + warp * vx) * scaleX - mid) - mid + cy);
    const dy = (by + warp * vy) * scaleY;
    return Math.min(depth, Math.sqrt(dx * dx + dy * dy) - cy);
  }
  return { field, maxShiftCss: reach * Math.max(scaleX, scaleY) };
}

// Marching squares traces cut interiors, including disconnected optical images.
// The grid is anchored to the dock so motion doesn't change its sampling phase.
function traceCuts(field, bounds, dockW, dockH, maxShiftCss) {
  const { left, top, right, bottom, step } = bounds;
  const cols = Math.ceil((right - left) / step), rows = Math.ceil((bottom - top) / step);
  const values = new Float32Array((cols + 1) * (rows + 1));
  const stride = cols + 1;
  // Even the longest refracted ray inside this inset stays inside the dock.
  // Keep a full diagonal cell of guard samples for contour interpolation.
  const safeRadius = dockH - maxShiftCss - step * 2;
  for (let y = 0; y <= rows; y++) {
    const py = top + y * step, dy = Math.abs(py - dockH);
    let skipFrom = cols + 1, skipTo = cols;
    if (dy < safeRadius) {
      const extent = dockW - dockH + Math.sqrt(safeRadius * safeRadius - dy * dy);
      skipFrom = Math.max(0, Math.ceil((dockW - extent - left) / step));
      skipTo = Math.min(cols, Math.floor((dockW + extent - left) / step));
    }
    for (let x = 0; x < Math.min(skipFrom, cols + 1); x++) {
      values[y * stride + x] = field(left + x * step, py);
    }
    for (let x = Math.max(0, skipTo + 1); x <= cols; x++) {
      values[y * stride + x] = field(left + x * step, py);
    }
  }

  const edges = new Map();
  const node = (x, y, edge, a, b) => {
    const horizontal = edge % 2 === 0;
    const col = x + Number(edge === 1), row = y + Number(edge === 2);
    const id = 2 * (row * stride + col) + Number(!horizontal);
    if (!edges.has(id)) {
      const t = a / (a - b);
      edges.set(id, { x: left + (col + (horizontal ? t : 0)) * step,
        y: top + (row + (horizontal ? 0 : t)) * step, neighbors: [] });
    }
    return edges.get(id);
  };
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * stride + x;
      const a = values[i], b = values[i + 1], c = values[i + stride + 1], d = values[i + stride];
      const tl = a > 0, tr = b > 0, br = c > 0, bl = d > 0;
      if (tl === tr && tl === br && tl === bl) continue;
      const hits = [];
      if (tl !== tr) hits.push(node(x, y, 0, a, b));
      if (tr !== br) hits.push(node(x, y, 1, b, c));
      if (bl !== br) hits.push(node(x, y, 2, d, c));
      if (tl !== bl) hits.push(node(x, y, 3, a, d));
      const link = (first, second) => {
        hits[first].neighbors.push(hits[second]);
        hits[second].neighbors.push(hits[first]);
      };
      if (hits.length === 2) link(0, 1);
      else if ((field(left + (x + .5) * step, top + (y + .5) * step) > 0) === tl) {
        link(0, 1); link(2, 3);
      } else {
        link(0, 3); link(1, 2);
      }
    }
  }

  const visited = new Set(), loops = [];
  for (const start of edges.values()) {
    if (visited.has(start)) continue;
    const points = [];
    let next = start, previous;
    while (next && !visited.has(next)) {
      visited.add(next);
      points.push(next);
      const following = next.neighbors.find(neighbor => neighbor !== previous);
      previous = next;
      next = following;
    }
    if (next === start && points.length > 2) loops.push(points);
  }
  return loops;
}

// Simplify each closed contour within .09 logical pixels before sending it
// across the view bridge. Splitting a closed loop first preserves both ends.
function simplify(points) {
  const vertices = [];
  const visit = (start, end) => {
    const a = points[start], b = points[end % points.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let pivot = -1, worst = .09 * .09;
    for (let i = start + 1; i < end; i++) {
      const x = points[i].x - a.x, y = points[i].y - a.y;
      const t = len2 ? Math.min(1, Math.max(0, (x * dx + y * dy) / len2)) : 0;
      const distance = (x - dx * t) ** 2 + (y - dy * t) ** 2;
      if (distance > worst) { worst = distance; pivot = i; }
    }
    if (pivot < 0) vertices.push(a);
    else { visit(start, pivot); visit(pivot, end); }
  };
  visit(0, points.length);
  return vertices.length > 2 ? vertices : points;
}

function backdropClip(scene) {
  const { x, w, h, scaleX, scaleY, lift, expansion } = scene.frame.lens;
  if (lift < 1 / 512 || expansion <= 0) return '';
  const mid = scene.layoutHeight / 2, rx = w * scaleX / 2, ry = h * scaleY / 2;
  const { field, maxShiftCss } = createCutField(scene);
  const marginX = Math.min(x, scene.layoutWidth - x) - rx;
  if (Math.min(marginX, mid - ry) > maxShiftCss && marginX > mid) return '';
  const step = .75;
  const snap = value => Math.floor(value / step) * step;
  const loops = traceCuts(field, {
    left: snap(x - rx) - step, top: snap(mid - ry) - step,
    right: x + rx + step, bottom: mid + ry + step, step,
  }, scene.layoutWidth / 2, mid, maxShiftCss);
  if (!loops.length) return '';
  const point = ({ x, y }) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  // Close the even-odd mask outside the view so edge-touching cuts stay open.
  const margin = scene.layoutHeight * 2;
  const outer = `M${-margin} ${-margin}H${scene.layoutWidth + margin}V${scene.layoutHeight + margin}H${-margin}Z`;
  const holes = loops.map(points => 'M' + simplify(points).map(point).join('L') + 'Z').join('');
  return `path(evenodd, '${outer}${holes}')`;
}

module.exports = { backdropClip, createCutField };
