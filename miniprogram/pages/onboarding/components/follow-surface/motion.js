const { PopupMotion } = require('../liquid-glass-select/popup-motion');
const { CARD_RADIUS } = require('../profile-card');

// The select normally collapses its panel to zero. Here the label and its
// tap target remain, so only the seam closes. Keep the select's snap timing.
class FollowMotion {
  constructor(width, height, rail, gap, split) {
    this.width = width;
    this.height = height;
    this.rail = rail;
    this.gap = gap;
    this.menu = new PopupMotion(4);
    const triggerHeight = rail * 98 / 128; // 98rpx select, 128rpx rail
    this.reference = { width, pad: 0, triggerY: 0, triggerHeight, panelY: triggerHeight + 12,
      panelHeight: 144, panelRadius: CARD_RADIUS, direction: 1 };
    // Initial recommendations have no opening history for playBackward.
    if (split) {
      for (let i = 0; i < 120; i++) this.step(1 / 120, true);
      this.menu.recoil.x = this.menu.recoil.v = 0;
    }
  }

  step(dt, split) {
    const m = this.menu;
    const ref = this.reference;
    const moving = m.step(dt, split, false, 3, this.width, split || m.open.x >= .004);
    const { body, blob } = m.shape(ref, split || m.open.x >= .004);
    const t = Math.min(1, Math.max(0, m.open.x));
    const half = this.height / 2;
    const seam = this.width - this.rail - this.gap;
    // Rotate the trigger's displacement and both half-extent changes.
    // Keep them independent of the neck even after it has disappeared.
    const dh = body.hx - this.width / 2;
    const dw = body.hy - ref.triggerHeight / 2;
    const shift = body.y - ref.triggerHeight / 2;
    const leftHalf = (seam + this.gap * (1 - t)) / 2;
    // Map the select's 12px separation to the actual gap. Scale the
    // melt field by the same factor so it breaks on the original frame.
    const ratio = this.gap / (ref.panelY - ref.triggerHeight);
    const near = blob ? blob.y - blob.hy - ref.triggerHeight : 0;
    const rightStart = seam + near * ratio + (shift + dw) * (1 - ratio);
    const rightEnd = this.width - (1 - t) * this.gap - 3 * m.bridge.x;
    const progress = Math.min(1, t / .48);
    const fusion = progress * progress * (3 - 2 * progress);
    const shape = {
      fusion,
      dw,
      body: { x: half, y: leftHalf + shift, hx: half + dh, hy: leftHalf + dw },
      blob: blob && {
        x: half, y: (rightStart + rightEnd) / 2,
        hx: half * blob.hx / (this.width / 2), hy: (rightEnd - rightStart) / 2,
        radius: CARD_RADIUS, softness: blob.softness * ratio,
        neck: blob.neck * this.height / this.width, fade: 0, reach: 1,
      },
    };
    return { shape, moving };
  }
}

module.exports = { FollowMotion };
