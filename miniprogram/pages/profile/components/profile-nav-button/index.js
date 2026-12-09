const glassButtonPress = require('../../../../utils/glass-button-press');

Component({
  ...glassButtonPress,
  properties: {
    label: String, icon: String, diameter: Number, disabled: Boolean,
    fadeOpacity: { type: Number, value: 1 },
  },
  methods: {
    ...glassButtonPress.methods,
    onPressComplete() { this.triggerEvent('activate'); },
  },
});
