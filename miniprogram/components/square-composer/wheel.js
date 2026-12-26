const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const pad = n => String(n).padStart(2, '0');
const clamp = (x, max) => Math.max(0, Math.min(max, x));
const firstYear = 1900;

// Coordinates in the 320pt Gallery example. Each row is projected onto the wheel.
const center = 154;
const pitch = 32;
const radius = 89;
const angle = pitch / radius;

Component({
  properties: { date: Boolean, initial: String },
  data: { fallback: false, preview: '' },
  lifetimes: {
    ready() {
      const now = new Date(Date.now() + 8 * 3600000);
      const { date, initial } = this.data;
      const [a, b, c] = initial.split(/[-:]/).map(Number);
      this.pos = date
        ? (initial ? [b - 1, c - 1, a - firstYear] : [now.getUTCMonth(), now.getUTCDate() - 1, now.getUTCFullYear() - firstYear])
        : (initial ? [a, b] : [now.getUTCHours(), now.getUTCMinutes()]);
      if (!this.pos.every(Number.isInteger)) this.pos = date ? [0, 0, now.getUTCFullYear() - firstYear] : [0, 0];
      this.normalize();
      this.measure();
    },
    detached() { this.dead = true; this.stop(); },
  },
  pageLifetimes: { resize() { if (this.pos && !this.data.fallback) this.measure(); } },
  methods: {
    normalize() {
      const p = this.pos;
      this.limits = this.data.date ? [11, 30, 200] : [23, 59];
      p.forEach((v, i) => { p[i] = clamp(v, this.limits[i]); });
      if (this.data.date) {
        this.limits[1] = new Date(firstYear + Math.round(p[2]), Math.round(p[0]) + 1, 0).getDate() - 1;
        p[1] = clamp(p[1], this.limits[1]);
      }
    },
    label(i, n) {
      if (!this.data.date) return pad(n);
      return i === 0 ? months[n] : String(n + (i === 1 ? 1 : firstYear));
    },
    confirm() {
      this.stop();
      if (!this.pos) return '';
      this.pos = this.pos.map(Math.round);
      if (this.ctx && !this.data.fallback) this.paint();
      return this.value();
    },
    value() {
      if (!this.pos) return '';
      const [a, b, c] = this.pos.map(Math.round);
      return this.data.date ? `${firstYear + c}-${pad(a + 1)}-${pad(b + 1)}` : `${pad(a)}:${pad(b)}`;
    },
    preview() {
      const [m, d, y] = this.pos.map(Math.round);
      return this.data.date ? `${months[m]} ${d + 1}, ${firstYear + y}` : this.value();
    },
    change(e) {
      this.pos = e.detail.value.slice();
      this.normalize();
      this.nativeView();
    },
    nativeView() {
      const columns = this.limits.map((max, i) => Array.from({ length: max + 1 }, (_, n) => this.label(i, n)));
      this.setData({ fallback: true, indices: this.pos.map(Math.round), columns, preview: this.preview() });
    },
    measure() {
      this.stop();
      const version = this.version = (this.version || 0) + 1;
      this.createSelectorQuery().select('#dial').fields({ node: true, size: true }).exec(([item]) => {
        if (this.dead || version !== this.version) return;
        if (!item?.node || !item.width || !item.height) return this.nativeView();
        const { node, width, height } = item;
        try {
          this.canvas = node;
          const ratio = wx.getWindowInfo().pixelRatio || 2;
          node.width = Math.round(width * ratio);
          node.height = Math.round(height * ratio);
          this.ctx = node.getContext('2d');
          this.scale = Math.min(width / 320, height / 250);
          this.left = (width - 320 * this.scale) / 2;
          this.top = (height - 250 * this.scale) / 2;
          this.ctx.scale(ratio, ratio);
          this.ctx.translate(this.left, this.top);
          this.ctx.scale(this.scale, this.scale);
          this.paint();
          this.setData({ preview: this.preview() });
        } catch { this.nativeView(); }
      });
    },
    paint() {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, 320, 250);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#000';
      ctx.font = '22px Segoe UI, sans-serif';
      ctx.save();
      ctx.translate(160, 22);
      ctx.scale(1.06, 1);
      ctx.fillText(this.preview(), 0, 0);
      ctx.restore();
      ctx.fillStyle = 'rgba(118,118,128,0.09)';
      ctx.beginPath();
      ctx.arc(26, center, 17, Math.PI / 2, Math.PI * 1.5);
      ctx.arc(294, center, 17, -Math.PI / 2, Math.PI / 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#000';
      ctx.font = '24px Segoe UI, sans-serif';
      const offsets = this.data.date ? [-74, 3, 77] : [-76, 76];
      this.pos.forEach((value, i) => {
        for (let n = Math.max(0, Math.ceil(value - 4.25)); n <= Math.min(this.limits[i], value + 4.25); n++) {
          const distance = Math.abs(n - value);
          const t = (n - value) * angle;
          const depth = Math.cos(t);
          const focus = Math.max(0, 1 - distance);
          const scale = .9 + .1 * focus;
          ctx.save();
          ctx.globalAlpha = (.35 + .65 * focus) * Math.min(1, depth * 1.2);
          ctx.translate(160 + offsets[i] * (this.data.date ? 1 - .06 * (1 - depth) : scale - .05 * (1 - depth)), center + (2 + radius * Math.sin(t)));
          ctx.scale(scale * 1.07, scale * depth * 1.04);
          ctx.fillText(this.label(i, n), 0, 0);
          ctx.restore();
        }
      });
    },
    stop() {
      if (this.frame != null) this.canvas.cancelAnimationFrame(this.frame);
      this.frame = null;
      this.drag = null;
    },
    start(e) {
      if (!this.ctx || e.touches.length !== 1) return;
      this.stop();
      this.pos = this.pos.map(Math.round);
      const { x, y } = e.touches[0];
      const i = clamp(Math.floor((x - this.left) / (320 * this.scale) * this.pos.length), this.pos.length - 1);
      this.drag = { i, y, origin: y, day: this.pos[1], value: this.pos[i], time: e.timeStamp, speed: 0 };
    },
    move(e) {
      const d = this.drag;
      if (!d || e.touches.length !== 1) return;
      const y = e.touches[0].y;
      const unit = this.scale * pitch;
      d.speed = (d.y - y) / unit / Math.max(8, e.timeStamp - d.time);
      d.time = e.timeStamp;
      d.y = y;
      if (d.i !== 1 && this.data.date) this.pos[1] = d.day;
      this.pos[d.i] = d.value + (d.origin - y) / unit;
      this.normalize();
      this.paint();
    },
    cancel() {
      if (this.drag) this.snap(this.drag.i, this.pos[this.drag.i]);
    },
    end(e) {
      const d = this.drag;
      if (!d) return;
      let target = this.pos[d.i];
      if (Math.abs(d.origin - d.y) < 4) {
        const delta = ((d.y - this.top) / this.scale - center) / radius;
        if (Math.abs(delta) <= 1) target += Math.asin(delta) / angle;
      } else if (e.timeStamp - d.time < 90) {
        target += Math.max(-16, Math.min(16, d.speed * 145));
      }
      this.snap(d.i, target);
    },
    snap(i, target) {
      const day = this.drag.day;
      this.stop();
      const from = this.pos[i];
      const to = Math.round(clamp(target, this.limits[i]));
      const duration = Math.min(640, 140 + Math.abs(to - from) * 45);
      const start = Date.now();
      const tick = () => {
        if (this.dead) return;
        const t = Math.min(1, (Date.now() - start) / duration);
        if (i !== 1 && this.data.date) this.pos[1] = day;
        this.pos[i] = to + (from - to) * (1 - t) ** 3;
        this.normalize();
        this.paint();
        this.frame = t < 1 ? this.canvas.requestAnimationFrame(tick) : null;
        if (t === 1) this.setData({ preview: this.preview() });
      };
      tick();
    },
  },
});
