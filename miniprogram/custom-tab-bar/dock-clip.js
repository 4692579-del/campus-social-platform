const { lensOptics } = require('./dock-optics');

function roundedDistance(x, y, halfW, halfH, radius) {
  const qx = Math.abs(x) - halfW + radius, qy = Math.abs(y) - halfH + radius;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - radius;
}

function roundedNormal(x, y, halfW, halfH, radius) {
  const e = .6;
  const qx = Math.abs(x) - halfW + radius, qy = Math.abs(y) - halfH + radius;
  let nx, ny;
  if (qy < -e && qx > qy + 2 * e && Math.abs(x) > e) {
    nx = Math.sign(x); ny = 0;
  } else if (qx < -e && qy > qx + 2 * e && Math.abs(y) > e) {
    nx = 0; ny = Math.sign(y);
  } else if (Math.min(qx, qy) > e && qx * qx + qy * qy > 64 && Math.min(Math.abs(x), Math.abs(y)) > e) {
    const length = Math.hypot(qx, qy);
    nx = qx * Math.sign(x) / length;
    ny = qy * Math.sign(y) / length;
  } else {
    nx = (roundedDistance(x + e, y, halfW, halfH, radius) - roundedDistance(x - e, y, halfW, halfH, radius)) / (2 * e);
    ny = (roundedDistance(x, y + e, halfW, halfH, radius) - roundedDistance(x, y - e, halfW, halfH, radius)) / (2 * e);
  }
  return [nx + 1e-6 / (2 * e), ny + 1e-6 / (2 * e)];
}

// The CPU traces the same center-ray mapping as the fragment shader. It only
// evaluates the dock's geometric coverage, so it never needs backdrop pixels.
function createCutField(width, height, scene) {
  const { sx, sy, shapeX, shapeY, shaderRectPx, power, edge, p } = lensOptics(width, height, scene);
  const [cx, cy, halfW, halfH] = shaderRectPx;
  const baseW = halfW / shapeX, baseH = halfH / shapeY;
  const radius = Math.min(p.radius, Math.min(baseW, baseH) - 1);
  const directionRadius = Math.min(radius + edge.bevel, Math.min(baseW, baseH) - .5);
  const dockW = scene.layoutWidth / 2, dockH = scene.layoutHeight / 2;
  const maxShift = edge.dist * Math.max(1, edge.sideRatio) * power;
  function field(x, y) {
    const px = (x + scene.padX) * sx, py = height - (y + scene.padY) * sy;
    const lx = (px - cx) / shapeX, ly = (py - cy) / shapeY;
    const distance = roundedDistance(lx, ly, baseW, baseH, radius);
    if (distance >= 0) return -distance * Math.min(shapeX, shapeY) / Math.max(sx, sy);
    const original = roundedDistance(x - dockW, y - dockH, dockW, dockH, dockH);
    if (original < -maxShift / Math.min(sx, sy)) return original;

    const [edgeX, edgeY] = roundedNormal(lx, ly, baseW, baseH, radius);
    const depth = -distance * Math.hypot(edgeX, edgeY) / Math.hypot(edgeX / shapeX, edgeY / shapeY);
    const t = Math.min(1, Math.max(0, depth / edge.bevel));
    const w = Math.max(0, 1 - t);
    const softened = w * w / (w + .004);
    const [nx, ny] = roundedNormal(lx, ly, baseW, baseH, directionRadius);
    const norm = Math.hypot(nx / shapeX, ny / shapeY);
    const normalX = nx / shapeX / norm, normalY = ny / shapeY / norm;
    const aniso = 1 + (edge.sideRatio - 1) * normalX * normalX;
    const profile = t > 0 && w > 0 ? (t ** edge.rise) * (softened ** edge.fall) : 0;
    const normalShift = -edge.scale * aniso * profile * power;
    const sourceX = x - normalX * normalShift / sx;
    const sourceY = y + normalY * normalShift / sy;
    const source = roundedDistance(sourceX - dockW, sourceY - dockH, dockW, dockH, dockH);
    // Extend the hole past the original edge. The glass element supplies the
    // original rounded boundary, so the cut can reach it without a white lip.
    return Math.min(depth / Math.max(sx, sy), source);
  }
  return { field, maxShiftCss: maxShift / Math.min(sx, sy) };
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

function backdropClip(width, height, scene) {
  const rect = scene.geometry, step = .8;
  const snap = value => Math.floor(value / step) * step;
  const { field, maxShiftCss } = createCutField(width, height, scene);
  const loops = traceCuts(field, {
    left: snap(rect.x - rect.width / 2) - step, top: snap(rect.y - rect.height / 2) - step,
    right: rect.x + rect.width / 2 + step, bottom: rect.y + rect.height / 2 + step, step,
  }, scene.layoutWidth / 2, scene.layoutHeight / 2, maxShiftCss);
  if (!loops.length) return '';
  const point = ({ x, y }) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  // Leave room for the CSS shadow outside the dock.
  const margin = scene.layoutHeight * 2;
  const outer = `M${-margin} ${-margin}H${scene.layoutWidth + margin}V${scene.layoutHeight + margin}H${-margin}Z`;
  const holes = loops.map(points => {
    const vertices = points.filter((current, i) => {
      const previous = points[(i + points.length - 1) % points.length];
      const next = points[(i + 1) % points.length];
      const area = (current.x - previous.x) * (next.y - current.y) -
        (current.y - previous.y) * (next.x - current.x);
      return Math.abs(area) > 1e-5;
    });
    return `M${(vertices.length > 2 ? vertices : points).map(point).join('L')}Z`;
  }).join('');
  return `path(evenodd, '${outer}${holes}')`;
}

module.exports = { backdropClip };
