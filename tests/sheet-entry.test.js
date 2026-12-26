const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { composerFixture } = require('./helpers/square-composer-fixture');

test('底部面板在准备阶段不计动画时间，进场从下沿开始，并保留各自时长', () => {
  const read = file => fs.readFileSync('miniprogram/' + file, 'utf8');
  for (const [name, sheet, animation, duration] of [
    ['square-composer', 'compose-sheet', 'compose-rise', '.26s'],
    ['square-composer', 'compose-settings', 'compose-rise', '.24s'],
    ['comments-sheet', 'comments-panel', 'comments-rise', '.22s'],
    ['email-bind-sheet', 'email-bind-sheet', 'email-bind-rise', '320ms'],
    ['membership-sheet', 'membership-sheet', 'membership-rise', '.32s'],
    ['story-viewer', 'sv-viewers-sheet', 'sv-sheet-up', '240ms'],
    ['quote-options', 'quote-options-sheet', 'quote-options-slide-in', '300ms'],
  ]) {
    const styles = read(name === 'quote-options' ? 'styles/quote-options.wxss' : 'components/' + name + '/index.wxss');
    const guard = styles.split('.sheet-preparing > .' + sheet).at(1)?.split('}')[0];
    const floating = ['compose-settings', 'quote-options-sheet'].includes(sheet);
    assert.ok(guard?.includes('animation: none') && guard.includes(floating ? 'translateY(var(--sheet-exit' : 'translateY(100%)') && guard.includes('transition: none'), name);
    assert.ok(styles.includes('transition: transform ' + duration + ' cubic-bezier(.32, .04, .24, 1)'), name);
    assert.ok(!styles.includes('@keyframes ' + animation), name);
    assert.ok(styles.includes('.is-closing .' + sheet + ' {') && styles.includes('cubic-bezier(.4, 0, .78, .32)'), name);
  }
  const entries = ['templates/quote-options','components/comments-sheet/index','components/email-bind-sheet/index',
    'components/membership-sheet/index','components/square-composer/index','components/story-viewer/index',
    'pages/help-center/index','pages/settings/section','pages/chat/index'];
  const layers = entries.flatMap(file => read(file + '.wxml').split('\n').filter(line =>
    /class="(quote-options|comments|composer|compose-settings|membership|email-bind|sv-viewers-sheet)-layer/.test(line)));
  assert.equal(layers.length, 12);
  for (const line of layers) assert.ok(line.includes('sheet-preparing'), line);
});

test('转发、评论等操作面板保留玻璃外壳和白色选项分组', () => {
  const css = fs.readFileSync('miniprogram/styles/quote-options.wxss', 'utf8');
  const template = fs.readFileSync('miniprogram/templates/quote-options.wxml', 'utf8');
  assert.match(template, /is="dock-glass-surface" data="{{sheet: true}}"/);
  assert.match(template, /class="quote-options-group"[\s\S]*class="quote-options-group is-single"/);
  assert.match(css, /\.quote-options-group \{[^}]*border-radius: 46rpx;[^}]*background: #fff;/);
  assert.match(css, /\.quote-options-group\.is-single \{ border-radius: 999rpx;/);
  assert.match(css, /\.quote-option \+ \.quote-option::before \{[^}]*background: #e7e7e8;/);
  assert.doesNotMatch(css, /\.quote-options-group \+ \.quote-options-group .*::before/);
});

test('发布先落定视口高度，二级面板等渲染完成才起步，关闭后迟到回调无效', async () => {
  const f = composerFixture({ window: { windowHeight: 670, windowWidth: 375 } });
  await f.attach();
  const c = f.component;
  assert.equal(c.data.viewportHeight, 670);
  assert.ok(!c.data.sheetReady);
  f.ready();
  assert.equal(c.data.sheetReady, true);
  const write = c.setData;
  let done;
  c.setData = function (patch, callback) { write.call(this, patch); if (callback) done = callback; };
  c.openPanel({ currentTarget: { dataset: { panel: 'options' } } });
  assert.equal(c.data.settingsReady, false);
  done();
  assert.equal(c.data.settingsReady, true);
  c.finishPanelClose();
  c.openPanel({ currentTarget: { dataset: { panel: 'declaration' } } });
  c.finishPanelClose();
  done();
  assert.equal(c.data.settingsReady, false);
  f.detach();
});

test('发布连续输入不改原生绑定，换编辑器、重复超限和清空均能同步', async () => {
  const f = composerFixture();
  await f.attach();
  const c = f.component, updates = [], write = c.setData;
  c.setData = function (patch, callback) { updates.push(patch); write.call(this, patch, callback); };
  f.syncEditorMode();
  const input = value => c.onInput({ detail: { value, cursor: value.length } });
  for (let i = 1; i <= 120; i++) input('字'.repeat(i));
  assert.equal(updates.length, 120);
  assert.ok(updates.every(p => !('nativeContent' in p || 'editorCursor' in p || 'editorFocusRequested' in p)));
  c.setData({ pollMounted: true });
  f.syncEditorMode();
  assert.equal(c.data.nativeContent, '字'.repeat(120));
  input('新内容');
  c.setData({ pollMounted: false });
  f.syncEditorMode();
  assert.equal(c.data.nativeContent, '新内容');
  for (let i = 0; i < 2; i++) {
    input('😀'.repeat(151));
    assert.equal(c.data.nativeContent, '😀'.repeat(150));
    assert.equal(c.data.content, c.data.nativeContent);
  }
  c.setContent('');
  assert.equal(c.data.nativeContent, '');
  f.detach();
});

test('常用按钮使用原生即时反馈，已有滑动手势与独立触摸反馈除外', () => {
  const root = 'miniprogram/';
  const path = require('node:path');
  let checked = 0;
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (!file.endsWith('.wxml') || /custom-tab-bar|liquid-glass-lab|miniprogram_npm/.test(file)) continue;
    const markup = fs.readFileSync(path.join(root, file), 'utf8');
    for (const [tag, kind] of markup.matchAll(/<(button|view|navigator)\b(?:[^"'>]|"[^"]*"|'[^']*')*>/g)) {
      if (tag.includes('hover-class="none"') || kind !== 'button' && !tag.includes('hover-class=')) continue;
      const start = tag.match(/hover-start-time="(\d+)"/);
      assert.ok(start && Number(start[1]) <= 70, file + ' ' + tag.slice(0, 70));
      if (!/touchmove|longpress|swipe|history-card|notif-item|bubble-pressed|photo-pressed|row-pressed/.test(tag)) {
        assert.equal(start[1], '0', file);
      }
      assert.match(tag, /hover-stay-time="\d+"/, file);
      checked++;
    }
  }
  assert.ok(checked > 200);
});

test('发布关闭以本层位移结束为准，子动画、键盘、重复事件和兜底不能二次关闭', async () => {
  const f = composerFixture();
  await f.attach(); f.ready();
  const c = f.component;
  c.finishClose(true, false);
  const finish = (id, propertyName) => c.onSheetTransitionEnd({ target: { id }, detail: { propertyName } });
  finish('child', 'transform'); finish('compose-motion', 'height');
  assert.equal(f.events.length, 0);
  finish('compose-motion', 'transform');
  assert.equal(f.events.length, 1);
  finish('compose-motion', 'transform'); f.flushClose();
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].detail.published, true);
  f.detach();
});

test('empty editor waits for the sheet transform, with early tap and interruption handling', async () => {
  const markup = fs.readFileSync('miniprogram/components/square-composer/index.wxml', 'utf8');
  assert.ok(markup.includes('bindtransitionend="onSheetTransitionEnd"'));
  assert.ok(markup.includes('wx:if="{{entryFinished || nativeContent || editingPostId || editorFocusRequested}}"'));
  assert.ok(markup.includes('bindtap="activateEditor"'));
  for (const action of ['transition', 'tap', 'fallback', 'close', 'hidden', 'detach']) {
    const f = composerFixture();
    await f.attach();
    f.ready();
    const c = f.component;
    const end = (id, propertyName) => c.onSheetTransitionEnd({ target: { id }, detail: { propertyName } });
    end('child', 'transform');
    end('compose-motion', 'height');
    assert.equal(c.data.entryFinished, false);
    if (action === 'tap') c.activateEditor();
    if (action === 'transition') end('compose-motion', 'transform');
    if (action === 'close') c.finishClose();
    if (action === 'hidden') { f.hide(); c.activateEditor(); }
    if (action === 'detach') f.detach();
    if (action !== 'fallback') assert.ok(![...f.delays].some(([id, ms]) => ms === 320 && f.timers.has(id)));
    f.flushClose();
    assert.equal(c.data.entryFinished, !['close', 'detach'].includes(action), action);
    assert.equal(Boolean(c.data.editorFocusRequested), action === 'tap', action);
    if (action !== 'detach') f.detach();
  }
});

test('悬浮面板在短屏及带手势条的设备上留出四边间隙，权限八行和完成按钮无需滚动', async () => {
  const styles = fs.readFileSync('miniprogram/styles/quote-options.wxss', 'utf8');
  assert.match(styles, /--sheet-gap: max\(18rpx, env\(safe-area-inset-bottom/);
  assert.match(styles, /right: 18rpx;[\s\S]*bottom: var\(--sheet-gap\);[\s\S]*left: 18rpx;[\s\S]*border-radius: 32px;/);
  assert.match(styles, /--sheet-exit: calc\(100% \+ var\(--sheet-gap\) \+ 56px\)/);
  for (const [width, height, bottom] of [[320, 568, 0], [375, 667, 0], [390, 844, 34], [441, 953, 36]]) {
    const f = composerFixture({ window: { windowWidth: width, windowHeight: height,
      screenHeight: height, safeArea: { bottom: height - bottom } } });
    await f.attach();
    const { sheetTop, settingsMaxHeight, settingsRowHeight } = f.component.data;
    const unit = width / 750;
    assert.equal(settingsMaxHeight, height - sheetTop - Math.max(18 * unit, bottom));
    assert.ok((290 + 8 * settingsRowHeight) * unit + 42 <= settingsMaxHeight);
    assert.ok(settingsRowHeight <= 89 && settingsRowHeight >= 52);
    f.detach();
  }
});

test('底部面板移除右上角关闭按钮，保留遮罩关闭、完成及内容操作', () => {
  const read = file => fs.readFileSync('miniprogram/' + file, 'utf8');
  for (const [file, close, removed] of [
    ['components/square-composer/index', 'closePanel', 'quote-options-close'],
    ['pages/settings/section', 'closeStoryVisibility', 'quote-options-close'],
    ['pages/help-center/index', 'closeGuide', 'hc-sheet-close'],
    ['components/email-bind-sheet/index', 'onBackdropTap', 'email-bind-close-btn'],
    ['components/comments-sheet/index', 'close', 'bindtap="close" disabled='],
  ]) {
    const markup = read(file + '.wxml');
    assert.ok(!markup.includes(removed), file);
    assert.match(markup, new RegExp('(backdrop|comments-mask)[^>]*tap="' + close + '"'));
  }
  assert.match(read('components/square-composer/index.wxml'), /bindtap="completePanel"/);
  assert.match(read('components/comments-sheet/index.wxml'), /bindtap="toggleExpanded"/);
  assert.match(read('components/email-bind-sheet/index.wxml'), /bindtap="clearEmail"/);
});
