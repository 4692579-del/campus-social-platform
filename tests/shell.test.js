const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const createShell = require('../miniprogram/shell/page');
const { routes, openTab } = require('../miniprogram/shell/navigation');

function fixture(entry) {
  const shell = createShell(entry);
  const panels = [], paints = [], selections = [];
  const dock = { selectTab(to, from) { selections.push([from, to]); }, initializeTab() {} };
  shell.selectComponent = id => id === '#shell-dock' ? dock : panels[Number(id.slice(7))];
  shell.setData = (patch, callback) => {
    shell.data.active = patch.active;
    shell.data.visited[patch.active] = true;
    paints.push(callback);
  };
  function ready(index) {
    const panel = panels[index] = {
      shows: 0, hides: 0, ready: 0, published: 0,
      connect(host) { this.shell = host; },
      onReady() { this.ready++; }, onHide() { this.hides++; }, onShow() { this.shows++; },
      openComposer() { this.published++; },
    };
    shell.panelReady({ detail: { index } });
    return panel;
  }
  shell.onLoad({}); shell.onShow(); shell.onReady();
  return { shell, ready, panels, paints, selections, dock };
}

test('四个独立入口使用同一个主模板，页面参数和分享指向当前内容', () => {
  const template = fs.readFileSync('miniprogram/shell/main.wxml', 'utf8');
  assert.equal((template.match(/<shell-dock\b/g) || []).length, 1);
  assert.doesNotMatch(template.match(/<shell-dock[^>]+>/)[0], /wx:if|wx:for|hidden=/);
  for (const [index, route] of routes.entries()) {
    const { shell, ready } = fixture(index);
    const panel = ready(index);
    assert.equal(panel.shows, 1);
    assert.equal(shell.onShareAppMessage().path, route);
    assert.equal(shell.data.visited.filter(Boolean).length, 1);
    assert.match(fs.readFileSync('miniprogram' + route + '.wxml', 'utf8'), /shell\/main.wxml/);
  }
});

test('慢模块尚未就绪时可以连续切换，迟到组件不会激活，返回复用列表状态', () => {
  const { shell, ready, paints, dock, selections } = fixture(2);
  const bell = ready(2);
  bell.scrollTop = 240;
  for (const index of [3, 0, 2]) shell.selectFromDock({ detail: { index } });
  const search = ready(3);
  const home = ready(0);
  for (const paint of paints.splice(0)) paint();
  assert.equal(search.shows + home.shows, 0);
  assert.equal(bell.scrollTop, 240);
  assert.equal(bell.ready, 1);
  assert.equal(bell.shows, 2);
  assert.deepEqual(selections, [[2,3],[3,0],[0,2]]);
  assert.equal(shell.selectComponent('#shell-dock'), dock);
  shell.onHide(); shell.onShow();
  assert.equal(bell.shows, 3);
  assert.equal(bell.hides, 2);
});

test('发布等待首页可用，只执行一次，快速切走不弹出', () => {
  const { shell, ready, paints } = fixture(1);
  ready(1);
  shell.compose();
  shell.selectShellTab(3);
  const home = ready(0);
  ready(3);
  paints.splice(0).forEach(paint => paint());
  assert.equal(home.published, 0);
  shell.compose();
  paints.splice(0).forEach(paint => paint());
  assert.equal(home.published, 1);
});

test('二级页跨标签返回复用来源壳，直接打开二级页可回到指定入口', () => {
  const { shell, ready } = fixture(1);
  ready(1); shell.onHide();
  const pages = [shell, {}, {}];
  const prevPages = global.getCurrentPages, prevWx = global.wx;
  try {
    global.getCurrentPages = () => pages;
    global.wx = { navigateBack({delta}) { assert.equal(delta, 2); pages.splice(1); shell.onShow(); } };
    openTab({ url: routes[3] });
    assert.equal(shell.data.active, 3);
    pages.splice(0);
    let destination;
    global.wx = { reLaunch({url}) { destination = url; } };
    openTab({ url: routes[2] });
    assert.equal(destination, routes[2]);
  } finally { global.getCurrentPages = prevPages; global.wx = prevWx; }
});
