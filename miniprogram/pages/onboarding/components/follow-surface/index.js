const { createPopupRenderer } = require('../liquid-glass-select/popup-renderer');
const { FollowMotion } = require('./motion');

Component({
  properties: { followed: Boolean, active: Boolean, motionToken: Number },
  data: { mounted: false, drawing: false, settled: false, joined: false },
  observers: {
    'active, followed, motionToken'(active, followed, token) {
      if (!this._ready) return;
      const changed = this._token !== token;
      this._token = token;
      if (!active || this._hidden || !token || followed !== (token > 0)) return this.stop();
      if (!changed) {
        if (!this._session) this.stop();
        return;
      }
      if (this._session) this.watch(this._session);
      else this.begin(this.data.joined === false);
    },
  },
  lifetimes: {
    ready() {
      this._ready = true;
      this.stop();
      this._token = this.data.motionToken;
    },
    detached() {
      this._ready = false;
      this.stop();
    },
  },
  pageLifetimes: {
    hide() { this._hidden = true; this.stop(); },
    show() { this._hidden = false; },
    resize() { this.stop(); },
  },
  methods: {
    watch(session) {
      clearTimeout(session.timeout);
      session.timeout = setTimeout(() => {
        if (this._session !== session) return;
        if (!session.advanced) return this.stop();
        session.advanced = false;
        this.watch(session);
      }, 1800);
    },
    begin(wasSplit) {
      const session = this._session = {};
      this.watch(session);
      this.setData({ mounted: true }, () => {
        if (this._session !== session) return;
        const query = this.createSelectorQuery();
        query.select('#fusion').fields({ node: true, size: true });
        query.select('.rail').fields({ computedStyle: ['width'] });
        query.select('.gap').fields({ computedStyle: ['width', 'height', 'display'] });
        query.exec(([canvas, button, spacer] = []) => {
          if (this._session !== session) return;
          const { width, height, node } = canvas || {};
          const pad = parseFloat(spacer?.height);
          const rail = parseFloat(button?.width);
          const gap = parseFloat(spacer?.width) || rail * 20 / 128;
          if (spacer?.display === 'none' || !node || !(height > 2 * pad && rail > 0 && width > 2 * pad + rail + gap)) return this.stop();
          if (wasSplit === !this.data.followed) return this.stop();
          const renderer = session.renderer = createPopupRenderer(node);
          if (!renderer.isReady || !renderer.canAnimate) return this.stop();
          const motion = new FollowMotion(width - 2 * pad, height - 2 * pad, rail, gap, wasSplit);
          const ratio = Math.min(3, wx.getWindowInfo().pixelRatio || 1);
          const layout = { pad, canvasWidth: width, canvasHeight: height };
          const material = { whiteCard: true };
          const tick = time => {
            if (this._session !== session) return;
            session.frame = null;
            time = Number.isFinite(time) ? time : Date.now();
            const dt = session.last == null ? 1 / 60 : Math.max(.001, Math.min(1 / 30, (time - session.last) / 1000));
            session.last = time;
            session.advanced = true;
            const { moving, shape } = motion.step(dt, !this.data.followed);
            if (!renderer.draw(Math.round(width * ratio), Math.round(height * ratio),
              { layout, shape, material }).ok) return this.stop();
            if (!moving) {
              // Keep the exact resting contour on screen until the native
              // cards have painted. A reversal can reuse this same renderer.
              this.setData({ joined: this.data.followed, settled: true }, () => {
                if (this._session !== session) return;
                session.frame = renderer.requestFrame(now => {
                  if (this._session !== session) return;
                  session.frame = null;
                  if (this.data.joined === this.data.followed) return this.stop();
                  session.last = null;
                  tick(now);
                });
              });
              return;
            }
            if (!this.data.drawing || this.data.settled) this.setData({ drawing: true, settled: false });
            session.frame = renderer.requestFrame(tick);
          };
          session.frame = renderer.requestFrame(tick);
        });
      });
    },
    stop() {
      const session = this._session;
      if (!session) {
        if (this._ready && this.data.joined !== this.data.followed) this.setData({ joined: this.data.followed });
        return;
      }
      this._session = null;
      clearTimeout(session.timeout);
      if (session.frame != null) session.renderer.cancelFrame(session.frame);
      session.renderer?.dispose();
      if (this._ready) this.setData({ joined: this.data.followed, drawing: false, settled: false, mounted: false });
    },
  },
});
