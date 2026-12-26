const { defaultClock } = require('../../../../utils/liquid-glass-lens');
const { ActionMotion } = require('./action-motion');
const { tintClip, traceContour } = require('./draw-contour');

const PAD = 38;

Component({
  properties: {
    active: Boolean,
    leaving: Boolean,
    hasText: Boolean,
  },

  data: {
    canvasStyle: '',
    editorStyle: '',
    tintStyle: '',
    clearStyle: '',
    clearVisible: false,
    clearEnabled: false,
  },

  observers: {
    'active, leaving, hasText'(active, leaving, hasText) {
      if (!this._visible) return;
      if (!active) {
        if (leaving) this.freeze();
        else this.suspend();
        return;
      }
      if (!this._motion) {
        this.open();
        return;
      }
      if (!this._layout) {
        this._motion.aim(hasText);
        this.prepare();
        return;
      }
      if (this._motion.apart !== hasText) {
        this._motion.aim(hasText);
        this.draw();
        this.schedule();
      }
    },
  },

  lifetimes: {
    ready() {
      this._visible = true;
      this.open();
    },
    detached() {
      this._visible = false;
      this.dispose();
    },
  },

  pageLifetimes: {
    show() {
      this._visible = true;
      this.open();
    },
    hide() {
      this._visible = false;
      this.suspend();
    },
    resize() {
      if (this._motion) this.prepare();
    },
  },

  methods: {
    open() {
      if (!this.data.active || this._motion) return;
      this._motion = new ActionMotion(this.data.hasText);
      this.prepare();
    },

    prepare() {
      const request = this._request = {};
      wx.nextTick(() => {
        if (this._request !== request || !this._motion) return;
        const query = this.createSelectorQuery();
        query.select('.nickname-glass').fields({ size: true });
        query.select('#nickname-clock').fields({ node: true });
        query.exec(([size, canvas] = []) => {
          if (this._request !== request || !this._motion || !size?.width || !size?.height) return;
          const { width, height } = size;
          const pad = Math.max(PAD, Math.ceil(height * 0.5));
          const canvasWidth = width + 2 * pad;
          const canvasHeight = height + 2 * pad;
          const { windowWidth } = wx.getWindowInfo();
          const sideRoom = (windowWidth - width) / 2;
          // Leave room for the nod and the curved bridge on narrow screens.
          const spacerTravel = Math.min(height * 0.75, Math.max(0, 2 * (sideRoom - height * 0.2)));
          this._layout = { width, height, pad, canvasWidth, canvasHeight, spacerTravel };
          this.setData({ canvasStyle: 'left:-' + pad + 'px;top:-' + pad + 'px;width:' +
            canvasWidth + 'px;height:' + canvasHeight + 'px;' });
          if (this._node !== canvas?.node) {
            this.releaseCanvas();
            this._node = canvas?.node;
          }
          this.draw();
          this.schedule();
        });
      });
    },

    draw() {
      const layout = this._layout;
      if (!layout || !this._motion) return;
      const { width, height, pad, canvasWidth, spacerTravel } = layout;
      const shape = this._motion.shape(width, height, pad, spacerTravel);
      const { body, droplet, iconAlpha, canClear } = shape;
      const contour = traceContour(shape, canvasWidth);
      const bodyRight = Math.max(0, width - (body.x + body.hx - pad));
      const diameter = (droplet?.radius || height / 2) * 2;
      const clearCenter = width - height / 2 + pad;
      const offset = (droplet?.x ?? clearCenter) - clearCenter;
      const patch = {
        editorStyle: 'right:calc(28rpx + ' + bodyRight.toFixed(2) + 'px);',
        // Keep the moving white fill behind the native input.
        tintStyle: 'clip-path:' + tintClip(contour, body.y) + ';',
        clearVisible: iconAlpha > 0,
        clearEnabled: canClear,
        clearStyle: 'width:' + height + 'px;height:' + height + 'px;opacity:' + iconAlpha.toFixed(3) +
          ';transform:translateX(' + offset.toFixed(2) + 'px) scale(' + (diameter / height).toFixed(4) + ');',
      };
      const changes = {};
      for (const key of Object.keys(patch)) {
        if (patch[key] !== this.data[key]) changes[key] = patch[key];
      }
      if (Object.keys(changes).length) this.setData(changes);
    },

    schedule() {
      if (this._cancelFrame || !this._layout || !this._motion) return;
      const motion = this._motion;
      const tick = () => {
        if (this._motion !== motion || !this._visible || !this.data.active) return;
        this._cancelFrame = null;
        const now = defaultClock();
        const dt = this._last == null ? 1 / 60 : Math.min(1 / 30, Math.max(0, (now - this._last) / 1000));
        this._last = now;
        const moving = motion.step(dt, this._layout.width, this._layout.spacerTravel);
        this.draw();
        if (moving) this.schedule();
        else this._last = null;
      };
      const node = this._node;
      if (node?.requestAnimationFrame && node?.cancelAnimationFrame) {
        const handle = node.requestAnimationFrame(tick);
        this._cancelFrame = () => node.cancelAnimationFrame(handle);
      } else {
        const handle = setTimeout(tick, 1000 / 60);
        this._cancelFrame = () => clearTimeout(handle);
      }
    },

    clear() {
      if (this._visible && this.data.active && this.data.hasText && this.data.clearEnabled) {
        this.triggerEvent('clear');
      }
    },

    releaseCanvas() {
      this._cancelFrame?.();
      this._cancelFrame = null;
      this._node = null;
    },

    dispose() {
      this.releaseCanvas();
      this._request = this._motion = this._layout = this._last = null;
    },

    freeze() {
      this._request = null;
      this._cancelFrame?.();
      this._cancelFrame = null;
      this._last = null;
    },

    suspend() {
      this.dispose();
      this.setData({
        clearVisible: false, clearEnabled: false,
        editorStyle: '', tintStyle: '', clearStyle: '',
      });
    },
  },
});
