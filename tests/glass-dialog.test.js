const test = require('node:test');
const assert = require('node:assert/strict');
const { runSource } = require('./helpers/vm-source');

function fixture() {
  const timers = new Map();
  let definition, next = 0;
  runSource('miniprogram/components/glass-dialog/index.js', {
    Component: value => { definition = value; },
    require: () => require('../miniprogram/utils/dock-transparency'),
    wx: { getStorageSync: () => undefined },
    setTimeout(run, ms) { timers.set(++next, { run, ms }); return next; },
    clearTimeout: id => timers.delete(id),
  });
  const dialog = { ...definition.methods, data: structuredClone(definition.data),
    setData(patch) { Object.assign(this.data, patch); } };
  return { dialog, timers, detach: () => definition.lifetimes.detached.call(dialog) };
}

test('二次确认只执行一次，404ms 退场结束后才结算操作结果', async () => {
  const { dialog, timers } = fixture();
  let result;
  const closed = dialog.open({ title: '删除动态', confirmColor: '#d84a4a' }).then(value => { result = value; });
  assert.equal(dialog.data.confirmTone, 'danger');
  dialog.onConfirm();
  dialog.onCancel();
  assert.equal(dialog.data.visible, true);
  assert.equal(dialog.data.closing, true);
  assert.equal(timers.size, 1);
  await Promise.resolve();
  assert.equal(result, undefined);
  const [{ run, ms }] = timers.values();
  assert.equal(ms, 404);
  run();
  await closed;
  assert.equal(dialog.data.visible, false);
  assert.equal(result.confirm, true);
  assert.equal(result.cancel, false);
});

test('入场缩放时按实际按钮测量命中位置，旧弹窗的选择不能提交新弹窗', () => {
  const { dialog, timers, detach } = fixture();
  dialog.open({ title: '删除', content: '是否继续？' });
  const id = dialog._alertId;
  const rect = (left, top, width, height) => ({ left, top, width, height });
  const nodes = {
    '.glass-dialog-card': rect(8, 200, 384, 184.8),
    '.glass-dialog-actions': rect(8, 288.8, 384, 96),
    '.alert-confirm': rect(204.8, 308, 168, 57.6),
    '.alert-cancel': rect(27.2, 308, 168, 57.6),
  };
  const queued = [];
  dialog.createSelectorQuery = () => ({
    select(key) { queued.push(nodes[key]); return this; },
    boundingClientRect() {}, fields() {}, exec(callback) { callback(queued); },
  });
  dialog.measureAlert(id);
  assert.ok(Math.abs(dialog.data.bounds.confirm.left - 204) < 1e-6);
  assert.ok(Math.abs(dialog.data.bounds.cancel.left - 56) < 1e-6);
  dialog.open({ title: '下一条' });
  dialog.selectAction({ id, confirm: true });
  assert.equal(timers.size, 0);
  detach();
});

test('弹窗滑动选择以抬手处的高亮操作为准，松开到空隙或中断不触发，也不重复提交 tap', () => {
  const wxs = { exports: {} };
  runSource('miniprogram/utils/alert-touch.wxs', { module: wxs });
  const touch = wxs.exports, state = {}, calls = [], views = {};
  const owner = {
    getState: () => state,
    selectComponent(key) {
      return views[key] ||= { setStyle() {}, addClass() {}, removeClass() {} };
    },
    callMethod(name, event) { calls.push([name, event.confirm, event.id]); },
  };
  const point = x => ({ touches: [{ clientX: x, clientY: 110 }], changedTouches: [{ clientX: x, clientY: 110 }] });
  const box = (left, top, width, height) => ({ left, top, width, height });
  touch.sync({ id: 7, card: box(0, 0, 320, 154), actions: box(0, 74, 320, 80),
    cancel: box(16, 90, 140, 48), confirm: box(164, 90, 140, 48) }, null, owner);
  touch.start(point(50), owner);
  touch.move(point(210), owner);
  touch.end(point(210), owner);
  touch.tap({ currentTarget: { dataset: { choice: 'cancel' } } }, owner);
  assert.deepEqual(calls, [['selectAction', true, 7]]);
  touch.start(point(210), owner);
  touch.end(point(160), owner);
  touch.start(point(50), owner);
  touch.cancel({}, owner);
  touch.end(point(50), owner);
  assert.equal(calls.length, 1);
});

test('Gallery Alert variants respect default, preferred, destructive and long actions', () => {
  const { dialog, detach } = fixture();
  dialog.open({ title: 'Saved', content: 'Your changes have been saved.', showCancel: false, confirmText: 'OK' });
  assert.equal(dialog.data.confirmTone, 'default');
  assert.equal(dialog.data.row, true);
  assert.equal(dialog.data.multiline, false);
  assert.equal(dialog.data.confirmLabel.size, 17);
  dialog.open({ title: '删除动态', content: '确定删除这条动态吗？删除后将不再展示。', confirmColor: '#d84a4a' });
  assert.equal(dialog.data.row, true);
  assert.equal(dialog.data.multiline, true);
  assert.equal(dialog.data.confirmTone, 'danger');
  dialog.onBackdropTap();
  assert.ok(!dialog.data.closing);
  dialog.open({ confirmText: 'Convert to Most Compatible', cancelText: 'Keep Original Format', confirmTone: 'primary' });
  assert.equal(dialog.data.row, false);
  assert.equal(dialog.data.confirmTone, 'primary');
  dialog.open({ confirmText: '很长的操作名称'.repeat(12) });
  assert.equal(dialog.data.row, false);
  assert.equal(dialog.data.confirmLabel.size, 17 * .58);
  assert.match(dialog.data.confirmLabel.text, /…/);
  detach();
});

test('只读协议弹窗不能点击遮罩关闭，页面卸载时结算尚未选择的弹窗', async () => {
  const { dialog, timers, detach } = fixture();
  const closed = dialog.open({ title: '服务协议', showCancel: false });
  dialog.onBackdropTap();
  assert.equal(dialog.data.visible, true);
  assert.equal(dialog.data.closing, false);
  assert.equal(timers.size, 0);
  detach();
  const result = await closed;
  assert.equal(result.confirm, false);
  assert.equal(result.cancel, true);
});

test('退场时卸载或打开下一条弹窗会取消旧结果，迟到的定时器不能关闭新弹窗', async () => {
  for (const replace of [false, true]) {
    const { dialog, timers, detach } = fixture();
    const old = dialog.open({ title: '旧弹窗' });
    dialog.onConfirm();
    const [timer] = timers.values();
    const next = replace ? dialog.open({ title: '新弹窗' }) : null;
    if (!replace) detach();
    assert.equal((await old).confirm, false);
    timer.run();
    assert.equal(timers.size, 0);
    if (next) {
      assert.equal(dialog.data.visible, true);
      assert.equal(dialog.data.title, '新弹窗');
      detach();
      assert.equal((await next).cancel, true);
    }
  }
});
