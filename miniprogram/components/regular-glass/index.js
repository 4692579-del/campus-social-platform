const { menuMaterial } = require('../../utils/post-menu-motion');
const { observeBlur } = require('../../utils/dock-blur');

// Menus receive their full surface with the opening patch. Other surfaces
// share the same renderer, with no polling or on-screen canvas.
Component({
  properties: {
    alert: Boolean, closing: Boolean, interrupted: Boolean, fixed: Boolean, sheet: Boolean, stretch: Boolean, radiusRpx: Number,
    dark: Boolean, pill: Boolean, diameter: Number, sizeRpx: Number, radius: Number,
    resizeKey: { type: String, observer: 'measure' },
  },
  data: {
    paint: '',
    tiles: ['tl', 'top', 'tr', 'right', 'br', 'bottom', 'bl', 'left'],
  },
  lifetimes: {
    attached() {
      if (!this.data.fixed) return;
      this._live = true;
      this._unsubscribe = observeBlur(() => this.paint(true));
      this.syncSize();
    },
    ready() {
      this._ready = true;
      this.measure();
    },
    detached() {
      this._live = false;
      this._unsubscribe?.();
    },
  },
  pageLifetimes: {
    resize() { if (this._live) this.syncSize(); },
  },
  methods: {
    syncSize() {
      if (!this._live) return;
      const { diameter, sizeRpx, radiusRpx } = this.data;
      let size = diameter;
      if (sizeRpx || radiusRpx) {
        try { size = (sizeRpx || radiusRpx * 2) * (wx.getWindowInfo().windowWidth || 375) / 750; }
        catch (_) { size = sizeRpx / 2 || radiusRpx; }
      }
      if (size) {
        this._box = { width: radiusRpx ? size * 3 : size, height: size };
        this.paint(true);
      } else this.measure();
    },
    measure() {
      const { diameter, sizeRpx, radiusRpx } = this.data;
      if (!this._live || !this._ready || diameter || sizeRpx || radiusRpx) return;
      const epoch = this._epoch = (this._epoch || 0) + 1;
      // WeChat's size fields can include an ancestor's entry scale. A PNG
      // rendered at that smaller size would move its rim inside the card.
      this.createSelectorQuery().select('.glass').fields({ computedStyle: ['width', 'height'] }).exec(([box]) => {
        if (!this._live || epoch !== this._epoch) return;
        let width = parseFloat(box?.width), height = parseFloat(box?.height);
        if (!(width > 0 && height > 0)) {
          if (!this.data.sheet || this._box) return;
          width = height = 160;
        }
        this._box = { width, height };
        this.paint();
      });
    },
    paint(force) {
      if (!this._box) return;
      const { sheet, stretch, radiusRpx, pill, radius } = this.data;
      const { width, height } = this._box;
      if (!force && this._width === width && this._height === height) return;
      this._width = width;
      this._height = height;
      const paint = menuMaterial(wx, { width, height, stretch: sheet || stretch, radius: radius || (pill || radiusRpx ? Infinity : 32) });
      if (paint !== this.data.paint) this.setData({ paint });
    },
  },
});
