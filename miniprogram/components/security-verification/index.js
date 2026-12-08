const users = require('../../services/user');

Component({
  properties: {
    flows: { type: Array, value: [] },
    context: { type: Object, value: {} },
    email: { type: String, value: '' },
    requiresEmail: Boolean,
    busy: Boolean,
    submitLabel: { type: String, value: '确认验证' },
  },
  data: { fields: {}, error: '' },
  observers: {
    'email, flows, context': function () {
      this._generation = (this._generation || 0) + 1;
      this.setData({ fields: {}, error: '' });
    },
  },
  lifetimes: {
    attached() { this._timer = setInterval(() => this.updateCountdowns(), 1000); },
    detached() { clearInterval(this._timer); this._generation++; },
  },
  methods: {
    updateCountdowns() {
      const patch = {};
      for (const [purpose, field] of Object.entries(this.data.fields)) {
        const seconds = Math.max(0, Math.ceil((field.retryAt - Date.now()) / 1000));
        if (seconds !== field.seconds) patch[`fields.${purpose}.seconds`] = seconds;
      }
      if (Object.keys(patch).length) this.setData(patch);
    },
    inputCode(event) {
      const { purpose } = event.currentTarget.dataset;
      if (this.properties.busy || !this.properties.flows.some(flow => flow.purpose === purpose)) return;
      const code = String(event.detail.value || '').replace(/[^0-9]/g, '').slice(0, 6);
      this.setData({ [`fields.${purpose}`]: { retryAt: 0, seconds: 0, ...this.data.fields[purpose], code }, error: '' });
    },
    async send(event) {
      const { purpose } = event.currentTarget.dataset;
      const field = this.data.fields[purpose] || {};
      if (this.properties.busy || field.sending || field.retryAt > Date.now() ||
          !this.properties.flows.some(flow => flow.purpose === purpose)) return;
      if (this.properties.requiresEmail && !this.properties.email.trim()) {
        this.setData({ error: '请输入 @qq.com 邮箱' });
        return;
      }
      const generation = this._generation;
      const version = users.getSessionVersion();
      const current = () => generation === this._generation && version === users.getSessionVersion();
      this.setData({ [`fields.${purpose}`]: { ...field, retryAt: 0, seconds: 0, sending: true }, error: '' });
      try {
        const result = await users.securityRequest('sendSecurityCode', {
          ...this.properties.context, email: this.properties.email, purpose,
        });
        if (!current()) return;
        this.setData({ [`fields.${purpose}`]: { ...result, code: '', sending: false,
          seconds: Math.max(0, Math.ceil((result.retryAt - Date.now()) / 1000)) } });
        this.triggerEvent('sent', { purpose, maskedEmail: result.maskedEmail });
      } catch (error) {
        if (!current()) return;
        const retryAt = error.detail?.retryAt || 0;
        const preserve = ['SECURITY_SEND_COOLDOWN', 'SECURITY_SEND_LIMIT'].includes(error.code);
        this.setData({ [`fields.${purpose}`]: { ...(preserve ? field : {}), sending: false, retryAt,
          seconds: Math.max(0, Math.ceil((retryAt - Date.now()) / 1000)) }, error: error.message });
      }
    },
    submit() {
      if (this.properties.busy || Object.values(this.data.fields).some(field => field.sending)) return;
      const verification = {};
      for (const { purpose } of this.properties.flows) {
        const field = this.data.fields[purpose];
        if (!field?.id || !/^[0-9]{6}$/.test(field.code || '')) {
          this.setData({ error: '请获取并填写六位邮箱验证码' });
          return;
        }
        if (field.expiresAt <= Date.now()) {
          this.setData({ error: '验证码已失效，请重新获取' });
          return;
        }
        verification[purpose] = { id: field.id, code: field.code };
      }
      if (this.properties.flows.length) this.triggerEvent('verify', { verification });
    },
  },
});
