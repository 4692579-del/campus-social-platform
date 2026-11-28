const glassButtonPress = require('../../utils/glass-button-press');

Component({
  ...glassButtonPress,
  properties: {
    label: { type: String, value: '返回' },
    disabled: Boolean,
  },
  methods: {
    ...glassButtonPress.methods,
    onBack() { this.activateAfterPress(); },
    onPressComplete() { this.triggerEvent('back'); },
  },
});
