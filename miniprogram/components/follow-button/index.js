const { DURATION, prepareSand, paintSand } = require('./sand');

const CHECK_HOLD_MS = 220;
const SLIDE_MS = 320;

Component({
  properties: {
    followed: Boolean,
    nickname: String,
    size: String,
    active: {
      type: Boolean,
      observer(active) { if (!active) this.stopMotion(); },
    },
    busy: Boolean,
    motionToken: Number,
  },

  observers: {
    'motionToken, followed'(token, followed) {
      if (!this._ready) return;
      const previous = this._motionToken;
      this._motionToken = token;
      if (!token || (this._motion && this._motion.following !== followed)) this.stopMotion();
      if (token && token !== previous && followed === (token > 0)) this.startMotion(token < 0);
    },
  },

  data: { phase: 'idle', slideDuration: SLIDE_MS },

  lifetimes: {
    ready() {
      this._motionToken = this.data.motionToken;
      this._ready = true;
    },
    detached() {
      this._detached = true;
      this.stopMotion();
    },
  },

  pageLifetimes: {
    hide() { this.stopMotion(); },
    resize() { this.stopMotion(); },
  },

  methods: {
    onTap() {
      if (!this.data.active || this.data.busy) return;
      this.triggerEvent('change');
    },

    stopMotion() {
      const motion = this._motion;
      if (!motion) return;
      this._motion = null;
      clearTimeout(motion.timer);
      if (motion.frame !== undefined) motion.canvas.cancelAnimationFrame?.(motion.frame);
      if (!this._detached && this.data.phase !== 'idle') this.setData({ phase: 'idle' });
    },

    startMotion(unfollowing) {
      if (!this.data.active || this._detached) return;
      this.stopMotion();
      const motion = this._motion = { following: !unfollowing };
      if (unfollowing) {
        this.playSlide(motion, 'reverse');
        return;
      }
      this.setData({ phase: 'prepare' }, () => {
        if (this._motion !== motion) return;
        motion.timer = setTimeout(() => {
          if (this._motion === motion) this.stopMotion();
        }, 450);
        this.createSelectorQuery().select('#follow-sand').fields({ node: true, size: true }).exec(rows => {
          if (this._motion !== motion) return;
          clearTimeout(motion.timer);
          const canvas = rows?.[0];
          if (!canvas?.node?.requestAnimationFrame || !canvas.width || !canvas.height) {
            this.stopMotion();
            return;
          }
          try {
            this.playSand(motion, canvas);
          } catch (_) {
            this.stopMotion();
          }
        });
      });
    },

    playSand(motion, { node, width, height }) {
      const ratio = Math.min(wx.getWindowInfo?.().pixelRatio || 1, 3);
      node.width = Math.round(width * ratio);
      node.height = Math.round(height * ratio);
      const ctx = node.getContext('2d');
      const grains = ctx && prepareSand(width, height);
      if (!grains) {
        this.stopMotion();
        return;
      }
      ctx.scale(ratio, ratio);
      motion.canvas = node;
      paintSand(ctx, width, height, grains, 0);
      motion.timer = setTimeout(() => {
        if (this._motion === motion) this.stopMotion();
      }, DURATION + 650);

      this.setData({ phase: 'sand' }, () => {
        if (this._motion !== motion) return;
        let startedAt;
        const tick = time => {
          if (this._motion !== motion) return;
          motion.frame = undefined;
          startedAt ??= time;
          const elapsed = time - startedAt;
          try {
            paintSand(ctx, width, height, grains, Math.min(elapsed, DURATION));
            if (elapsed < DURATION) motion.frame = node.requestAnimationFrame(tick);
            else this.showCheck(motion);
          } catch (_) {
            this.stopMotion();
          }
        };
        try { motion.frame = node.requestAnimationFrame(tick); }
        catch (_) { this.stopMotion(); }
      });
    },

    showCheck(motion) {
      clearTimeout(motion.timer);
      this.setData({ phase: 'check' });
      motion.timer = setTimeout(() => {
        if (this._motion !== motion) return;
        this.playSlide(motion, 'slide');
      }, CHECK_HOLD_MS);
    },

    playSlide(motion, phase) {
      this.setData({ phase }, () => {
        if (this._motion !== motion) return;
        motion.timer = setTimeout(() => {
          if (this._motion === motion) this.stopMotion();
        }, SLIDE_MS + 30);
      });
    },
  },
});
