const PRESS_EXPAND_MS = 170;

module.exports = {
  data: { glassPressed: false },
  observers: { disabled(value) { if (value) this.clearPress(); } },
  lifetimes: { detached() { this.clearPress(false); } },
  pageLifetimes: { hide() { this.clearPress(); } },
  methods: {
    onPressStart(event) {
      if (this.data.disabled || this._press?.activate) return;
      if (event.touches?.length === 1) this.beginPress();
      else this.clearPress();
    },
    onPressEnd(event) {
      const press = this._press;
      if (!press || press.activate || event.touches?.length) return;
      // 等同一次触摸的 tap 到达，短按不会先缩回再放大。
      clearTimeout(press.timer);
      press.timer = setTimeout(() => {
        if (this._press === press && !press.activate) this.clearPress();
      }, 32);
    },
    onPressCancel() {
      if (!this._press?.activate) this.clearPress();
    },
    activateAfterPress() {
      if (this.data.disabled || this._press?.activate) return;
      const press = this.beginPress();
      press.activate = true;
      if (press.expandedAt !== undefined) this.activateAtPeak(press);
    },
    beginPress() {
      if (this._press) {
        clearTimeout(this._press.timer);
        return this._press;
      }
      const press = this._press = {};
      this.setData({ glassPressed: true }, () => {
        if (this._press !== press) return;
        press.expandedAt = Date.now() + PRESS_EXPAND_MS;
        if (press.activate) this.activateAtPeak(press);
      });
      return press;
    },
    activateAtPeak(press) {
      const activate = () => {
        if (this._press !== press) return;
        this.clearPress();
        if (!this.data.disabled) this.onPressComplete();
      };
      const delay = press.expandedAt - Date.now();
      if (delay > 0) press.timer = setTimeout(activate, delay);
      else activate();
    },
    clearPress(render = true) {
      clearTimeout(this._press?.timer);
      this._press = null;
      if (render && this.data.glassPressed) this.setData({ glassPressed: false });
    },
  },
};
