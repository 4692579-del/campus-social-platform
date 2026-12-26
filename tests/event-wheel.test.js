const test = require('node:test');
const assert = require('node:assert/strict');
const { runSource } = require('./helpers/vm-source');
const { composerFixture, user } = require('./helpers/square-composer-fixture');

function wheel(initial, date = true) {
  let def;
  runSource('miniprogram/components/square-composer/wheel.js', { Component: c => { def = c; } });
  const w = { ...def.methods, data: { date, initial }, measure() {}, setData(patch) { Object.assign(this.data, patch); } };
  def.lifetimes.ready.call(w);
  return w;
}

test('活动滚轮按月日年排列并处理闰日、小月和时间边界', () => {
  const w = wheel('2026-08-24');
  assert.equal(w.preview(), 'Aug 24, 2026');
  w.change({ detail: { value: [1, 30, 124] } });
  assert.equal(w.confirm(), '2024-02-29');
  w.change({ detail: { value: [1, 28, 125] } });
  assert.equal(w.confirm(), '2025-02-28');
  w.change({ detail: { value: [3, 30, 125] } });
  assert.equal(w.confirm(), '2025-04-30');
  const t = wheel('21:40', false);
  assert.equal(t.preview(), '21:40');
  t.change({ detail: { value: [24, 61] } });
  assert.equal(t.confirm(), '23:59');
  t.change({ detail: { value: [0, 3] } });
  assert.equal(t.confirm(), '00:03');
});

test('滚动跨过二月保留目标月份的31日，立即确认停止惯性', () => {
  const w = wheel('2026-01-31');
  Object.assign(w, { ctx: {}, left: 0, top: 0, scale: 1, paint() {} });
  const touch = y => ({ touches: [{ x: 60, y }], timeStamp: 200 - y });
  w.start(touch(154));
  w.move(touch(122));
  assert.equal(w.value(), '2026-02-28');
  w.move(touch(90));
  assert.equal(w.value(), '2026-03-31');
  let cancelled;
  w.canvas = { requestAnimationFrame: () => 7, cancelAnimationFrame: id => { cancelled = id; } };
  w.end({ timeStamp: 300 });
  assert.equal(w.confirm(), '2026-03-31');
  assert.equal(cancelled, 7);
});

test('校园活动四个入口复用玻璃面板，取消保留草稿，完成写入对应字段，切账号失效', async () => {
  const f = composerFixture();
  f.setUser({ ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school-a' });
  await f.attach();
  const c = f.component;
  const event = dataset => ({ currentTarget: { dataset } });
  c.openPanel(event({ panel: 'destination' }));
  c.selectDestination(event({ key: 'campus' }));
  f.flushClose();
  c.selectCampusSection(event({ key: 'events' }));
  const open = field => c.openPanel(event({ panel: 'event', field }));
  open('startDate');
  assert.equal(c.data.settingsReady, true);
  c.closePanel();
  f.flushClose();
  assert.equal(c.data.campusBusinessDraft.startDate, undefined);
  for (const [field, value] of Object.entries({ startDate: '2026-08-24', startTime: '21:40', endDate: '2026-08-25', endTime: '01:02' })) {
    open(field);
    assert.equal(c.data.panel, 'event');
    c.selectComponent = () => wheel(value, c.data.eventDate);
    c.completePanel();
    f.flushClose();
    assert.equal(c.data.campusBusinessDraft[field], value);
  }
  open('startDate');
  f.setUser(null);
  c.selectComponent = () => wheel('2028-01-01');
  c.completePanel();
  assert.equal(c.data.campusBusinessDraft.startDate, '2026-08-24');
  f.detach();
});
