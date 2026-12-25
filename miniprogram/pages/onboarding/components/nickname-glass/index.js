const { defaultClock } = require('../../../../utils/liquid-glass-lens');
const { readBlur } = require('../../../../utils/dock-blur');
const { glassMaterialStyle } = require('../../../../utils/dock-transparency');
const { settingsForBlur } = require('../../../../custom-tab-bar/glass-settings');
const { createPopupRenderer } = require('../liquid-glass-select/popup-renderer');
const { regularGlass, backdrop } = require('../../../../utils/regular-glass/material');
const { ActionMotion } = require('./action-motion');
const { drawRim, tintClip, traceContour } = require('./draw-contour');

const PAD = 38;

Component({
  properties: {
    active: Boolean,
    leaving: Boolean,
    hasText: Boolean,
  },

  data: {
    mode: '',
    painted: false,
    canvasStyle: '',
    glassStyle: '',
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
        this.prepare(this.data.mode);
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
      if (this._motion) this.prepare(this.data.mode);
    },
  },

  methods: {
    open() {
      if (!this.data.active || this._motion) return;
      const blur = readBlur(wx);
      this._material = settingsForBlur(blur);
      this._motion = new ActionMotion(this.data.hasText);
      this.setData({ glassStyle: glassMaterialStyle(blur) });
      this.useCanvas('webgl');
    },

    useCanvas(mode) {
      this.releaseCanvas();
      this.setData({ mode, painted: false });
      this.prepare(mode);
    },

    prepare(mode) {
      const request = this._request = {};
      wx.nextTick(() => {
        if (this._request !== request || !this._motion) return;
        const query = this.createSelectorQuery();
        query.select('.nickname-glass').fields({ size: true });
        if (mode) query.select('#nickname-' + mode).fields({ node: true });
        query.exec(([size, canvas] = []) => {
          if (this._request !== request || !this._motion || !size?.width || !size?.height) return;
          const { width, height } = size;
          const pad = Math.max(PAD, Math.ceil(height * 0.5));
          const canvasWidth = width + 2 * pad;
          const canvasHeight = height + 2 * pad;
          const { windowWidth, pixelRatio } = wx.getWindowInfo();
          const sideRoom = (windowWidth - width) / 2;
          // Leave room for the nod and the curved bridge on narrow screens.
          const spacerTravel = Math.min(height * 0.75, Math.max(0, 2 * (sideRoom - height * 0.2)));
          this._layout = { width, height, pad, canvasWidth, canvasHeight, spacerTravel, dpr: pixelRatio || 1 };
          this._filter = backdrop(regularGlass(width, height, pixelRatio, this._material.backdropBlur, Infinity)).filter;
          this.setData({ canvasStyle: 'left:-' + pad + 'px;top:-' + pad + 'px;width:' +
            canvasWidth + 'px;height:' + canvasHeight + 'px;' });
          if (canvas?.node !== this._node && mode) this.attachCanvas(canvas?.node, mode);
          if (mode === 'webgl' && !this._renderer?.isReady) return this.useCanvas('2d');
          if (mode === '2d' && !this._context) return this.useCanvas('');
          if (this._context) {
            const { dpr } = this._layout;
            this._node.width = Math.round(canvasWidth * dpr);
            this._node.height = Math.round(canvasHeight * dpr);
            this._context.setTransform(this._node.width / canvasWidth, 0, 0, this._node.height / canvasHeight, 0, 0);
          }
          this.draw();
          this.schedule();
        });
      });
    },

    attachCanvas(node, mode) {
      this.releaseCanvas();
      if (!node) return;
      this._node = node;
      if (mode === '2d') {
        try { this._context = node.getContext('2d'); } catch (_) { /* Keep the controls usable. */ }
        return;
      }
      this._renderer = createPopupRenderer(node);
      this._lost = () => {
        if (this._node === node && this._motion) this.useCanvas('2d');
      };
      node.addEventListener?.('webglcontextlost', this._lost);
    },

    draw() {
      const layout = this._layout;
      if (!layout || !this._motion) return;
      const { width, height, pad, canvasWidth, canvasHeight, spacerTravel, dpr } = layout;
      const shape = this._motion.shape(width, height, pad, spacerTravel);
      const { body, droplet, iconAlpha, canClear } = shape;
      const contour = traceContour(shape, canvasWidth);
      let painted = false;
      if (this._renderer?.isReady) {
        painted = this._renderer.draw(Math.round(canvasWidth * dpr), Math.round(canvasHeight * dpr), {
          layout, shape, material: this._material,
        }).ok;
        if (!painted) this.useCanvas('2d');
      } else if (this._context) {
        try {
          drawRim(this._context, layout, body, contour, this._material);
          painted = true;
        } catch (_) {
          this.useCanvas('');
        }
      }

      const bodyRight = Math.max(0, width - (body.x + body.hx - pad));
      const diameter = (droplet?.radius || height / 2) * 2;
      const clearCenter = width - height / 2 + pad;
      const offset = (droplet?.x ?? clearCenter) - clearCenter;
      const patch = {
        painted,
        editorStyle: 'right:calc(28rpx + ' + bodyRight.toFixed(2) + 'px);',
        // Native canvas layers cannot consistently sit behind the native
        // input. Paint only the rim on them and put the glass tint underneath.
        tintStyle: '--nickname-filter:' + this._filter + ';clip-path:' + tintClip(contour, body.y) + ';',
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
        // Keep the last contour and premultiplied rim on screen after the
        // spring settles. Replacing them with measured views flashes a square.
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
      if (this._lost) this._node?.removeEventListener?.('webglcontextlost', this._lost);
      this._renderer?.dispose();
      this._node = this._renderer = this._context = this._lost = null;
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
        mode: '', painted: false, clearVisible: false, clearEnabled: false,
        editorStyle: '', tintStyle: '', clearStyle: '',
      });
    },
  },
});
