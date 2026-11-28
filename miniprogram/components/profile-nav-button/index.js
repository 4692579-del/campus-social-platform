const glassButtonPress = require('../../utils/glass-button-press');

Component({
  ...glassButtonPress,
  properties: { label: String, icon: String, diameter: Number, disabled: Boolean },
  methods: {
    ...glassButtonPress.methods,
    onPressComplete() { this.triggerEvent('activate'); },
  },
});
