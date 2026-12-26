// IPR SDFElement, SDFEffect and Glass (website WebGL variant, see NOTICE.txt).
const { sat, mix } = require('./material');

// Unsigned local coordinates from the centre. This is the website's quartic,
// not the newer continuous-corner fit from IPR's main branch.
function distance(g, x, y) {
  const dx = x - g.width / 2, dy = y - g.height / 2;
  const e = g.extent, u = Math.max(0, 1 + dx / e), v = Math.max(0, 1 + dy / e);
  if (!u || !v) return Math.max(dx, dy);
  const m = Math.sqrt(u * u + v * v), t = Math.min(u, v) / Math.max(u, v);
  const polynomial = (((3.1560099125 - .926054 * t) * t - 3.6412200928) * t + 1.2680300474) * t + .2685309947;
  const continuous = m - 1 / (1 - t * t * sat(m) * polynomial);
  const cx = Math.max(0, dx + g.r), cy = Math.max(0, dy + g.r);
  const circular = (Math.sqrt(cx * cx + cy * cy) - g.r) / e;
  const blend = mix(g.bx, g.by, sat(.5 + (v > u ? 1 : -1) * (t - 1)));
  return Math.min(0, Math.max(dx, dy) + g.inset) + e * mix(continuous, circular, blend);
}

// Trace the same zero contour for the native backdrop clip. Uniform angle
// around the expanded corner keeps the straight tangents and diagonal smooth.
function contour(g, stretch = false) {
  const w = g.width / 2, h = g.height / 2, points = [];
  const a = Math.min(g.extent, w), b = Math.min(g.extent, h);
  const steps = g.pixel < .5 ? 32 : 16;
  for (let i = 0; i <= steps; i++) {
    const angle = i * Math.PI / (2 * steps);
    const dx = a * Math.sin(angle), dy = b * Math.cos(angle);
    let lo = 0, hi = Math.SQRT2;
    for (let n = 0; n < 13; n++) {
      const t = (lo + hi) / 2;
      if (distance(g, w - a + dx * t, h - b + dy * t) > 0) hi = t;
      else lo = t;
    }
    points.push([w - a + dx * lo, h - b + dy * lo]);
  }
  const path = [];
  for (const [sx, sy] of [[1, -1], [1, 1], [-1, 1], [-1, -1]]) {
    for (const [x, y] of points) {
      if (stretch) {
        const edge = (side, inset) => side < 0 ? inset.toFixed(2) + 'px' : 'calc(100% - ' + inset.toFixed(2) + 'px)';
        path.push(edge(sx, w - x) + ' ' + edge(sy, h - y));
      } else path.push((50 + sx * x * 50 / w).toFixed(3) + '% ' + (50 + sy * y * 50 / h).toFixed(3) + '%');
    }
    points.reverse();
  }
  return 'polygon(' + path.join(',') + ')';
}

function falloff(x) {
  const t = Math.max(-2, Math.min(2, x)), t2 = t * t;
  return sat(.5 + t * (((.002954483 * t2 - .034454346) * t2 + .16821289) * t2 - .560546875));
}

function response(angle, spread, band, bias) {
  const lobe = sat((angle - spread) / (1 - spread)) * band;
  return lobe / (1 + bias * (1 - lobe));
}

// Transparent black and white terms over the live face. Reduce vibrant colour
// transfer to its neutral-axis gain around Y=.9, with the exterior rim at .92.
function optics(g, x, y, pitch, out, i) {
  const ax = Math.abs(x), ay = Math.abs(y);
  // The ring tail ends at two scaled radii, the offset is 8pt and the
  // diffuse lobe reaches 8pt. Skip the transparent interior on CPU.
  if (ax < g.width / 2 - 28 && ay < g.height / 2 - 28) return;
  const d = distance(g, ax, ay);
  const shifted = distance(g, ax, Math.abs(y - 8));
  let alpha = g.opacity * falloff(shifted / g.shadow), light = 0;
  if (d < g.rim + pitch) {
    const aa = Math.max(.0001, Math.abs(distance(g, ax + pitch, ay) - d)
      + Math.abs(distance(g, ax, ay + pitch) - d));
    const cov = sat(.5 - d / aa);
    const ring = .06 * cov * sat(falloff(shifted * .7071 / 5) - falloff((shifted + 4) * .7071 / 5));
    alpha = mix(alpha * (1 - cov), 1, ring);
    if (d > -8 - aa) {
      let nx = Math.max(0, ax - g.width / 2 + g.inset), ny = Math.max(0, ay - g.height / 2 + g.inset);
      const len = Math.sqrt(nx * nx + ny * ny);
      if (len) { nx /= len; ny /= len; }
      else if (ax - g.width / 2 > ay - g.height / 2) nx = 1;
      else ny = 1;
      if (g.oval) {
        const ry = ay * g.width / g.height;
        const length = Math.sqrt(ax * ax + ry * ry) || 1;
        nx += ax / length; ny += ry / length;
        const norm = Math.sqrt(nx * nx + ny * ny);
        nx /= norm; ny /= norm;
      }
      const band = (1 - cov) * sat(.5 + (g.rim - d) / aa);
      const rim = response(nx, g.side, band, .5) + response(-nx, g.side, band, .5);
      alpha = mix(alpha, 1, -g.bias * rim * (3 - 2 * .92));
      const key = cov * (d > -1 ? 1 - .75 * sat(-d) : 0) * sat(.5 + (1 + d) / aa);
      const diffuse = cov * sat(1 + d / 8) * sat(.5 + (8 + d) / aa);
      const lobe = response(ny, g.key, key, 0) + response(ny, g.diffuse, diffuse, 1 / .075 - 2);
      light = sat(lobe) * Math.min(1, (.147 - .088 * .9) / .1);
      alpha = mix(alpha, 1, light);
    }
  }
  out[i] = out[i + 1] = out[i + 2] = Math.round(255 * light);
  out[i + 3] = Math.round(255 * alpha);
}

function raster(g, width, height) {
  const w = g.atlas || g.width, h = g.atlas || g.height;
  const dx = (w + 2 * g.pad) / width, dy = (h + 2 * (g.padY ?? g.pad)) / height;
  // Inverse of the nine-slice mapping, matching uExpand in the WebGL pass.
  const expand = (p, delta) => p + Math.min(1, Math.max(-1, p / g.span)) * delta / 2;
  const bytes = new Uint8Array(width * height * 4);
  const pixels = new Uint32Array(bytes.buffer);
  for (let row = 0; row < height; row++) {
    const py = (row + .5 - height / 2) * dy;
    const y = g.atlas ? expand(py, g.height - h) : py;
    for (let col = 0; col < width / 2; col++) {
      const px = (col + .5 - width / 2) * dx;
      const x = g.atlas ? expand(px, g.width - w) : px;
      const i = row * width + col;
      optics(g, x, y, Math.max(dx, dy), bytes, i * 4);
      pixels[row * width + width - 1 - col] = pixels[i];
    }
  }
  return bytes;
}

module.exports = { contour, distance, falloff, raster };
