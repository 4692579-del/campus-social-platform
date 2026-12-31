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
    Object.assign(shell.data, {
      ...(patch.active !== undefined ? { active: patch.active } : {}),
      ...(patch.exiting !== undefined ? { exiting: patch.exiting } : {}),
      ...(patch.transitionDir !== undefined ? { transitionDir: patch.transitionDir } : {}),
      ...(patch.transitionPhase !== undefined ? { transitionPhase: patch.transitionPhase } : {}),
    });
    if (patch['visited[' + patch.active + ']']) shell.data.visited[patch.active] = true;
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
  assert.equal((template.match(/class="shell-content [^"]+'is-active' : 'is-hidden'/g) || []).length, routes.length);
  assert.doesNotMatch(template.match(/<shell-dock[^>]+>/)[0], /shell-content|is-hidden/);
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

test('切换底栏标签播放 25vw 方向性渐消渐显过渡，过渡结束后才清理并隐藏旧面板防视频黑闪', async () => {
  const { shell, ready, paints } = fixture(0);
  const home = ready(0);
  const search = ready(3);
  const shellWxml = fs.readFileSync('miniprogram/shell/main.wxml', 'utf8');
  const shellCss = fs.readFileSync('miniprogram/shell/main.wxss', 'utf8');
  assert.match(shellWxml, /is-enter-' \+ transitionDir/);
  assert.match(shellWxml, /is-exit-' \+ transitionDir/);
  assert.match(shellCss, /translate3d\(25vw,\s*0,\s*0\)/);
  assert.match(shellCss, /translate3d\(-25vw,\s*0,\s*0\)/);
  assert.match(shellCss, /290ms cubic-bezier\(\.22,\s*\.86,\s*\.36,\s*1\)/);

  // 向右切页（0 -> 3）：原页向左移出 25vw 渐消，新页从右 +25vw 渐显移入
  shell.selectFromDock({ detail: { index: 3 } });
  assert.equal(shell.data.active, 3);
  assert.equal(shell.data.exiting, 0);
  assert.equal(shell.data.transitionDir, 'forward');
  assert.equal(shell.data.transitionPhase, 'a');
  assert.equal(shell.data.visited[3], true);
  assert.equal(home.hides, 0);
  paints.splice(0).forEach(paint => paint?.());
  // 过渡动画播放期间新页已激活，旧页尚未触发 onHide（避免视频在退场动画中黑闪）
  assert.equal(search.shows, 1);
  assert.equal(home.hides, 0);
  const jobs = [];
  assert.ok(shell.deferPanelTask(home, 'old', () => jobs.push('old')));
  assert.ok(shell.deferPanelTask(search, 'video', () => jobs.push('superseded')));
  assert.ok(shell.deferPanelTask(search, 'video', () => jobs.push('video')));
  assert.deepEqual(jobs, []);

  // 等待 300ms 过渡完成并落帧后，清理过渡类并调用旧页 onHide
  await new Promise(resolve => setTimeout(resolve, 330));
  assert.equal(shell.data.exiting, -1);
  assert.equal(shell.data.transitionDir, '');
  paints.splice(0).forEach(paint => paint?.());
  assert.equal(home.hides, 1);
  assert.deepEqual(jobs, ['video']);
  assert.equal(shell.deferPanelTask(search, 'now', () => {}), false);

  // 向左切页（3 -> 0）：方向为 backward 且交替阶段 b，中途快速再切走（0 -> 2）会立即冲刷旧退场
  shell.selectFromDock({ detail: { index: 0 } });
  assert.equal(shell.data.exiting, 3);
  assert.equal(shell.data.transitionDir, 'backward');
  assert.equal(shell.data.visited[0], true);
  assert.equal(shell.data.transitionPhase, 'b');
  paints.splice(0).forEach(paint => paint?.());
  assert.ok(shell.deferPanelTask(home, 'stories', () => jobs.push('abandoned')));
  shell.selectFromDock({ detail: { index: 2 } });
  assert.equal(search.hides, 1);
  assert.equal(shell.data.transitionDir, 'forward');
  assert.equal(shell.data.transitionPhase, 'a');
  shell.onHide();
  paints.splice(0).forEach(paint => paint?.());
  assert.deepEqual(jobs, ['video']);
  assert.equal(shell._afterTransition, null);
  assert.equal(shell.data.exiting, -1);
  assert.equal(shell.data.transitionDir, '');
});

test('已访问面板使用可反向的位移和透明度过渡，大列表按整屏距离移动并保留兼容回退', () => {
  const css = fs.readFileSync('miniprogram/shell/main.wxss', 'utf8');
  assert.match(css, /transition: transform 290ms[^;]*opacity 290ms/);
  assert.doesNotMatch(css, /animation: shell-enter/);
  const markup = fs.readFileSync('miniprogram/shell/main.wxml', 'utf8');
  assert.equal((markup.match(/<[\w-]+-panel wx:if="{{visited\[\d\]}}"/g) || []).length, 4);
  assert.doesNotMatch(markup, /<view[^>]*wx:if="{{visited/);
  assert.match(css, /prefers-reduced-motion[\s\S]*transition: none !important/);
  for (const [file, count] of [['home/panel', 1], ['creator/index', 1], ['search/panel', 3], ['search-results/index', 3], ['history/index', 4]]) {
    const path = 'miniprogram/pages/' + file;
    let styles = fs.readFileSync(path + '.wxss', 'utf8');
    if (count === 1) {
      assert.ok(styles.includes('@import "../../styles/home-panels.wxss"'));
      styles += fs.readFileSync('miniprogram/styles/home-panels.wxss','utf8');
    }
    assert.match(fs.readFileSync(path + '.wxml', 'utf8'), /--track-x:.*100/);
    assert.match(styles, /left: var\(--track-x\)/);
    const distance = count === 1 ? 'var(--track-x)' : 'calc(var(--track-x) / ' + count + ')';
    assert.ok(styles.includes('transform: translateX(' + distance + '); transition-property: transform'));
  }
});
