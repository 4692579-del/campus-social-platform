const iconPaths = require('./medal-icon-paths');

const ARTWORK_SIZE = 256;
const ICON_FIELD_RADIUS = 9;
const ENAMEL_Z = 0.046;
const ICON_Z = 0.102;
const ICON_HEIGHT = ICON_Z - ENAMEL_Z;

function readContour(path) {
  const tokens = path.match(/[MLQCZ]|-?\d+(?:\.\d+)?/g);
  let offset = 0, command;
  const points = [];
  const readPoint = () => [Number(tokens[offset++]), Number(tokens[offset++])];
  while (offset < tokens.length) {
    if (/^[A-Z]$/.test(tokens[offset])) command = tokens[offset++];
    if (command === 'Z') break;
    if (command === 'M' || command === 'L') {
      points.push(readPoint());
      command = 'L';
      continue;
    }
    const start = points[points.length - 1], first = readPoint();
    const second = command === 'C' ? readPoint() : first;
    const end = readPoint();
    const length = Math.hypot(first[0] - start[0], first[1] - start[1]) +
      Math.hypot(second[0] - first[0], second[1] - first[1]) + Math.hypot(end[0] - second[0], end[1] - second[1]);
    const segments = Math.max(3, Math.ceil(length / 1.5));
    for (let i = 1; i < segments; i++) {
      const t = i / segments, u = 1 - t;
      points.push(start.map((value, axis) => command === 'C'
        ? u ** 3 * value + 3 * u * u * t * first[axis] + 3 * u * t * t * second[axis] + t ** 3 * end[axis]
        : u * u * value + 2 * u * t * first[axis] + t * t * end[axis]));
    }
    points.push(end);
  }
  return points.filter((point, index) => {
    const previous = points[(index + points.length - 1) % points.length];
    return Math.hypot(point[0] - previous[0], point[1] - previous[1]) > 0.0001;
  });
}

function containsPoint(contour, [x, y]) {
  let inside = false;
  for (let i = 0; i < contour.length; i++) {
    const [ax, ay] = contour[i];
    const [bx, by] = contour[(i + 1) % contour.length];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
  }
  return inside;
}

function buildContourField(contours, scanEdges, xAt) {
  const size = ARTWORK_SIZE;
  const radius = ICON_FIELD_RADIUS;
  const squaredDistances = new Float32Array(size * size);
  squaredDistances.fill(radius * radius);
  for (const contour of contours) {
    for (let i = 0; i < contour.length; i++) {
      const [ax, ay] = contour[i];
      const [bx, by] = contour[(i + 1) % contour.length];
      const dx = bx - ax, dy = by - ay;
      const lengthSquared = dx * dx + dy * dy;
      const left = Math.max(0, Math.floor(Math.min(ax, bx) - radius));
      const right = Math.min(size - 1, Math.floor(Math.max(ax, bx) + radius));
      const top = Math.max(0, Math.floor(Math.min(ay, by) - radius));
      const bottom = Math.min(size - 1, Math.floor(Math.max(ay, by) + radius));
      for (let y = top; y <= bottom; y++) {
        const py = y + 0.5 - ay, row = y * size;
        for (let x = left; x <= right; x++) {
          const px = x + 0.5 - ax;
          const t = Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared));
          const ex = px - dx * t, ey = py - dy * t;
          squaredDistances[row + x] = Math.min(squaredDistances[row + x], ex * ex + ey * ey);
        }
      }
    }
  }

  // Encode signed distance for lighting only. The outline mesh defines visibility.
  const field = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    const sampleY = y + 0.5, row = y * size;
    const crossings = scanEdges.filter(edge => edge.minY <= sampleY && sampleY < edge.maxY)
      .map(edge => xAt(edge, sampleY)).sort((a, b) => a - b);
    let crossing = 0;
    for (let x = 0; x < size; x++) {
      while (crossing < crossings.length && crossings[crossing] <= x + 0.5) crossing++;
      const distance = Math.sqrt(squaredDistances[row + x]);
      const signedDistance = crossing % 2 ? distance : -distance;
      field[row + x] = Math.round((0.5 + signedDistance / (2 * radius)) * 255);
    }
  }
  return field;
}

