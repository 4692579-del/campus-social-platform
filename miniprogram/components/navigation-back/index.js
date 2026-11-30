const glassButtonPress = require('../../utils/glass-button-press');
const { glassMaterialStyle } = require('../../utils/dock-transparency');
const { DEFAULT_BLUR, readBlur, observeBlur } = require('../../utils/dock-blur');

Component({
  ...glassButtonPress,
  properties: {
    label: { type: String, value: '返回' },
    disabled: Boolean,
    previewBlur: { type: Number, value: -1, observer: 'updatePreviewBlur' },
  },
  data: {
    ...glassButtonPress.data,
    glassStyle: glassMaterialStyle(DEFAULT_BLUR),
  },
  lifetimes: {
    attached() {
      this.updatePreviewBlur(this.data.previewBlur);
      this._stopObservingBlur = observeBlur(value => {
        if (this.data.previewBlur < 0) this.updateGlassStyle(value);
      });
    },
    detached() {
      this._stopObservingBlur?.();
      glassButtonPress.lifetimes.detached.call(this);
    },
  },
  methods: {
    ...glassButtonPress.methods,
    updatePreviewBlur(value) { this.updateGlassStyle(value >= 0 ? value : readBlur(wx)); },
    updateGlassStyle(value) {
      const glassStyle = glassMaterialStyle(value);
      if (glassStyle !== this.data.glassStyle) this.setData({ glassStyle });
    },
    onBack() { this.activateAfterPress(); },
    onPressComplete() { this.triggerEvent('back'); },
  },
});
