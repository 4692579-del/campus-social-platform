const { readGlassMaterial } = require('../../utils/dock-transparency');

Component({
  properties: {
    value: { type: String, value: '' },
    placeholder: { type: String, value: '搜索' },
    maxlength: { type: Number, value: 40 },
    disabled: { type: Boolean, value: false },
  },
  observers: {
    disabled(value) {
      if (value && this.data.keyboardHeight) this.setData({ keyboardHeight: 0, motionMs: 240 });
    },
  },
  data: {
    glassStyle: '',
    keyboardHeight: 0,
    motionMs: 260,
  },
  lifetimes: {
    attached() {
      this.syncGlass();
    },
  },
  pageLifetimes: {
    show() {
      this.syncGlass();
    },
    hide() {
      if (this.data.keyboardHeight) this.setData({ keyboardHeight: 0 });
    },
  },
  methods: {
    syncGlass() {
      const glassStyle = readGlassMaterial(wx);
      if (glassStyle !== this.data.glassStyle) this.setData({ glassStyle });
    },
    onInput(event) {
      if (this.data.disabled) return;
      this.triggerEvent('input', { value: event.detail.value || '' });
    },
    onConfirm(event) {
      if (this.data.disabled) return;
      this.triggerEvent('confirm', { value: event.detail.value || '' });
    },
    onClear() {
      if (this.data.disabled) return;
      this.triggerEvent('clear');
    },
    onFocus(event) {
      const height = Math.max(0, Math.round(Number(event?.detail?.height) || 0));
      if (height > 0 && height !== this.data.keyboardHeight) {
        this.setData({ keyboardHeight: height, motionMs: 260 });
      }
    },
    onBlur() {
      if (this.data.keyboardHeight) {
        this.setData({ keyboardHeight: 0, motionMs: 240 });
      }
    },
    onKeyboardHeightChange(event) {
      const height = Math.max(0, Math.round(Number(event?.detail?.height) || 0));
      const rawDuration = Number(event?.detail?.duration);
      const motionMs = Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.min(360, Math.max(180, Math.round(rawDuration * 1000)))
        : (height > 0 ? 260 : 240);
      if (height === this.data.keyboardHeight) return;
      this.setData({ keyboardHeight: height, motionMs });
    },
  },
});