function buildMedalIconMesh(medalId) {
  const paths = iconPaths[medalId];
  if (!paths) throw new Error('No icon outline for medal ' + medalId);
  const contours = paths.map(readContour);
  const vertices = [], edges = [];
  const push = ([x, y], z, nx, ny, nz, material) => {
    const u = x / ARTWORK_SIZE, v = y / ARTWORK_SIZE;
    vertices.push(u * 2 - 1, 1 - v * 2, z, nx, ny, nz, u, v, material);
  };
  const top = point => push(point, ICON_Z, 0, 0, 1, 5);
  const smoothNormal = (normal, adjacent) => {
    if (normal[0] * adjacent[0] + normal[1] * adjacent[1] < 0.72) return normal;
    const x = normal[0] + adjacent[0], y = normal[1] + adjacent[1];
    const length = Math.hypot(x, y);
    return [x / length, y / length];
  };

  for (const contour of contours) {
    const isHole = contours.filter(other => other !== contour && containsPoint(other, contour[0])).length % 2 === 1;
    const area = contour.reduce((sum, [x, y], i) => {
      const b = contour[(i + 1) % contour.length];
      return sum + x * b[1] - b[0] * y;
    }, 0);
    // Outer walls and hole walls face opposite ways in artwork coordinates.
    if ((area > 0) === isHole) contour.reverse();
    const normals = contour.map(([x, y], i) => {
      const [bx, by] = contour[(i + 1) % contour.length];
      const length = Math.hypot(bx - x, by - y);
      return [(y - by) / length, (x - bx) / length];
    });
    for (let i = 0; i < contour.length; i++) {
      const j = (i + 1) % contour.length;
      const a = contour[i], b = contour[j];
      if (a[1] !== b[1]) edges.push({ a, b, minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]) });
      const normal = normals[i];
      const normalA = smoothNormal(normal, normals[(i + contour.length - 1) % contour.length]);
      const normalB = smoothNormal(normal, normals[j]);
      push(a, ENAMEL_Z, ...normalA, 0, 4);
      push(b, ENAMEL_Z, ...normalB, 0, 4);
      push(a, ICON_Z, ...normalA, 0, 4);
      push(b, ENAMEL_Z, ...normalB, 0, 4);
      push(b, ICON_Z, ...normalB, 0, 4);
      push(a, ICON_Z, ...normalA, 0, 4);
    }
  }

  // Between two vertex heights, the even-odd fill is a set of trapezoids.
  // The face and the extruded walls share the exact same contour edges.
  const heights = [...new Set(contours.flat().map(point => point[1]))].sort((a, b) => a - b);
  const xAt = ({ a, b }, y) => a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]);
  for (let i = 0; i < heights.length - 1; i++) {
    const y0 = heights[i], y1 = heights[i + 1], midY = (y0 + y1) * 0.5;
    const crossings = edges.filter(edge => edge.minY < midY && midY < edge.maxY)
      .map(edge => ({ edge, x: xAt(edge, midY) })).sort((a, b) => a.x - b.x);
    for (let j = 0; j + 1 < crossings.length; j += 2) {
      const left = crossings[j].edge, right = crossings[j + 1].edge;
      const a = [xAt(left, y0), y0], b = [xAt(left, y1), y1];
      const c = [xAt(right, y0), y0], d = [xAt(right, y1), y1];
      if (c[0] - a[0] > 0.0001) { top(a); top(b); top(c); }
      if (d[0] - b[0] > 0.0001) { top(c); top(b); top(d); }
    }
  }
  return { vertices: new Float32Array(vertices), contourField: buildContourField(contours, edges, xAt) };
}

module.exports = { buildMedalIconMesh, ARTWORK_SIZE, ICON_FIELD_RADIUS, ENAMEL_Z, ICON_HEIGHT };
