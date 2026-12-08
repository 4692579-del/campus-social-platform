const { BLUE } = require('./complete-sweep-motion');

const TAU = 2 * Math.PI;
const clamp = x => Math.min(1, Math.max(0, x));
const gaussian = x => Math.exp(-x * x);
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function createSweep2D(api, node, scene, motion) {
  const ctx = node.getContext('2d');
  if (!ctx) throw new Error('Sweep 2D context unavailable');
  node.width = scene.canvas.width;
  node.height = scene.canvas.height;
  const { w, h, x, y, span, startRadius } = motion;
  ctx.scale(node.width / w, node.height / h);
  const tintScale = Math.min(0.27, 108 / w);
  const width = Math.ceil(w * tintScale);
  const height = Math.ceil(h * tintScale);
  const tint = api.createOffscreenCanvas({ type: '2d', width, height });
  const tintCtx = tint.getContext('2d');
  const light = tintCtx.createImageData(width, height);
  const pixels = light.data;
  const [deep, vivid, blue, pale] = BLUE;
  const palette = [vivid, blue, deep, pale, vivid, [152, 201, 255], [11, 86, 220]];
  const lookup = Array.from({ length: 224 }, (_, i) => {
    const a = Math.floor(i / 32);
    const k = smooth(0, 32, i % 32);
    return palette[a].map((c, j) => c + (palette[(a + 1) % 7][j] - c) * k);
  });
  const grid = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const px = (i % width + 0.5) * w / width;
    const py = (Math.floor(i / width) + 0.5) * h / height;
    grid[i * 3] = Math.hypot(px - x, py - y);
    grid[i * 3 + 1] = Math.atan2(py - y, px - x);
    grid[i * 3 + 2] = Math.min(px, py, w - px, h - py);
  }
  const ratioX = scene.canvas.width / w;
  const ratioY = scene.canvas.height / h;
  const stepX = Math.max(1, Math.round(12 * ratioX));
  const stepY = Math.max(1, Math.round(12 * ratioY));

  function drawScene(f) {
    const field = span * 1.15;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(scene.canvas, 0, 0);
    for (let row = 0; row < node.height; row += stepY) {
      const top = row / ratioY;
      const tileHeight = Math.min(stepY, node.height - row);
      const ch = tileHeight / ratioY;
      const dy = top + ch / 2 - y;
      for (let col = 0; col < node.width; col += stepX) {
        const left = col / ratioX;
        const tileWidth = Math.min(stepX, node.width - col);
        const cw = tileWidth / ratioX;
        const dx = left + cw / 2 - x;
        const r = Math.max(0.001, Math.hypot(dx, dy));
        const angle = Math.atan2(dy, dx);
        const d = r - f.radius + f.swell * (0.62 * Math.sin(2 * angle + f.time * 1.1) + 0.38 * Math.sin(3 * angle - f.time * 1.5 + 1.7));
        const near = Math.exp(-r / (0.45 * span));
        const lead = r * f.gather * 0.16 * near * (1 - smooth(field * 0.6, field, r));
        const lens = f.energy * 20.4 * gaussian(d / (90 * (d > 0 ? 0.85 : 1.5))) * smooth(0, 24, r);
        if (Math.abs(lead - lens) < 0.2) continue;
        const shift = (lead - lens) / r;
        const sx = Math.min(w - cw, Math.max(0, left + dx * shift));
        const sy = Math.min(h - ch, Math.max(0, top + dy * shift));
        ctx.drawImage(scene.canvas, sx * ratioX, sy * ratioY, tileWidth, tileHeight, col, row, tileWidth, tileHeight);
      }
    }
    ctx.restore();
  }

  function drawLight(f) {
    const time = f.time;
    for (let i = 0; i < width * height; i++) {
      const r = grid[i * 3];
      const angle = grid[i * 3 + 1];
      const inset = grid[i * 3 + 2];
      const d = r - f.radius + f.swell * (0.62 * Math.sin(2 * angle + time * 1.1) + 0.38 * Math.sin(3 * angle - time * 1.5 + 1.7));
      const lobe = 0.5 + 0.5 * Math.sin(2 * angle + time * 1.4) * Math.cos(angle - time * 0.7 + 1.2);
      const k = clamp(1 - d / 78);
      const band = (d >= 0 ? k ** 3 * (k * (6 * k - 15) + 10) : (1 - clamp(-d / (180 * (0.6 + 0.7 * lobe)))) ** 2.3)
        * f.glow * 0.6 * (0.6 + 0.4 * Math.exp(-inset / 140)) * smooth(startRadius * 0.9, startRadius * 1.8, r);
      const edge = f.rim * (1 - smooth(-54.6, 39, d));
      const rim = edge * gaussian(inset / (14 * (0.85 + lobe))) * smooth(-205.8, 205.8, d + f.radius - f.clearRadius);
      const alpha = 1 - (1 - band) * (1 - rim);
      const at = i * 4;
      pixels[at + 3] = alpha * 255;
      if (alpha < 0.002) continue;
      const phase = 0.62 + angle / TAU + time * 0.13 + d * 0.0015;
      const rgb = lookup[Math.floor((phase - Math.floor(phase)) * lookup.length)];
      const front = 0.5 * gaussian((d - 30) / 50);
      const behind = 0.5 * gaussian((d + 84) / 72);
      const white = 0.7 * gaussian((d + 8) / 26);
      for (let channel = 0; channel < 3; channel++) {
        let value = rgb[channel] + (pale[channel] - rgb[channel]) * front;
        value += (deep[channel] - value) * behind;
        pixels[at + channel] = value + (252 - value) * white;
      }
    }
    tintCtx.putImageData(light, 0, 0);
    ctx.drawImage(tint, 0, 0, w, h);
  }

  return {
    draw(frame) {
      ctx.clearRect(0, 0, w, h);
      if (frame.gather > 0.02 || frame.energy > 0.005) drawScene(frame);
      if (frame.rim > 0 || frame.glow > 0) drawLight(frame);
      ctx.fillStyle = '#fff';
      for (let i = 0; i < frame.count * 3; i += 3) {
        const packed = motion.dots[i + 2];
        ctx.globalAlpha = packed % 1;
        ctx.beginPath();
        ctx.arc(motion.dots[i], motion.dots[i + 1], Math.floor(packed) / 20, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      return true;
    },
    dispose() { ctx.clearRect(0, 0, w, h); },
  };
}

module.exports = { createSweep2D };
