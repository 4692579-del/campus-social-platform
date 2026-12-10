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

test('二次确认只执行一次，210ms 退场结束后才结算操作结果', async () => {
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
  assert.equal(ms, 210);
  run();
  await closed;
  assert.equal(dialog.data.visible, false);
  assert.equal(result.confirm, true);
  assert.equal(result.cancel, false);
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
