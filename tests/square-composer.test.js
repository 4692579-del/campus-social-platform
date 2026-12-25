const test = require('node:test');
const assert = require('node:assert/strict');
const { composerFixture, user } = require('./helpers/square-composer-fixture');
const { glassStyle } = require('../miniprogram/utils/dock-transparency');
const input = value => ({ detail: { value } });
const option = key => ({ currentTarget: { dataset: { key } } });
const firstDraft = fixture => fixture.drafts.list('alice')[0];
const drainPublish = () => new Promise(resolve => setImmediate(resolve));
const panel = name => ({ currentTarget: { dataset: { panel: name } } });
const quote = { _id: 'p_' + 'b'.repeat(40), content: '原动态正文不会放进我的输入框', images: ['cloud://test.bucket/square-media/bob/source/image.jpg'], author: { nickname: '原作者' } };
test('发布面板保留所选影音顺序和视频封面，保存后以本人上传文件恢复草稿', async () => {
  const root = 'cloud://test.bucket/square-media/bob/source/';
  const items = [{ type: 'image', fileID: root + 'one.png' }, { type: 'video', fileID: root + 'two.mp4', poster: root + 'cover.jpg' }];
  const initialMedia = { items, ownerId: 'alice', sessionVersion: 0 };
  const f = composerFixture({ initialMedia });
  await f.attach();
  assert.equal(f.component.data.content, '');
  assert.equal(f.component.data.quotePostId, '');
  assert.equal(f.component.data.canPublish, true);
  assert.equal(f.component.data.canOptimize, false);
  assert.deepEqual(Array.from(f.component.data.images, image => image.sourceFileID), items.map(item => item.fileID));
  assert.equal(f.component.data.images[1].poster.sourceFileID, items[1].poster);
  assert.equal(f.storage.size, 0);
  await f.component.saveAndClose();
  const saved = firstDraft(f);
  assert.equal(saved.images.length, 2);
  assert.ok(saved.images.every(image => image.fileID.includes('/square-uploads/alice/') && !image.sourceFileID));
  assert.ok(saved.images[1].poster.fileID.includes('/square-uploads/alice/'));
  const restored = composerFixture({ storage: f.storage, draftId: saved.id });
  await restored.attach();
  assert.deepEqual(Array.from(restored.component.data.images, image => image.type), ['png', 'mp4']);
  const stale = composerFixture({ initialMedia: { ...initialMedia, sessionVersion: 9 } });
  await stale.attach();
  assert.equal(stale.component.data.images.length, 0);

  const publishing = composerFixture({ initialMedia });
  await publishing.attach();
  publishing.component.publish();
  await drainPublish();
  const submitted = publishing.calls[0].media;
  assert.deepEqual(Array.from(submitted, item => item.type), ['image', 'video']);
  assert.ok(submitted.every(item => item.fileID.includes('/square-uploads/alice/')));
  assert.ok(submitted[1].poster.includes('/square-uploads/alice/'));
});

test('退出确认在弹窗淡出后仅处理一次，切后台作废迟到的丢弃操作', async () => {
  const f = composerFixture(); await f.attach(); const c = f.component;
  const select = choice => c.selectExitAction({ currentTarget: { dataset: { choice } } });
  c.onInput(input('保留未保存内容')); c.cancel();
  select('continueEditing'); select('discardAndClose');
  assert.ok(c.data.exitConfirmClosing && c.data.exitConfirmVisible);
  assert.equal(f.delays.get(c._exitTimer), 404);
  f.flushClose();
  assert.ok(!c.data.exitConfirmVisible && c.data.editorFocused);
  c.cancel(); select('discardAndClose');
  const stale = f.timers.get(c._exitTimer);
  f.hide(); stale();
  assert.equal(c.data.content, '保留未保存内容');
  assert.ok(!c.data.closing);
  f.detach();
});

test('发布表情保留原生选区并插入标准字符，允许连续点选且提交原字符', async () => {
  const f = composerFixture({ getSelectedTextRange: ({ success }) => success({ start: 1, end: 3 }) });
  await f.attach(); const c = f.component;
  c.onInput({ detail: { value: '左😀右', cursor: 4 } });
  c.editorDidFocus(); c.toggleEmoji();
  const emoji = { currentTarget: { dataset: { emoji: '🎉' } } };
  c.chooseEmoji(emoji); c.chooseEmoji(emoji);
  assert.equal(c.data.content, '左🎉🎉右');
  assert.equal(c.data.editorCursor, 5);
  assert.equal(c.data.count, 4);
  assert.equal(c.data.editorFocusRequested, false);
  assert.equal(c.data.emojiOpen, true);
  await c.publish();
  assert.equal(c.data.emojiOpen, false);
  assert.equal(f.calls[0].content, '左🎉🎉右');
  f.detach();
});

test('发布 Emoji 达到上限时保留原正文，切换账号后旧面板不能插入', async () => {
  const f = composerFixture(); await f.attach(); const c = f.component;
  const emoji = { currentTarget: { dataset: { emoji: '😀' } } };
  c.onInput(input('字'.repeat(150))); c.toggleEmoji(); c.chooseEmoji(emoji);
  assert.equal(c.data.content, '字'.repeat(150));
  assert.equal(c.data.limitHintVisible, true);
  f.setUser({ ...user, _id: 'bob' }); c.chooseEmoji(emoji);
  assert.equal(c.data.content, '字'.repeat(150));
  f.hide(); assert.equal(c.data.emojiOpen, false);
  f.detach();
});

test('引用入口预填原卡片，支持仅引用发布，原帖文字和图片不进入本次正文与上传参数', async () => {
  const f = composerFixture({ initialQuote: quote, cachedQuote: quote, detail: async () => quote });
  await f.attach(); const c = f.component;
  assert.equal(c.data.quotePostId, quote._id); assert.equal(c.data.content, ''); assert.equal(c.data.images.length, 0);
  assert.equal(c.data.quote.content, quote.content); assert.equal(c.data.canPublish, true); assert.equal(c.data.canOptimize, false);
  assert.equal(f.storage.size, 0); await c.publish();
  assert.equal(f.calls[0].quotePostId, quote._id); assert.equal(f.calls[0].content, ''); assert.equal(f.calls[0].images, undefined);
  assert.equal(f.events.length, 0); f.flushClose(); assert.equal(f.events[0].name, 'close'); f.detach();
});
test('移除引用保留自己的文案图片与焦点，取消和草稿保存真实记录引用ID，不存原帖快照', async () => {
  const f = composerFixture({ initialQuote: quote, detail: async () => quote });
  await f.attach(); const c = f.component;
  c.cancel(); assert.equal(c.data.exitConfirmVisible, true);
  c.continueEditing(); c.onInput(input('自己的文案'));
  c.setData({ images: [{ key: 'mine', fileID: 'cloud://test.bucket/square-uploads/alice/mine.jpg', type: 'jpg' }] });
  c.removeQuote(); assert.equal(c.data.content, '自己的文案'); assert.equal(c.data.images.length, 1);
  assert.equal(c.data.quotePostId, ''); assert.equal(c.data.editorFocusRequested, true);
  await c.attachQuote(quote._id); await c.saveAndClose();
  const saved = firstDraft(f); assert.equal(saved.quotePostId, quote._id); assert.equal(saved.quote, undefined);
  const g = composerFixture({ storage: f.storage, draftId: saved.id, detail: async () => quote }); await g.attach();
  assert.equal(g.component.data.quotePostId, quote._id); assert.equal(g.component.data.content, '自己的文案');
  g.component.cancel(); assert.equal(g.component.data.exitConfirmVisible, false); f.detach(); g.detach();
});
test('迟到引用读取不能恢复已移除内容或覆盖新账号；读取失败保留草稿并可移除', async () => {
  let finish;
  const f = composerFixture({ initialQuote: quote, detail: () => new Promise(resolve => { finish = resolve; }) });
  const pending = f.attach(); f.component.removeQuote(); finish(quote); await pending;
  assert.equal(f.component.data.quotePostId, ''); assert.equal(f.component.data.canPublish, false); f.detach();
  const g = composerFixture({ initialQuote: quote, detail: () => new Promise(resolve => { finish = resolve; }) });
  const old = g.attach(); g.setUser({ ...user, _id: 'bob' }); g.show(); finish(quote); await old;
  assert.equal(g.component.data.user._id, 'bob'); assert.equal(g.component.data.quotePostId, ''); g.detach();
  const h = composerFixture({ initialQuote: quote, detail: async () => { throw Object.assign(new Error('原动态不可见'), { code: 'POST_NOT_FOUND' }); } });
  await h.attach(); h.component.onInput(input('保留自己的文案'));
  assert.equal(h.component.data.canPublish, false); assert.equal(h.component.data.quote.unavailable, true);
  h.component.removeQuote(); assert.equal(h.component.data.canPublish, true); assert.equal(h.component.data.content, '保留自己的文案'); h.detach();
});
test('本轮小萃只优化本人输入和本次附图，引用原文及配图不进入请求', async () => {
  const f = composerFixture({ initialQuote: quote, detail: async () => quote, optimize: (content, images) => {
    assert.equal(content, '自己的文案'); assert.equal(images.length, 0); return '润色后的本人文案';
  } });
  await f.attach(); f.component.onInput(input('自己的文案')); await f.component.optimizeContent();
  assert.equal(f.component.data.content, '润色后的本人文案'); assert.equal(f.component.data.quotePostId, quote._id); f.detach();
});
test('引用后台读取网络失败保留已有真实预览，不误报原帖已删除或清空正在输入的文案', async () => {
  const f = composerFixture({ initialQuote: quote, detail: async () => { throw new Error('网络失败'); } });
  await f.attach(); f.component.onInput(input('继续编辑'));
  assert.equal(f.component.data.quote.content, quote.content); assert.equal(f.component.data.quote.unavailable, undefined);
  assert.equal(f.component.data.quoteError, '网络失败'); assert.equal(f.component.data.canPublish, true); f.detach();
});

test('仅选图片即显示小萃入口，上传后请求图文生成，可恢复空文案且不自动存草稿或发布', async () => {
  const selected = [{ key: 'only-photo', path: '/photo.jpg', type: 'jpg' }];
  const f = composerFixture({ chooseImages: () => selected, optimize: (content, images) => {
    assert.equal(content, ''); assert.equal(images.length, 1);
    assert.equal(images[0], 'cloud://test.bucket/square-uploads/alice/only-photo.jpg');
    return '镜头里的一份好心情。';
  } });
  await f.attach(); const c = f.component;
  assert.equal(c.data.canOptimize, false); await c.choosePostImages();
  assert.equal(c.data.canOptimize, true); assert.deepEqual(Array.from(c.data.noticeOrder), ['optimize']);
  await c.optimizeContent();
  assert.equal(c.data.content, '镜头里的一份好心情。'); assert.equal(c.data.canUndoOptimization, true);
  assert.equal(c.data.images[0].key, 'only-photo'); assert.equal(f.calls.length, 0); assert.equal(f.storage.size, 0);
  c.undoOptimization(); assert.equal(c.data.content, ''); assert.equal(c.data.images.length, 1); assert.equal(c.data.canOptimize, true);
  c.removeImage({ currentTarget: { dataset: { index: 0 } } }); assert.equal(c.data.canOptimize, false);
  assert.deepEqual(Array.from(c.data.noticeOrder), []);
});

test('图文润色按原图顺序传入，修改图片后旧结果不回填，上传回调不写到换位图片', async () => {
  const selected = [{ key: 'first', path: '/one.jpg', type: 'jpg' }, { key: 'second', path: '/two.jpg', type: 'jpg' }];
  let finish, uploaded, complete;
  const f = composerFixture({ chooseImages: () => selected, uploadImages: (images, onUploaded) => {
    uploaded = onUploaded; return new Promise(resolve => { complete = () => resolve(images.map(image => `cloud://test.bucket/square-uploads/alice/${image.key}.jpg`)); });
  }, optimize: () => new Promise(resolve => { finish = resolve; }) });
  await f.attach(); const c = f.component; await c.choosePostImages(); c.onInput(input('原有文案'));
  const pending = c.optimizeContent();
  c.removeImage({ currentTarget: { dataset: { index: 0 } } });
  uploaded(0, 'cloud://test.bucket/square-uploads/alice/first.jpg');
  uploaded(1, 'cloud://test.bucket/square-uploads/alice/second.jpg');
  assert.equal(c.data.images.length, 1); assert.equal(c.data.images[0].fileID, 'cloud://test.bucket/square-uploads/alice/second.jpg');
  complete(); await pending; assert.equal(f.requests.filter(row => row && row.optimize).length, 0);
  const next = c.optimizeContent(); complete(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(Array.from(f.requests.at(-1).images), ['cloud://test.bucket/square-uploads/alice/second.jpg']);
  c.removeImage({ currentTarget: { dataset: { index: 0 } } });
  finish('不该回填的图文结果'); await next;
  assert.equal(c.data.content, '原有文案'); assert.equal(c.data.optimizing, false); assert.equal(c.data.canUndoOptimization, false);
});

test('图片上传失败保留当前原文及所选图片，不请求模型、不写草稿、不发布', async () => {
  const f = composerFixture({ chooseImages: () => [{ key: 'failed', path: '/p.jpg', type: 'jpg' }],
    uploadImages: async () => { throw new Error('图片上传失败'); } });
  await f.attach(); const c = f.component; await c.choosePostImages(); c.onInput(input('我的原文'));
  await c.optimizeContent();
  assert.equal(c.data.content, '我的原文'); assert.equal(c.data.images.length, 1);
  assert.equal(c.data.optimizeError, '图片上传失败'); assert.equal(c.data.optimizing, false);
  assert.equal(f.requests.filter(row => row && row.optimize).length, 0); assert.equal(f.storage.size, 0); assert.equal(f.calls.length, 0);
});

test('小萃问号只展示本次打开的一次说明，不请求模型或保存草稿，重新打开恢复', async () => {
  const storage = new Map(), f = composerFixture({ storage }); await f.attach(); const c = f.component;
  c.onInput(input('待发布正文')); c.editorDidFocus();
  const content = c.data.content, requestId = c._requestId;
  c.showOptimizeHelp(); assert.equal(c.data.optimizeHelpVisible, true); assert.equal(c.data.optimizeHelpUsed, true);
  assert.equal(c.data.content, content); assert.equal(c._requestId, requestId); assert.equal(c.data.editorFocused, true);
  assert.equal(f.requests.length, 0); assert.equal(f.calls.length, 0); assert.equal(storage.size, 0);
  c.closeOptimizeHelp(); assert.equal(c.data.optimizeHelpVisible, false);
  c.showOptimizeHelp(); assert.equal(c.data.optimizeHelpVisible, false);
  c.onInput(input('')); c.onInput(input('重新输入正文')); f.hide(); f.show();
  assert.equal(c.data.optimizeHelpUsed, true); assert.equal(c.data.optimizeHelpVisible, false); f.detach();
  const reopened = composerFixture({ storage }); await reopened.attach(); reopened.component.onInput(input('正文'));
  assert.equal(reopened.component.data.optimizeHelpUsed, false);
  await reopened.component.optimizeContent();
  assert.equal(reopened.component.data.optimizeHelpUsed, true); assert.equal(reopened.component.data.optimizeHelpVisible, false);
  assert.deepEqual(reopened.requests.filter(value => value && value.optimize), [{ optimize: '正文' }]);
  reopened.detach();
});

test('优化与声明按实际出现先后排序；隐藏再出现排到末尾，改字和切换声明种类不乱序', async () => {
  const f = composerFixture(); await f.attach(); const c = f.component;
  assert.deepEqual(Array.from(c.data.noticeOrder), []);
  c.onInput(input('先写正文')); c.selectDeclaration(option('ai'));
  assert.deepEqual(Array.from(c.data.noticeOrder), ['optimize', 'declaration']);
  c.onInput(input('继续写正文')); c.selectDeclaration(option('opinion'));
  assert.deepEqual(Array.from(c.data.noticeOrder), ['optimize', 'declaration']);
  c.onInput(input(''));
  assert.deepEqual(Array.from(c.data.noticeOrder), ['declaration']);
  c.onInput(input('后写正文'));
  assert.deepEqual(Array.from(c.data.noticeOrder), ['declaration', 'optimize']);
  assert.equal(c.data.declarationOptions[0].key, 'none');
  const requestId = c._requestId;
  c.selectDeclaration(option('opinion'));
  assert.equal(c.data.declaration, 'opinion'); assert.equal(c._requestId, requestId);
  c.selectDeclaration(option('none'));
  assert.equal(c.data.declaration, 'none');
  assert.deepEqual(Array.from(c.data.noticeOrder), ['optimize']);
  c.selectDeclaration(option('fiction'));
  assert.deepEqual(Array.from(c.data.noticeOrder), ['optimize', 'declaration']);
});

test('恢复原文入口出现及消失保留按钮顺序，切换账号重置顺序且草稿恢复不重复插入', async () => {
  const f = composerFixture({ optimize: async () => '优化正文' }); await f.attach(); const c = f.component;
  c.onInput(input('原文')); c.selectDeclaration(option('ai'));
  await c.optimizeContent();
  assert.equal(c.data.canUndoOptimization, true);
  assert.deepEqual(Array.from(c.data.noticeOrder), ['optimize', 'declaration']);
  c.undoOptimization();
  assert.equal(c.data.canUndoOptimization, false);
  assert.deepEqual(Array.from(c.data.noticeOrder), ['optimize', 'declaration']);
  f.setUser({ ...user, _id: 'bob' }); f.show();
  assert.deepEqual(Array.from(c.data.noticeOrder), []);
  c.selectDeclaration(option('opinion')); c.onInput(input('新账号正文'));
  assert.deepEqual(Array.from(c.data.noticeOrder), ['declaration', 'optimize']);
  const restored = composerFixture({ draftId: 'legacy', storage: new Map([['square.draft.alice', { content: '草稿正文', declaration: 'ai' }]]) });
  await restored.attach();
  assert.deepEqual(Array.from(restored.component.data.noticeOrder), ['declaration', 'optimize']);
  restored.component.setContent('草稿正文');
  assert.equal(restored.component.data.noticeOrder.length, 2);
});

test('正文优化在150字边界静默截断，含emoji空格符号，不触发上限气泡，可恢复原文且不自动保存发布', async () => {
  let finish;
  const f = composerFixture({ optimize: () => new Promise(resolve => { finish = resolve; }) }); await f.attach(); const c = f.component;
  c.onInput(input('')); assert.equal(c.data.canOptimize, false);
  c.onInput(input('字'.repeat(150))); assert.equal(c.data.limitHintVisible, true);
  const original = c.data.content, requestId = c._requestId;
  c.setData({ images: [{ key: 'keep-image', path: '/image.jpg' }], declaration: 'opinion' });
  const task = c.optimizeContent();
  assert.equal(c.data.optimizing, true); assert.equal(c.data.content, original); assert.equal(c.data.limitHintVisible, false);
  await c.optimizeContent(); assert.equal(f.requests.filter(row => row.optimize).length, 1);
  finish('😊 空格，\n'.repeat(40)); await task;
  assert.equal(c.data.optimizing, false); assert.equal(c.data.count, 150); assert.equal(c.data.remainingCount, 0);
  assert.equal(c.data.limitHintVisible, false); assert.equal(f.timers.size, 0); assert.equal(c.data.canPublish, true);
  assert.equal(c.data.images[0].key, 'keep-image'); assert.equal(c.data.declaration, 'opinion');
  assert.equal(f.storage.size, 0); assert.equal(f.calls.length, 0); assert.notEqual(c._requestId, requestId);
  assert.equal(c.data.canUndoOptimization, true);
  c.undoOptimization(); assert.equal(c.data.content, original); assert.equal(c.data.limitHintVisible, false);
  assert.equal(c.data.canUndoOptimization, false);
});

test('优化期间继续修改、退出、切换账号或卸载后，迟到结果不覆盖正文或草稿', async () => {
  for (const mode of ['edit', 'cancel', 'switch', 'detach', 'hide', 'publish', 'save']) {
    let finish;
    const f = composerFixture({ optimize: () => new Promise(resolve => { finish = resolve; }) }); await f.attach(); const c = f.component;
    c.onInput(input('原始正文')); const task = c.optimizeContent();
    if (mode === 'edit') { c.onInput(input('最新编辑')); c.onInput(input('原始正文')); }
    if (mode === 'cancel') c.cancel();
    if (mode === 'switch') { f.setUser({ ...user, _id: 'bob' }); f.show(); }
    if (mode === 'detach') f.detach();
    if (mode === 'hide') f.hide();
    if (mode === 'publish') await c.publish();
    if (mode === 'save') await c.saveAndClose();
    finish('不应覆盖的旧结果'); await task;
    assert.notEqual(c.data.content, '不应覆盖的旧结果', mode);
    assert.equal(c.data.limitHintVisible, false);
    if (mode === 'save') assert.equal(firstDraft(f).content, '原始正文');
    if (mode === 'publish') assert.equal(f.calls[0].content, '原始正文');
  }
});

test('优化失败保留原文和已保存草稿；恢复后继续编辑使旧的撤销入口失效', async () => {
  let failed = true;
  const storage = new Map([['square.draft.alice', { content: '已保存原文', requestId: 'old-draft-id' }]]);
  const f = composerFixture({ storage, draftId: 'legacy', optimize: async () => { if (failed) throw new Error('优化连接失败'); return '优化结果'; } }); await f.attach(); const c = f.component;
  await c.optimizeContent(); assert.equal(c.data.content, '已保存原文'); assert.equal(c.data.optimizeError, '优化连接失败');
  assert.equal(c.data.optimizing, false); assert.equal(c._requestId, 'old-draft-id');
  failed = false; await c.optimizeContent();
  assert.equal(c.data.content, '优化结果'); assert.equal(storage.get('square.draft.alice').content, '已保存原文');
  c.onInput(input('优化后又编辑')); assert.equal(c.data.canUndoOptimization, false);
  c.undoOptimization(); assert.equal(c.data.content, '优化后又编辑');
});

test('150字包含空格标点，剩余20字进入圆环警示，删除恢复，旧超长草稿保留但不能发布', async () => {
  const storage = new Map([['square.draft.alice', { content: '字'.repeat(50), requestId: 'ring-draft' }]]);
  const f = composerFixture({ storage, draftId: 'legacy' }); await f.attach(); const c = f.component;
  assert.equal(c.data.countProgress, 120); assert.equal(c.data.remainingCount, 100); assert.equal(c.data.countWarning, false);
  c.onInput(input('你 好，！')); assert.equal(c.data.count, 5); assert.equal(c.data.remainingCount, 145);
  c.onInput(input('😊'.repeat(75))); assert.equal(c.data.count, 75); assert.equal(c.data.countProgress, 180);
  c.onInput(input('字'.repeat(129))); assert.equal(c.data.remainingCount, 21); assert.equal(c.data.countWarning, false);
  c.onInput(input('字'.repeat(130))); assert.equal(c.data.remainingCount, 20); assert.equal(c.data.countWarning, true);
  c.onInput(input('字'.repeat(150))); assert.equal(c.data.remainingCount, 0); assert.equal(c.data.countProgress, 360); assert.equal(c.data.canPublish, true);
  c.onInput(input('字'.repeat(151))); assert.equal(c.data.remainingCount, 0); assert.equal(c.data.countProgress, 360); assert.equal(c.data.count, 150); assert.equal(c.data.canPublish, true);
  c.onInput(input('')); assert.equal(c.data.countProgress, 0); assert.equal(c.data.canPublish, false); assert.equal(c.data.remainingCount, 150); assert.equal(c.data.countWarning, false);
  assert.equal(f.calls.length, 0);
  const legacy = composerFixture({ draftId: 'legacy', storage: new Map([['square.draft.alice', { content: '旧'.repeat(250) }]]) }); await legacy.attach();
  assert.equal(legacy.component.data.content.length, 250); assert.equal(legacy.component.data.canPublish, false);
  assert.equal(legacy.component.data.remainingCount, 0);
  await legacy.component.publish(); assert.equal(legacy.calls.length, 0);
});

test('输入或粘贴最多录入150个字符并返回原生输入修正值，圆环气泡自动消失且删除后可继续输入', async () => {
  const f = composerFixture(); await f.attach(); const c = f.component;
  const prefix = '你 好，！😊'.repeat(25);
  assert.equal(Array.from(prefix).length, 150);
  assert.equal(c.onInput(input(prefix + '超出部分')), prefix);
  assert.equal(c.data.content, prefix); assert.equal(c.data.count, 150); assert.equal(c.data.remainingCount, 0);
  assert.equal(c.data.limitHintVisible, true); assert.equal(f.storage.size, 0);
  assert.deepEqual([...f.delays.values()], [2500]);
  const id = c._requestId;
  assert.equal(c.onInput(input(prefix + '再输入')), prefix); assert.equal(c._requestId, id);
  assert.equal(f.timers.size, 1);
  f.flushClose(); assert.equal(c.data.limitHintVisible, false); assert.equal(c.data.content, prefix);
  c.onInput(input('字'.repeat(149))); assert.equal(c.data.limitHintVisible, false);
  assert.equal(c.data.remainingCount, 1); c.onInput(input('字'.repeat(150)));
  assert.equal(c.data.limitHintVisible, true);
  f.hide(); assert.equal(c.data.limitHintVisible, false); assert.equal(f.timers.size, 0);
  f.show(); c.onInput(input('字'.repeat(151))); f.detach(); assert.equal(f.timers.size, 0);
});

test('面板首帧复用真实头像昵称与草稿，不请求登录；关闭动画结束后才通知来源页', async () => {
  const storage = new Map([['square.draft.alice', { content: '已存正文', requestId: 'draft-original' }]]);
  const f = composerFixture({ storage, draftId: 'legacy' }); const opening = f.attach();
  assert.equal(f.component.data.user.nickname, user.nickname);
  assert.equal(f.component.data.user.avatarFileID, user.avatarFileID);
  assert.equal(f.component.data.content, '已存正文'); assert.equal(f.requests.length, 0);
  await opening; f.component.saveAndClose();
  assert.equal(firstDraft(f).requestId, 'draft-original');
  assert.equal(f.component.data.closing, true); assert.equal(f.events.length, 0);
  assert.equal(f.toasts.at(-1), '已保存为草稿');
  f.component.saveAndClose(); assert.equal(f.timers.size, 1);
  f.flushClose(); assert.equal(f.events[0].name, 'close'); assert.equal(f.events[0].detail.published, false);
});

test('普通发布从空白开始，多个草稿独立保存，成功发布只移除正在编辑的草稿', async () => {
  const original = { content: '旧草稿', requestId: 'original-legacy' };
  const storage = new Map([['square.draft.alice', original]]);
  const f = composerFixture({ storage });
  await f.attach();
  assert.equal(f.component.data.content, '');
  f.component.onInput(input('另存的草稿'));
  await f.component.saveAndClose();
  const saved = firstDraft(f);
  assert.notEqual(saved.id, 'legacy');

  const normal = composerFixture({ storage });
  await normal.attach();
  normal.component.onInput(input('普通发布'));
  normal.component.publish();
  await drainPublish();
  assert.deepEqual(Array.from(normal.drafts.list('alice'), draft => draft.content), ['另存的草稿', '旧草稿']);

  let fail = true;
  const resumed = composerFixture({ storage, draftId: saved.id, publish() {
    if (fail) throw new Error('暂时无法发布');
    return { _id: 'p_' + 'c'.repeat(40) };
  } });
  await resumed.attach();
  assert.equal(resumed.component.data.content, saved.content);
  resumed.component.publish();
  await drainPublish();
  assert.equal(firstDraft(resumed).id, saved.id);
  assert.equal(resumed.queue.snapshot().status, 'error');
  fail = false;
  resumed.queue.retryCurrent();
  await drainPublish();
  assert.equal(resumed.drafts.get('alice', saved.id), undefined);
  assert.equal(firstDraft(resumed).id, 'legacy');
});

test('键盘抬升仅缩短面板底部，顶部安全留白稳定，关闭后迟到的键盘事件不抖动', async () => {
  const f = composerFixture(); await f.attach(); const c = f.component;
  assert.equal(c.data.sheetTop, 102); assert.equal(c.data.viewportHeight, 812);
  c.focusEditor(); assert.equal(c.data.editorFocused, false); c.editorDidFocus(); c.keyboard({ detail: { height: 340 } });
  assert.equal(c.data.editorFocused, true); assert.equal(c.data.viewportHeight - c.data.sheetTop - c.data.keyboardHeight, 370);
  c.onInput(input('保留内容')); c.openPanel(panel('options'));
  assert.equal(c.data.keyboardHeight, 0); assert.equal(c.data.editorFocused, false);
  c.closePanel(); f.flushClose(); assert.equal(c.data.content, '保留内容'); assert.equal(c.data.sheetTop, 102);
  c.cancel(); c.keyboard({ detail: { height: 340 } }); assert.equal(c.data.keyboardHeight, 0); assert.equal(c.data.closing, false);
  c.continueEditing(); c.keyboard({ detail: { height: 340 } }); assert.equal(c.data.keyboardHeight, 340);
});

test('Android 输入时窗口缩小与键盘事件先后顺序不同，也不重复扣除键盘高度', async () => {
  for (const resizeFirst of [true, false]) {
    const window = { windowHeight: 812, windowWidth: 375, statusBarHeight: 44 };
    const f = composerFixture({ window }); await f.attach(); const c = f.component;
    c.focusEditor(); window.windowHeight = 472;
    if (!resizeFirst) c.keyboard({ detail: { height: 340, duration: 0.28 } });
    c.measure();
    if (resizeFirst) c.keyboard({ detail: { height: 340, duration: 0.28 } });
    assert.equal(c.data.viewportHeight, 812);
    assert.equal(c.data.viewportHeight - c.data.sheetTop - c.data.keyboardHeight, 370);
    assert.equal(c.data.keyboardMotionMs, 280);

    c.blurEditor();
    c.keyboard({ detail: { height: 0, duration: 220 } });
    c.measure();
    assert.equal(c.data.keyboardMotionMs, 220);
    assert.equal(c.data.keyboardHeight, 0);
    assert.equal(c.data.viewportHeight, 812);
    assert.equal(c.data.editorFocusRequested, false);
    window.windowHeight = 812;
    c.measure();
    assert.equal(c.data.sheetTop, 102);
  }
});

test('动态设置的回复与查看范围独立选择且不传给云端，内容声明随真实发布提交', async () => {
  const f = composerFixture(); await f.attach(); const c = f.component;
  c.onInput(input('普通用户发布'));
  assert.equal(c.data.declaration, 'none'); assert.equal(c.data.settingsCustomized, false);
  c.openPanel(panel('settings')); assert.equal(c.data.panel, 'settings');
  c.openPanel(panel('options'));
  assert.equal(c.data.panel, 'settings'); assert.equal(c.data.settingsMenuClosing, true);
  c.openPanel(panel('declaration'));
  f.flushClose(); assert.equal(c.data.panel, 'options'); assert.equal(c.data.settingsMenuClosing, false);
  c.selectAudience(option('friends')); c.selectViewAudience(option('followers'));
  assert.deepEqual(Array.from(c.data.audiences, item => item.label), ['任何人', '我的萃友', '我的粉丝', '我的关注']);
  assert.equal(c.data.replyAudience, 'friends'); assert.equal(c.data.viewAudience, 'followers');
  c.selectViewAudience(option('invalid')); assert.equal(c.data.viewAudience, 'followers');
  await c.publish(); assert.equal(f.calls.length, 0);
  assert.equal(c.data.settingsCustomized, false);
  c.closePanel();
  assert.equal(c.data.panel, 'options'); assert.equal(c.data.settingsSheetClosing, true);
  assert.equal(c.data.settingsCustomized, false);
  c.selectAudience(option('anyone')); c.closePanel();
  assert.equal(c.data.replyAudience, 'friends');
  assert.deepEqual([...f.delays.values()], [260]);
  f.flushClose(); assert.equal(c.data.panel, ''); assert.equal(c.data.settingsSheetClosing, false);
  assert.equal(c.data.settingsCustomized, true);
  c.openPanel(panel('settings')); c.openPanel(panel('declaration')); f.flushClose();
  c.selectDeclaration(option('ai')); c.closePanel();
  assert.equal(c.data.panel, 'declaration'); assert.equal(c.data.settingsSheetClosing, true);
  f.flushClose();
  assert.equal(c.data.panel, '');
  assert.equal(c.data.replyAudience, 'friends'); assert.equal(c.data.viewAudience, 'followers');
  c.openPanel(panel('settings'));
  c.closePanel(); assert.equal(c.data.settingsMenuClosing, true);
  f.flushClose(); assert.equal(c.data.panel, '');
  assert.equal(c.data.declaration, 'ai'); assert.equal(f.calls.length, 0);
  c.openPanel(panel('options')); c.selectAudience(option('anyone')); c.selectViewAudience(option('anyone')); c.closePanel(); f.flushClose();
  assert.equal(c.data.settingsCustomized, true);
  c.openPanel(panel('declaration')); c.selectDeclaration(option('none')); c.closePanel(); f.flushClose();
  assert.equal(c.data.settingsCustomized, false);
  c.openPanel(panel('declaration')); c.selectDeclaration(option('ai')); c.closePanel(); f.flushClose();
  assert.equal(c.data.settingsCustomized, true);
  await c.publish();
  assert.deepEqual(Object.keys(f.calls[0]).sort(), ['content', 'declaration', 'id']); assert.equal(f.calls[0].content, '普通用户发布'); assert.equal(f.calls[0].declaration, 'ai');
  assert.equal(f.events.length, 0); f.flushClose(); assert.equal(f.events[0].name, 'close');
});

test('发布去向菜单收起键盘并保留正文，关闭或隐藏时退出菜单，不改变发布参数', async () => {
  const f = composerFixture(); await f.attach(); const c = f.component;
  f.storage.set('dockTransparency', 28);
  f.storage.set('dockBlur', 3);
  c.onInput(input('保留这段正文'));
  c.focusEditor(); c.keyboard({ detail: { height: 310 } });
  c.openPanel(panel('destination'));
  assert.equal(c.data.panel, 'destination');
  assert.equal(c.data.menuGlassStyle, glassStyle(70) + ' --dock-material-blur:3px;');
  assert.equal(c.data.keyboardHeight, 0);
  assert.equal(c.data.editorFocusRequested, false);
  assert.equal(c.data.editorReady, true);
  assert.equal(c.data.content, '保留这段正文');
  c.openPanel(panel('settings'));
  await c.publish();
  assert.equal(c.data.panel, 'destination');
  assert.equal(f.calls.length, 0);
  c.closePanel();
  assert.equal(c.data.settingsMenuClosing, true);
  f.flushClose(); assert.equal(c.data.panel, '');
  f.storage.set('dockTransparency', 74);
  f.storage.set('dockBlur', 12);
  c.openPanel(panel('settings'));
  assert.equal(c.data.menuGlassStyle, glassStyle(34) + ' --dock-material-blur:12px;');
  c.closePanel(); f.flushClose();
  c.openPanel(panel('destination'));
  assert.equal(c.data.menuGlassStyle, glassStyle(34) + ' --dock-material-blur:12px;');
  c.closePanel();
  f.hide(); f.flushClose(); f.show();
  assert.equal(c.data.panel, '');
  assert.equal(c.data.settingsMenuClosing, false);
  await c.publish();
  assert.deepEqual(Object.keys(f.calls[0]).sort(), ['content', 'id']);
  assert.equal(f.calls[0].content, '保留这段正文');
});

test('校园圈去向核验学校认证，分类单选，图片和草稿按板块隔离', async () => {
  const selections = [], vibrations = [];
  const photo = { key: 'photo', path: 'wxfile://photo', type: 'jpg', width: 960, height: 720 };
  const f = composerFixture({
    chooseImages: async (...args) => { selections.push(args); return [photo]; },
    vibrateShort: ({ type }) => vibrations.push(type),
  });
  const c = f.component;
  await f.attach();
  c.openPanel(panel('destination'));
  c.selectDestination(option('campus'));
  assert.equal(c.data.publishScope, 'square');
  assert.match(f.toasts.at(-1), /完成学校认证/);
  c.closePanel(); f.flushClose();

  const student = { ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school-a' };
  f.setUser(student);
  c.onInput(input('保留这段正文'));
  c.openPanel(panel('destination'));
  c.selectDestination(option('campus')); f.flushClose();
  assert.equal(c.data.publishScope, 'campus');
  assert.equal(c.data.campusSection, '');
  assert.equal(c.data.campusEditorLines, 1);
  assert.equal(c.data.content, '保留这段正文');
  assert.deepEqual(Array.from(c.data.campusSections, section => section.label),
    ['校园日常', '求助问答', '失物招领', '校园活动', '校园搭子', '吃瓜吐槽', '表白寻人']);
  await c.choosePostImages();
  assert.deepEqual(selections, [[9, true, 3]]);
  assert.equal(c.data.images[0], photo);
  assert.ok(c.data.mediaViewItems[0].widthRpx > 0);
  c.onCompactEditorLines({ detail: { lineCount: 3 } });
  assert.equal(c.data.campusEditorLines, 3);
  assert.equal(c.data.content, '保留这段正文');
  c.onCompactEditorLines({ detail: { lineCount: 9 } });
  assert.equal(c.data.campusEditorLines, 5);
  c.onCompactEditorLines({ detail: { lineCount: 1 } });
  assert.equal(c.data.campusEditorLines, 1);
  c.selectCampusSection(option('daily'));
  c.selectCampusSection(option('daily'));
  c.selectCampusSection(option('gossip'));
  assert.equal(c.data.campusSection, 'gossip');
  c.selectCampusSection(option('missed-connections'));
  c.selectCampusSection(option('invalid'));
  assert.equal(c.data.campusSection, 'missed-connections');
  assert.deepEqual(vibrations, []);
  assert.equal(c.data.canPublish, true);
  c.openPanel(panel('destination'));
  c.selectDestination(option('square')); f.flushClose();
  assert.equal(c.data.canPublish, true);
  assert.equal(c.data.images[0], photo);
  c.openPanel(panel('destination'));
  c.selectDestination(option('campus')); f.flushClose();
  assert.equal(c.data.campusSection, 'missed-connections');
  c.setCampusBusinessField({ currentTarget: { dataset: { field: 'type', value: 'looking' } } });
  await c.saveAndClose();
  assert.equal(f.calls.length, 0);
  assert.equal(f.drafts.list(user._id).length, 0);
  assert.equal(f.drafts.list(user._id, 'school-b').length, 0);
  const [draft] = f.drafts.list(user._id, 'school-a');
  assert.equal(draft.campusSection, 'missed-connections');
  assert.deepEqual(JSON.parse(JSON.stringify(draft.campusBusinessDraft)), {});
  assert.equal(draft.content, '保留这段正文');
  f.detach();

  const restored = composerFixture({ storage: f.storage, initialCampus: true, draftId: draft.id });
  restored.setUser(student);
  await restored.attach();
  assert.equal(restored.component.data.campusSection, 'missed-connections');
  assert.equal(restored.component.data.destinationLocked, true);
  restored.component.publish();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(restored.calls[0].destination)), { schoolId: 'school-a', category: 'missed-connections' });
  assert.equal(restored.drafts.list(user._id, 'school-a').length, 0);
  restored.detach();
});

test('从校园圈全部进入后，填写正文可点发布并提示必选分类，选定后才提交', async () => {
  const f = composerFixture({ initialCampus: true });
  f.setUser({ ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school-a' });
  await f.attach();
  const c = f.component;
  assert.equal(c.data.publishScope, 'campus');
  assert.equal(c.data.campusSection, '');
  assert.equal(c.data.canPublish, false);
  c.onInput(input('今天在校园里捡到一张卡'));
  assert.equal(c.data.canPublish, true);
  c.publish();
  assert.equal(f.toasts.at(-1), '请先选择校园动态分类');
  assert.equal(f.calls.length, 0);
  assert.equal(c.data.closing, false);
  c.selectCampusSection(option('lost-found'));
  c.publish();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].destination)), { schoolId: 'school-a', category: 'lost-found' });
  f.detach();
});

test('从作者菜单打开旧校园活动时，可以只补充时间并沿原编辑队列提交', async () => {
  const id = 'p_' + 'f'.repeat(40);
  const f = composerFixture({ initialEdit: { _id: id, scope: 'campus', campusSection: 'events',
    content: '旧动态原文', campusBusinessSetupRequired: true, campusBusinessSetupRequested: true } });
  f.setUser({ ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school-a' });
  await f.attach();
  const c = f.component;
  assert.equal(c.data.canPublish, false);
  for (const [field, value] of Object.entries({ startDate: '2026-12-15', startTime: '18:00', endDate: '2026-12-15', endTime: '20:00' })) {
    c.setCampusBusinessField({ currentTarget: { dataset: { field } }, detail: { value } });
  }
  assert.equal(c.data.canPublish, true);
  c.publish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.calls[0].editingId, id);
  assert.equal(f.calls[0].content, '旧动态原文');
  assert.equal(f.calls[0].business.startsAt, Date.parse('2026-12-15T10:00:00Z'));
  assert.equal(f.calls[0].business.endsAt, Date.parse('2026-12-15T12:00:00Z'));
  f.detach();
});

test('发布校园活动需要有效的北京时间起止时间', async () => {
  const f = composerFixture({ initialCampus: true });
  f.setUser({ ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school-a' });
  await f.attach();
  const c = f.component;
  c.onInput(input('校园摄影活动'));
  c.selectCampusSection(option('events'));
  c.publish();
  assert.equal(f.toasts.at(-1), '请选择有效的活动起止时间');
  for (const [field, value] of Object.entries({ startDate: '2026-12-15', startTime: '18:00', endDate: '2026-12-15', endTime: '20:00' })) {
    c.setCampusBusinessField({ currentTarget: { dataset: { field } }, detail: { value } });
  }
  c.publish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.calls[0].destination.business.startsAt, Date.parse('2026-12-15T10:00:00Z'));
  assert.equal(f.calls[0].destination.business.endsAt, Date.parse('2026-12-15T12:00:00Z'));
  f.detach();
});

test('从校园圈新建时可来回切换去向，发布采用最后选择的板块', async () => {
  const student = { ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school-a' };
  for (const target of ['square', 'campus']) {
    const photo = { key: 'photo', path: 'wxfile://photo', type: 'jpg' };
    const f = composerFixture({ initialCampus: true, chooseImages: async () => [photo] });
    f.setUser(student);
    await f.attach();
    const c = f.component;
    assert.equal(c.data.publishScope, 'campus');
    assert.equal(c.data.destinationLocked, false);
    c.onInput(input('保留正文和图片'));
    await c.choosePostImages();
    c.selectCampusSection(option('daily'));
    c.openPanel(panel('destination'));
    assert.equal(c.data.panel, 'destination');
    c.selectDestination(option('square'));
    f.flushClose();
    assert.equal(c.data.publishScope, 'square');
    if (target === 'campus') {
      c.openPanel(panel('destination'));
      c.selectDestination(option('campus'));
      f.flushClose();
      assert.equal(c.data.publishScope, 'campus');
      assert.equal(c.data.campusSection, 'daily');
    }
    c.publish();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].content, '保留正文和图片');
    assert.equal(f.calls[0].images.length, 1);
    if (target === 'campus') {
      assert.deepEqual({ ...f.calls[0].destination }, { schoolId: 'school-a', category: 'daily' });
    } else assert.equal(f.calls[0].destination, undefined);
    f.detach();
  }
});

test('通过校园动态引用开场时仍按来源限制发帖去向', async () => {
  const quote = { _id: 'p_' + 'c'.repeat(40), scope: 'campus', campusSection: 'daily', content: '仅同校可见' };
  const f = composerFixture({ initialQuote: quote, detail: async () => quote });
  f.setUser({ ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school-a' });
  await f.attach();
  const c = f.component;
  c.openPanel(panel('destination'));
  assert.equal(c.data.panel, '');
  assert.equal(c.data.destinationLocked, true);
  assert.equal(c.data.publishScope, 'campus');
  f.detach();
});

test('编辑广场或校园动态时保留原发布去向并禁用去向菜单', async () => {
  for (const scope of ['square', 'campus']) {
    const f = composerFixture();
    f.setUser({ ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school-a' });
    Object.assign(f.component.data, {
      initialEdit: { _id: 'p_' + 'e'.repeat(40), scope, campusSection: 'daily', content: '原动态' },
      editOwnerId: user._id,
    });
    await f.attach();
    assert.equal(f.component.data.publishScope, scope);
    assert.equal(f.component.data.destinationLocked, true);
    f.component.openPanel(panel('destination'));
    assert.equal(f.component.data.panel, '');
    f.detach();
  }
});

test('发布分类按实测位置居中并限制两端，重复点击保留活动草稿，隐藏后忽略迟到测量', async () => {
  const f = composerFixture();
  f.setUser({ ...user, role: 'student', certificationStatus: 'approved', schoolId: 'school-a' });
  await f.attach();
  const c = f.component;
  let measured;
  c.createSelectorQuery = () => ({
    select() { return this; }, selectAll() { return this; }, boundingClientRect() { return this; },
    exec(callback) { measured = callback; },
  });
  c.openPanel(panel('destination'));
  c.selectDestination(option('campus'));
  f.flushClose();
  const layout = width => [{ width }, { width: 700, left: -72 },
    c.data.campusSections.map((_, i) => ({ width: 90, left: i * 100 - 72 }))];
  measured(layout(380));
  assert.equal(c.data.campusStrip.left, 0);
  c.selectCampusSection(option('help'));
  assert.equal(c.data.campusStrip.left, 0);
  c.selectCampusSection(option('events'));
  assert.equal(c.data.campusStrip.left, 155);
  assert.equal(c.data.campusStrip.selected, true);
  c.setCampusBusinessField({ currentTarget: { dataset: { field: 'startDate' } }, detail: { value: '2027-01-01' } });
  const id = c.data.campusStrip.id, request = c._requestId;
  c.selectCampusSection(option('events'));
  assert.equal(c.data.campusStrip.id, id + 1);
  assert.equal(c._requestId, request);
  assert.equal(c.data.campusBusinessDraft.startDate, '2027-01-01');
  c.selectCampusSection(option('gossip'));
  assert.equal(c.data.campusStrip.left, 320);
  c.selectCampusSection(option('missed-connections'));
  assert.equal(c.data.campusStrip.left, 320);
  c.measureCampusOptions();
  measured(layout(750));
  assert.equal(c.data.campusStrip.max, 0);
  assert.equal(c.data.campusStrip.left, 0);
  c.measureCampusOptions();
  f.hide();
  measured(layout(380));
  assert.equal(c.data.campusStrip.max, 0);
  f.detach();
});

test('发布分类沿用校园圈视图层缓动，仅在还有内容的一侧渐隐', () => {
  const ctx = { module: { exports: {} }, getDate: () => new Date(0) };
  require('./helpers/vm-source').runSource('miniprogram/utils/category-motion.wxs', ctx);
  const classes = new Set(), state = {};
  const edges = { addClass: key => classes.add(key), removeClass: key => classes.delete(key) };
  const owner = { getState: () => state, selectComponent: key => key === '.compose-campus-viewport' ? edges : { setStyle() {} } };
  const slide = left => ctx.module.exports.sync({ min: 0, max: 200, edges: true, left, selected: true }, null, owner);
  slide(0);
  assert.deepEqual([...classes], ['can-scroll-right']);
  slide(100);
  assert.equal(classes.size, 2);
  slide(200);
  assert.deepEqual([...classes], ['can-scroll-left']);
});

test('内容声明随文字和图片草稿恢复，修改声明会提示未保存并使用新的提交标识', async () => {
  const fileID = 'cloud://test.bucket/square-uploads/alice/one.jpg';
  const storage = new Map([['square.draft.alice', { content: '已有正文', declaration: 'opinion', requestId: 'saved-declaration-001', images: [{ key: 'one', fileID, type: 'jpg' }] }]]);
  const f = composerFixture({ storage, draftId: 'legacy' }); await f.attach(); const c = f.component;
  assert.equal(c.data.declaration, 'opinion'); assert.equal(c.data.settingsCustomized, true);
  c.selectDeclaration(option('ai')); assert.notEqual(c._requestId, 'saved-declaration-001');
  c.cancel(); assert.equal(c.data.exitConfirmVisible, true); await c.saveAndClose();
  assert.equal(firstDraft(f).declaration, 'ai');
  const reopened = composerFixture({ storage, draftId: 'legacy' }); await reopened.attach();
  assert.equal(reopened.component.data.declaration, 'ai'); assert.equal(reopened.component.data.images.length, 1);
  reopened.component.publish(); await drainPublish(); assert.equal(reopened.calls[0].declaration, 'ai');
  assert.equal(reopened.calls[0].content, '已有正文'); assert.equal(reopened.calls[0].images[0], fileID);
  const legacy = composerFixture({ draftId: 'legacy', storage: new Map([['square.draft.alice', { content: '旧草稿' }]]) }); await legacy.attach();
  assert.equal(legacy.component.data.declaration, 'none');
  legacy.component.selectDeclaration(option('invalid')); assert.equal(legacy.component.data.declaration, 'none');
});

test('存储失败不提示草稿成功、不收起面板，空草稿不会假装保存成功', async () => {
  const f = composerFixture({ failStorage: true }); await f.attach();
  f.component.onInput(input('不能丢失的文字')); f.component.saveAndClose();
  assert.equal(f.component.data.error, '草稿保存失败，请稍后重试'); assert.equal(f.component.data.closing, false);
  assert.equal(f.toasts.length, 0); assert.equal(f.timers.size, 0);
  f.component.cancel(); assert.equal(f.component.data.closing, false);
  const empty = composerFixture(); await empty.attach(); empty.component.saveAndClose();
  assert.equal(empty.toasts.at(-1), '请先写点内容或选择图片、视频'); assert.equal(empty.component.data.closing, false);
});

test('后台恢复不覆盖输入也不自动保存，新账号不继承未保存内容，迟到发布不关闭新账号', async () => {
  let finish;
  const f = composerFixture({ publish: () => new Promise(resolve => { finish = resolve; }) }); await f.attach();
  const c = f.component;
  c.onInput(input('账号甲的草稿')); c.selectAudience(option('followers')); c.selectViewAudience(option('friends'));
  f.hide(); f.show(); assert.equal(c.data.content, '账号甲的草稿');
  const pending = c.publish();
  f.setUser({ ...user, _id: 'bob', nickname: '账号乙' }); f.show();
  assert.equal(c.data.user._id, 'bob'); assert.equal(c.data.content, ''); assert.equal(c.data.replyAudience, 'anyone'); assert.equal(c.data.viewAudience, 'anyone');
  finish({}); await pending;
  assert.equal(f.toasts.length, 0); assert.equal(f.storage.has('square.draft.alice'), false);
  f.flushClose(); assert.equal(f.events[0].detail.published, false);
});

test('组件卸载后取消关闭定时器和迟到请求，不自动保存未确认内容', async () => {
  let finish;
  const f = composerFixture({ publish: () => new Promise(resolve => { finish = resolve; }) }); await f.attach();
  f.component.onInput(input('后台发送')); const pending = f.component.publish(); f.detach();
  finish({}); await pending; assert.equal(f.events.length, 0); assert.equal(f.toasts.length, 0);
  assert.equal(f.storage.size, 0);
  const closing = composerFixture(); await closing.attach(); closing.component.cancel(); closing.detach(); closing.flushClose();
  assert.equal(closing.events.length, 0);
});

test('未保存内容取消弹出三选项，阻止编辑和发布，继续编辑后原文仍在且不自动保存', async () => {
  const f = composerFixture(); await f.attach(); const c = f.component;
  c.onInput(input('未保存内容')); c.cancel();
  assert.equal(c.data.exitConfirmVisible, true); assert.equal(c.data.closing, false);
  assert.equal(f.events.length, 0); assert.equal(f.storage.size, 0);
  assert.equal(f.timers.size, 0);
  c.onInput(input('迟到输入')); await c.publish(); c.focusEditor();
  assert.equal(c.data.editorFocused, false); assert.equal(f.calls.length, 0);
  assert.equal(f.events.length, 0); assert.equal(c.data.content, '未保存内容');
  c.continueEditing(); assert.equal(c.data.exitConfirmVisible, false); assert.equal(c.data.editorFocused, true);
  c.onInput(input('继续编辑')); assert.equal(c.data.content, '继续编辑');
});

test('反复取消不重复创建弹窗，选择保存为草稿后保存并关闭', async () => {
  const f = composerFixture(); await f.attach(); const c = f.component;
  c.onInput(input('需要保存')); c.cancel(); c.cancel();
  assert.equal(f.timers.size, 0); assert.equal(c.data.closing, false);
  c.saveAndClose(); assert.equal(c.data.exitConfirmVisible, false);
  assert.equal(firstDraft(f).content, '需要保存');
  assert.deepEqual([...f.delays.values()], [260]); f.flushClose(); assert.equal(f.events.length, 1);
});

test('清空内容后取消同时删除本账号草稿，关闭与卸载后再打开仍为空', async () => {
  const original = { content: '之前明确保存的版本', requestId: 'saved-before' };
  const storage = new Map([['square.draft.alice', original]]);
  const f = composerFixture({ storage, draftId: 'legacy' }); await f.attach(); const c = f.component;
  c.onInput(input('未保存的新版本')); c.cancel(); assert.equal(c.data.exitConfirmVisible, true);
  c.continueEditing(); c.onInput(input('')); c.cancel(); assert.equal(c.data.closing, true); assert.equal(c.data.exitConfirmVisible, false);
  f.flushClose(); f.detach(); assert.equal(storage.has('square.draft.alice'), false);
  const reopened = composerFixture({ storage }); await reopened.attach();
  assert.equal(reopened.component.data.content, '');
  reopened.component.cancel(); assert.equal(reopened.component.data.closing, true);
  const empty = composerFixture(); await empty.attach(); empty.component.cancel();
  assert.equal(empty.component.data.closing, true);
});

test('未修改的已存草稿可以保留，清空退出不会删除其他账号的草稿', async () => {
  const alice = { content: '甲的草稿', requestId: 'alice-draft' };
  const bob = { content: '乙的草稿', requestId: 'bob-draft' };
  const storage = new Map([['square.draft.alice', alice], ['square.draft.bob', bob]]);
  const saved = composerFixture({ storage, draftId: 'legacy' }); await saved.attach(); saved.component.cancel(); saved.flushClose(); saved.detach();
  assert.equal(storage.get('square.draft.alice'), alice);
  const f = composerFixture({ storage, draftId: 'legacy' }); await f.attach(); f.component.onInput(input('')); f.component.cancel();
  f.flushClose(); f.detach(); assert.equal(storage.has('square.draft.alice'), false);
  assert.equal(storage.get('square.draft.bob'), bob);
  const switched = composerFixture({ draftId: 'legacy', storage: new Map([['square.draft.alice', alice], ['square.draft.bob', bob]]) }); await switched.attach();
  switched.component.onInput(input('')); switched.setUser({ ...user, _id: 'bob' }); switched.component.cancel();
  assert.equal(switched.storage.get('square.draft.bob'), bob);
  assert.equal(switched.storage.get('square.draft.alice'), alice);
});

test('清除草稿失败时保留发布面板并提示错误，不能假装已经清空退出', async () => {
  const storage = new Map([['square.draft.alice', { content: '旧内容', requestId: 'old-draft' }]]);
  const f = composerFixture({ storage, draftId: 'legacy', failRemoveStorage: true }); await f.attach();
  f.component.onInput(input('')); f.component.cancel();
  assert.equal(f.component.data.closing, false);
  assert.equal(f.component.data.error, '草稿清除失败，请稍后重试');
  assert.equal(f.events.length, 0); assert.equal(f.timers.size, 0);
});

test('退出确认卸载后不能继续编辑、保存或触发退出通知', async () => {
  const f = composerFixture(); await f.attach(); f.component.onInput(input('仍在编辑')); f.component.cancel();
  assert.equal(f.timers.size, 0); f.detach(); const c = f.component;
  c.continueEditing(); c.discardAndClose(); await c.saveAndClose(); f.flushClose();
  assert.equal(f.events.length, 0); assert.equal(f.storage.size, 0);
});

test('选择不保存删除当前文字和图片草稿，重新打开为空，其他账号草稿保留', async () => {
  const fileID = 'cloud://test.bucket/square-uploads/alice/one.jpg';
  const storage = new Map([
    ['square.draft.alice', { content: '已存版本', images: [{ key: 'one', fileID, type: 'jpg' }] }],
    ['square.draft.bob', { content: '乙的草稿' }],
  ]);
  const f = composerFixture({ storage, draftId: 'legacy' }); await f.attach(); const c = f.component;
  c.onInput(input('未保存的新版本')); c.cancel(); c.discardAndClose();
  assert.equal(storage.has('square.draft.alice'), false); assert.equal(storage.get('square.draft.bob').content, '乙的草稿');
  assert.equal(c.data.content, ''); assert.equal(c.data.images.length, 0); assert.equal(c.data.closing, true);
  await Promise.resolve();
  assert.deepEqual(Array.from(f.requests.find(value => value.discard).discard), [fileID]);
  f.flushClose(); assert.equal(f.events.filter(event => event.name === 'close').length, 1);
  const reopened = composerFixture({ storage }); await reopened.attach();
  assert.equal(reopened.component.data.content, ''); assert.equal(reopened.component.data.images.length, 0);
});

test('弹窗保存或丢弃失败保留内容并可继续编辑，不能假装退出成功', async () => {
  for (const failure of ['save', 'discard']) {
    const storage = new Map([['square.draft.alice', { content: '之前保存的正文' }]]);
    const f = composerFixture({ storage, draftId: 'legacy', failStorage: failure === 'save', failRemoveStorage: failure === 'discard' }); await f.attach();
    const c = f.component; c.onInput(input('保留的正文')); c.cancel();
    if (failure === 'save') await c.saveAndClose(); else c.discardAndClose();
    assert.equal(c.data.exitConfirmVisible, true); assert.equal(c.data.closing, false);
    assert.equal(c.data.content, '保留的正文'); assert.ok(c.data.error); assert.equal(f.toasts.length, 0);
    c.continueEditing(); assert.equal(c.data.exitConfirmVisible, false); assert.equal(c.data.content, '保留的正文');
  }
});

test('弹窗保存图片期间不能丢弃或重复保存，切换账号后不保存旧账号内容或关闭新面板', async () => {
  let finish;
  const f = composerFixture({ uploadImages: () => new Promise(resolve => { finish = resolve; }) }); await f.attach();
  const c = f.component;
  c.setData({ images: [{ key: 'one', path: '/tmp/one.jpg', fileID: '', type: 'jpg' }] });
  c.onInput(input('甲的图文')); c.cancel(); const saving = c.saveAndClose();
  c.discardAndClose(); c.continueEditing(); await c.saveAndClose();
  assert.equal(c.data.exitConfirmVisible, true); assert.equal(c.data.content, '甲的图文'); assert.equal(c.data.closing, false);
  f.setUser({ ...user, _id: 'bob' }); f.show();
  finish([]); await saving;
  assert.equal(c.data.exitConfirmVisible, false); assert.equal(c.data.content, ''); assert.equal(c.data.user._id, 'bob');
  assert.equal(f.storage.size, 0); assert.equal(c.data.closing, false); assert.equal(f.toasts.length, 0);
});

test('同一账号登录失效后重新登录，保留当前未保存正文且不覆盖已有草稿', async () => {
  const original = { content: '已存版本', requestId: 'saved-before-login' };
  const storage = new Map([['square.draft.alice', original]]);
  const f = composerFixture({ storage }); await f.attach();
  f.component.onInput(input('重新登录也不能丢失的编辑内容'));
  f.setUser(null); f.component.requestLogin();
  f.setUser({ ...user }); f.show();
  assert.equal(f.component.data.content, '重新登录也不能丢失的编辑内容');
  assert.equal(storage.get('square.draft.alice'), original);
  f.component.cancel(); assert.equal(f.component.data.exitConfirmVisible, true);
});

test('游客入口按需提示登录，未认证账号登录后可输入，附件与预览均不调用业务接口', async () => {
  const f = composerFixture({ guest: true }); await f.attach();
  assert.equal(f.component.data.user, null);
  assert.ok(f.requests.includes('/pages/login/index'));
  f.setUser({ ...user }); f.show();
  assert.equal(f.component.data.user.certificationStatus, 'unverified');
  f.component.onInput(input('无需学校认证的内容')); assert.equal(f.component.data.canPublish, true);
  assert.equal(f.calls.length, 0);
});

test('账号已变更时点击发布，打开空白编辑器且保留双方草稿', async () => {
  const storage = new Map([['square.draft.bob', { content: '乙的草稿', requestId: 'bob-draft' }]]);
  const f = composerFixture({ storage }); await f.attach();
  f.component.onInput(input('甲的正文'));
  f.setUser({ ...user, _id: 'bob' }); await f.component.publish();
  assert.equal(f.calls.length, 0); assert.equal(f.component.data.user._id, 'bob');
  assert.equal(f.component.data.content, '');
  assert.equal(storage.get('square.draft.bob').content, '乙的草稿');
});

const chosenImage = key => ({ key, path: `/tmp/${key}.jpg`, fileID: '', type: 'jpg' });
test('三条视频草稿重开后可再加六张图，封面不占用媒体名额', async () => {
  const videos = Array.from({ length: 3 }, (_, i) => ({
    key: `clip${i}`, path: `/tmp/clip${i}.mp4`, type: 'mp4', poster: chosenImage(`cover${i}`),
  }));
  const draft = composerFixture({ chooseImages: async (count, mixed, videosLeft) => {
    assert.equal(count, 9); assert.equal(mixed, true); assert.equal(videosLeft, 3);
    return videos;
  } });
  await draft.attach(); await draft.component.choosePostImages();
  assert.equal(draft.component.data.canPublish, true); assert.equal(draft.component.data.canOptimize, false);
  await draft.component.saveAndClose();
  const reopened = composerFixture({ storage: draft.storage, draftId: firstDraft(draft).id, chooseImages: async (count, mixed, videosLeft) => {
    assert.equal(count, 6); assert.equal(mixed, true); assert.equal(videosLeft, 0);
    return Array.from({ length: count }, (_, i) => chosenImage(`photo${i}`));
  } });
  await reopened.attach(); await reopened.component.choosePostImages(); reopened.component.publish(); await drainPublish();
  const published = reopened.calls[0];
  assert.equal(published.images, undefined); assert.equal(published.media.length, 9);
  assert.deepEqual(Array.from(published.media, item => item.type), [...Array(3).fill('video'), ...Array(6).fill('image')]);
  assert.match(published.media[0].fileID, /\/clip0\.mp4$/);
  assert.match(published.media[2].poster, /\/cover2\.jpg$/);
});
test('图片可以独立发布、限制九张；取消原生选图保留文字，移除最后一图恢复不可发布', async () => {
  const remaining = [];
  const f = composerFixture({ chooseImages: async count => { remaining.push(count); return Array.from({ length: count }, (_, i) => chosenImage('image' + i)); } });
  await f.attach(); await f.component.choosePostImages();
  assert.equal(f.component.data.images.length, 9); assert.equal(f.component.data.canPublish, true); assert.equal(remaining[0], 9);
  await f.component.choosePostImages(); assert.equal(remaining.length, 1);
  f.component.publish(); await drainPublish(); assert.equal(f.calls[0].content, ''); assert.equal(f.calls[0].images.length, 9);
  assert.equal(f.component.data.closing, true); assert.equal(f.storage.size, 0);
  const empty = composerFixture({ chooseImages: async () => [chosenImage('one')] }); await empty.attach(); await empty.component.choosePostImages();
  empty.component.removeImage({ currentTarget: { dataset: { index: 0 } } }); assert.equal(empty.component.data.canPublish, false);
  const cancelled = composerFixture({ chooseImages: async () => { throw { errMsg: 'chooseMedia:fail cancel' }; } });
  await cancelled.attach(); cancelled.component.onInput(input('保留')); await cancelled.component.choosePostImages();
  assert.equal(cancelled.component.data.content, '保留'); assert.equal(cancelled.component.data.error, '');
});

test('图片草稿只在明确保存后持久化云文件，重新打开可恢复；清空图片取消后不再出现', async () => {
  const f = composerFixture({ chooseImages: async () => [chosenImage('one')] }); await f.attach(); await f.component.choosePostImages();
  assert.equal(f.storage.size, 0); f.component.cancel(); assert.equal(f.component.data.exitConfirmVisible, true);
  await f.component.saveAndClose();
  const draft = firstDraft(f); assert.equal(draft.images.length, 1);
  assert.match(draft.images[0].fileID, /square-uploads\/alice\/one.jpg$/); assert.equal(draft.images[0].path, undefined);
  const reopened = composerFixture({ storage: f.storage, draftId: draft.id }); await reopened.attach();
  assert.equal(reopened.component.data.images[0].fileID, draft.images[0].fileID); assert.equal(reopened.component.data.canPublish, true);
  reopened.component.removeImage({ currentTarget: { dataset: { index: 0 } } }); reopened.component.cancel();
  assert.equal(f.storage.size, 0);
  const cleared = composerFixture({ storage: f.storage }); await cleared.attach(); assert.equal(cleared.component.data.images.length, 0);
});

test('图片上传失败保留文字及完成的上传，重试沿用提交标识；账号切换不恢复旧图', async () => {
  let first = true;
  const f = composerFixture({ chooseImages: async () => [chosenImage('one'), chosenImage('two')], uploadImages: async (images, uploaded) => {
    if (first) {
      uploaded(0, 'cloud://test.bucket/square-uploads/alice/one.jpg');
      first = false;
      throw new Error('图片上传失败');
    }
    assert.deepEqual(Array.from(images, image => image.key), ['two']);
    const second = 'cloud://test.bucket/square-uploads/alice/two.jpg';
    uploaded(0, second);
    return [second];
  } });
  await f.attach(); f.component.onInput(input('保留图文')); await f.component.choosePostImages();
  f.component.publish(); const id = f.component._requestId; await drainPublish();
  assert.equal(f.calls.length, 0); assert.equal(f.component.data.content, '保留图文'); assert.equal(f.component.data.images.length, 2);
  assert.equal(f.queue.snapshot().status, 'error'); f.queue.retryCurrent(); await drainPublish(); assert.equal(f.calls[0].id, id);
  const changed = composerFixture({ storage: f.storage }); await changed.attach();
  changed.component.setData({ images: [chosenImage('private')] }); changed.setUser({ ...user, _id: 'bob' }); changed.show();
  assert.equal(changed.component.data.images.length, 0);
});

test('选图成功、取消及大图预览返回都请求恢复来源页导航状态，卸载后的回调不干扰新页面', async () => {
  for (const cancel of [false, true]) {
    const f = composerFixture({ chooseImages: async () => { if (cancel) throw { errMsg: 'chooseMedia:fail cancel' }; return [chosenImage('one')]; } });
    await f.attach(); await f.component.choosePostImages();
    assert.equal(f.events.filter(event => event.name === 'resumenavigation').length, 1);
    assert.equal(f.component.data.choosingImages, false);
    assert.equal(f.component.data.closing, false);
    if (!cancel) {
      await f.component.previewSelectedImage({ currentTarget: { dataset: { index: 0 } } });
      assert.equal(f.events.filter(event => event.name === 'resumenavigation').length, 2);
    }
  }
  let finish;
  const gone = composerFixture({ chooseImages: () => new Promise(resolve => { finish = resolve; }) });
  await gone.attach(); const pending = gone.component.choosePostImages(); gone.detach(); finish([chosenImage('late')]); await pending;
  assert.equal(gone.events.length, 0);
});


test('快速润色满5秒后才替换正文，等待期间编辑或卸载会取消展示且释放计时器', async () => {
  const f = composerFixture({ manualOptimizationDelay: true }); await f.attach(); const c = f.component;
  c.onInput(input('原文')); const task = c.optimizeContent(); await new Promise(r => setImmediate(r));
  assert.equal(c.data.optimizing, true); assert.equal(c.data.content, '原文');
  const delay = [...f.delays.values()][0]; assert.ok(delay > 4900 && delay <= 5000);
  f.flushClose(); await task; assert.equal(c.data.content, '优化后的内容'); assert.equal(c.data.optimizing, false);
  for (const cancel of ['edit', 'hide', 'detach']) {
    const other = composerFixture({ manualOptimizationDelay: true }); await other.attach(); other.component.onInput(input('原文'));
    const request = other.component.optimizeContent(); await new Promise(r => setImmediate(r));
    if (cancel === 'edit') other.component.onInput(input('新文')); else if (cancel === 'hide') other.hide(); else other.detach();
    await request; assert.equal(other.timers.size, 0); assert.notEqual(other.component.data.content, '优化后的内容');
  }
});

test('第五行、连续回车及长正文不再改写原生输入框尺寸或主动抢焦点', async () => {
  const f = composerFixture(); await f.attach(); const c = f.component;
  c.editorDidFocus(); c.keyboard({ detail: { height: 320 } });
  assert.equal(c.data.editorFocused, true); assert.equal(c.data.editorFocusRequested, false);
  const writes = []; const update = c.setData;
  c.setData = function(value) { writes.push(value); update.call(this, value); };
  for (const value of ['一\n二\n三\n四', '一\n二\n三\n四\n五', '\n'.repeat(5), '\n'.repeat(20), '正文'.repeat(70)]) {
    c.onInput(input(value)); c.editorDidFocus(); c.keyboard({ detail: { height: 320 } });
    assert.equal(c.data.content, value); assert.equal(c.data.keyboardHeight, 320);
  }
  for (const value of writes) assert.ok(!Object.keys(value).some(key => ['editorHeight', 'editorFocusRequested', 'editorFocused', 'sheetTop', 'viewportHeight', 'keyboardHeight'].includes(key)));
  c.blurEditor(); assert.equal(c.data.editorFocusRequested, false);
  c.focusEditor(); assert.equal(c.data.editorFocusRequested, true);
  c.openPanel(panel('options')); assert.equal(c.data.editorFocusRequested, false);
});

test('发布textarea没有纵向滚动祖先、手势拦截祖先和行高回写，动画结束不保留transform', () => {
  const fs = require('fs'), markup = fs.readFileSync('miniprogram/components/square-composer/index.wxml', 'utf8');
  const stack = []; let ancestors;
  for (const match of markup.matchAll(/<([\w-]+)\b([^>]*?)>|<\/([\w-]+)\s*>/g)) {
    if (match[3]) { stack.pop(); continue; }
    if (match[1] === 'textarea') { ancestors = [...stack]; break; }
    if (!match[2].trimEnd().endsWith('/')) stack.push({ tag: match[1], attributes: match[2] });
  }
  assert.ok(ancestors && ancestors.length);
  assert.ok(ancestors.every(node => node.tag !== 'scroll-view' && !node.attributes.includes('catchtouchmove')));
  const textareas = [...markup.matchAll(/<textarea\b[^>]*>/g)].map(m => m[0]);
  assert.equal(textareas.length, 2, '紧凑 auto-height 与满高输入框分离为两个独立节点，避免同一 textarea 动态切换 auto-height 后遗留行内压扁高度');
  assert.match(textareas[0], /wx:if="{{editorReady && \(publishScope === 'campus' \|\| quotePostId \|\| images\.length \|\| mediaViewItems\.length \|\| pollMounted\)}}"/);
  assert.match(textareas[0], /auto-height="{{true}}"/);
  assert.match(markup, /<block wx:if="{{editorReady && publishScope !== 'campus' && !\(quotePostId \|\| images\.length \|\| mediaViewItems\.length \|\| pollMounted\)}}"/);
  assert.match(textareas[1], /auto-height="{{false}}"/);
  for (const textarea of textareas) {
    assert.match(textarea, /disable-default-padding="{{true}}"/);
    assert.ok(!textarea.includes('editorHeight'));
    assert.match(textarea, /focus="{{editorFocusRequested}}"/);
  }
  assert.match(textareas[0], /bindlinechange="onCompactEditorLines"/);
  assert.doesNotMatch(textareas[1], /bindlinechange/);
  const css = fs.readFileSync('miniprogram/components/square-composer/index.wxss', 'utf8');
  assert.match(markup, /class="compose-sheet[^"]*" style="top: \{\{sheetTop\}\}px; height: \{\{viewportHeight - sheetTop\}\}px;/);
  assert.match(markup, /class="compose-footer" style="padding-bottom: \{\{keyboardHeight\}\}px;"/);
  assert.match(css, /\.compose-textarea[^}]*height: 100%/);
  assert.match(css, /\.compose-attachments\s*\{[^}]*height:\s*0;/);
  assert.match(css, /\.compose-footer\s*\{[^}]*padding-bottom var\(--keyboard-motion-duration\)/);
  assert.match(css, /\.compose-sheet[^}]*transition: transform \.26s[^;]*height var\(--keyboard-motion-duration\)/);
});


test('发布正文回车键只换行并原生保持键盘，不绑定回车发布或重新唤起逻辑', () => {
  const fields = [...require('fs').readFileSync('miniprogram/components/square-composer/index.wxml', 'utf8').matchAll(/<textarea\b[^>]*>/g)].map(m => m[0]);
  assert.equal(fields.length, 2);
  for (const field of fields) {
    assert.match(field, /confirm-type="return"/); assert.match(field, /confirm-hold="{{true}}"/);
    assert.ok(!field.includes('bindconfirm="publish"'));
  }
});


test('引用发布的原生输入框不在引用滚动区域内，不再用隐藏占位裁剪固定大输入框', () => {
  const fs = require('fs'), markup = fs.readFileSync('miniprogram/components/square-composer/index.wxml', 'utf8');
  const css = fs.readFileSync('miniprogram/components/square-composer/index.wxss', 'utf8');
  const stack = []; let ancestors;
  for (const match of markup.matchAll(/<([\w-]+)\b([^>]*?)>|<\/([\w-]+)\s*>/g)) {
    if (match[3]) { stack.pop(); continue; }
    if (match[1] === 'textarea') { ancestors = [...stack]; break; }
    if (!match[2].trimEnd().endsWith('/')) stack.push({ tag: match[1], attributes: match[2] });
  }
  assert.ok(ancestors.every(node => node.tag !== 'scroll-view' && !node.attributes.includes('catchtouchmove')));
  assert.ok(markup.indexOf('<textarea') < markup.indexOf('class="compose-attachments'));
  assert.ok(markup.indexOf('class="compose-selected-images') < markup.indexOf('class="compose-campus"'));
  assert.match(markup, /class="compose-campus-option-scroll"[^>]*change:prop="{{categoryMotion.sync}}"[^>]*bindtouchmove="{{categoryMotion.move}}"/);
  assert.match(markup, /scroll-y="{{publishScope === 'campus' \|\| !!\(quotePostId \|\| images\.length \|\| mediaViewItems\.length \|\| pollMounted\)}}"/); assert.match(markup, /bindtouchstart="editorTouchStart"/);
  assert.doesNotMatch(markup + css, /compose-editor-measure/);
  assert.doesNotMatch(css, /\.compose-body\.is-quoted[^}]*overflow-y/);
  assert.doesNotMatch(css, /\.has-quote \.compose-textarea[^}]*[;{]\s*height:\s*260rpx/);
  assert.match(css, /\.has-quote \.compose-textarea[^}]*position: relative[^}]*max-height: 260rpx/);
});

test('带图引用点击后先缩小窗口再收到focus/键盘事件时，仍保留完整视窗，不主动收键盘', async () => {
  const quote = { _id: 'p_' + 'b'.repeat(40), content: '引用原文', images: ['public-quote-image'] };
  for (const focusFirst of [true, false]) {
    const window = { windowHeight: 812, windowWidth: 375, statusBarHeight: 44 };
    const f = composerFixture({ window, initialQuote: quote, cachedQuote: quote, detail: async () => quote }); await f.attach(); const c = f.component;
    c.editorTouchStart(); if (focusFirst) c.editorDidFocus();
    window.windowHeight = 472; c.measure();
    if (!focusFirst) c.editorDidFocus();
    c.keyboard({ detail: { height: 340 } });
    assert.equal(c.data.viewportHeight, 812); assert.equal(c.data.sheetTop, 102);
    assert.equal(c.data.viewportHeight - c.data.sheetTop - c.data.keyboardHeight, 370);
    assert.equal(c.data.editorFocusRequested, false); assert.equal(c.data.quotePostId, quote._id);
    assert.equal(c.data.quote.images[0], 'public-quote-image'); assert.equal(f.requests.includes('hideKeyboard'), false);
    const writes = [], update = c.setData;
    c.setData = function(value) { writes.push(value); update.call(this, value); };
    c.measure(); c.measure(); c.keyboard({ detail: { height: 340 } });
    assert.equal(writes.length, 0, '相同窗口及重复键盘事件不再次触发布局'); f.detach();
  }
});

test('键盘仍打开时发布输入框临时blur只观测状态，不下发focus=false或反复拉起；真实收起才释放请求', async () => {
  const f = composerFixture(); await f.attach(); const c = f.component;
  c.focusEditor(); c.editorDidFocus(); c.keyboard({ detail: { height: 320 } });
  const writes = [], update = c.setData;
  c.setData = function(value) { writes.push(value); update.call(this, value); };
  c.blurEditor(); assert.equal(c.data.editorFocused, false); assert.equal(c.data.editorFocusRequested, true);
  assert.ok(writes.every(value => !('editorFocusRequested' in value)));
  c.editorDidFocus(); assert.equal(c.data.editorFocusRequested, true);
  c.keyboard({ detail: { height: 0 } }); assert.equal(c.data.editorFocusRequested, false); assert.equal(c.data.keyboardHeight, 0);
  assert.equal(f.requests.includes('hideKeyboard'), false); f.detach();
});


test('引用与首个编辑器同批确定模式，原动态网络读取不阻塞输入框挂载', async () => {
  const quote = { _id: 'p_' + 'c'.repeat(40), content: '引用正文', images: ['published-photo'] };
  let finish;
  const f = composerFixture({ initialQuote: quote, detail: () => new Promise(resolve => { finish = resolve; }) });
  const c = f.component, writes = [], update = c.setData;
  c.setData = function(value) { writes.push(value); update.call(this, value); };
  assert.equal(c.data.editorReady, false);
  const attaching = f.attach();
  assert.equal(c.data.editorReady, true); assert.equal(c.data.quotePostId, quote._id); assert.equal(c.data.quoteLoading, true);
  const firstMount = writes.find(value => value.editorReady === true);
  assert.equal(firstMount.quotePostId, quote._id, '禁止先挂载满高控件，再切换引用auto-height');
  finish(quote); await attaching; assert.equal(c.data.editorReady, true); f.detach();
});

test('设置声明与退出确认只覆盖和禁用编辑器，不卸载或替换正文节点，引用位置不重新初始化', async () => {
  const quote = { _id: 'p_' + 'd'.repeat(40), content: '原动态', images: ['published-photo'] };
  const f = composerFixture({ initialQuote: quote, detail: async () => quote }); await f.attach(); const c = f.component;
  c.onInput(input('本次正文')); const currentQuote = c.data.quote, images = c.data.quote.images;
  const writes = [], update = c.setData; c.setData = function(value, done) { writes.push(value); update.call(this, value, done); };
  for (const key of ['options', 'declaration', 'options']) { c.openPanel(panel(key)); assert.equal(c.data.editorReady, true); c.closePanel(); f.flushClose(); }
  c.cancel(); assert.equal(c.data.exitConfirmVisible, true); assert.equal(c.data.editorReady, true); c.continueEditing();
  assert.equal(c.data.content, '本次正文'); assert.equal(c.data.quote, currentQuote); assert.equal(c.data.quote.images, images);
  assert.ok(writes.every(value => !('editorReady' in value)), '面板往返不能重新走挂载流程');
  const fs = require('fs'), markup = fs.readFileSync('miniprogram/components/square-composer/index.wxml', 'utf8');
  const fields = [...markup.matchAll(/<textarea\b[^>]*>/g)].map(m => m[0]);
  assert.equal(fields.length, 2);
  for (const field of fields) {
    assert.doesNotMatch(field.match(/wx:if="[^"]+"/)[0], /panel|exitConfirmVisible/);
    assert.match(field, /disabled="{{[^}]*panel[^}]*exitConfirmVisible/);
  }
  assert.doesNotMatch(markup, /compose-editor-preview/);
  const css = fs.readFileSync('miniprogram/components/square-composer/index.wxss', 'utf8');
  const rule = css.split('.has-quote .compose-textarea {')[1].split('}')[0];
  assert.ok(rule.includes('height: 53rpx;')); assert.ok(rule.includes('max-height: 260rpx;')); assert.ok(!rule.includes('height: auto;'));
  f.detach();
});

test('发布页媒体紧随输入框下方，按动态卡片比例规则尺寸排列、复用统一圆角裁切与右上深色白叉按钮，具备入场与删除过渡且不引起输入框位移', async () => {
  const fs = require('fs');
  const markup = fs.readFileSync('miniprogram/components/square-composer/index.wxml', 'utf8');
  const css = fs.readFileSync('miniprogram/components/square-composer/index.wxss', 'utf8');
  assert.ok(markup.indexOf('<textarea') < markup.indexOf('compose-selected-images'));
  assert.ok(markup.indexOf('compose-selected-images') < markup.indexOf('compose-inline-quote'));
  assert.match(markup, /disable-default-padding="{{true}}"/);
  assert.match(markup, /selected-image post-media-clip/);
  assert.match(markup, /catchtap="removeImage"[\s\S]*\/images\/interface\/x-white\.svg/);
  assert.match(css, /@import "\.\.\/\.\.\/styles\/post-media-frame\.wxss";/);
  assert.match(css, /\.has-media \.compose-textarea[^}]*height:\s*53rpx;[^}]*max-height:\s*260rpx;/);
  assert.match(css, /\.remove-image\s*\{[^}]*top:\s*16rpx;[^}]*right:\s*16rpx;[^}]*background:\s*transparent;/);
  assert.match(markup, /class="remove-image"[^>]*><regular-glass fixed dark pill/);
  assert.match(fs.readFileSync('miniprogram/components/regular-glass/index.wxss', 'utf8'), /\.dark \.face \{[^}]*background: rgba\(35,38,43,\.65\)/);
  assert.match(css, /@keyframes compose-media-in/);
  assert.match(css, /\.selected-image\.is-leaving/);
  assert.ok(fs.existsSync('miniprogram/images/interface/x-white.svg'));

  const first = { key: 'img-1', path: '/tmp/a.jpg', fileID: '', type: 'jpg', width: 1600, height: 900 };
  const second = { key: 'img-2', path: '/tmp/b.jpg', fileID: '', type: 'jpg', width: 900, height: 1200 };
  let batch = [first];
  const f = composerFixture({ chooseImages: async () => batch });
  await f.attach();
  const c = f.component;

  // 单张横图：与动态卡片 588rpx 单图比例一致，且新选入项带有入场过渡标记
  await c.choosePostImages();
  assert.equal(c.data.images.length, 1);
  assert.equal(c.data.mediaGalleryWidth, 100);
  assert.equal(c.data.mediaGalleryHeight, 330.75);
  assert.equal(c.data.mediaFrames.length, 0);
  assert.equal(c.data.mediaViewItems.length, 1);
  assert.equal(c.data.mediaViewItems[0].entering, true);
  assert.equal(c.data.mediaViewItems[0].widthRpx, 588);

  // 追加第二张 3:4 竖图：触发 X 2026 双图零滚动并排（407.91 + 8 + 172.09 = 588rpx），仅新图播入场动画
  batch = [second];
  await c.choosePostImages();
  assert.equal(c.data.images.length, 2);
  assert.equal(c.data.mediaOverflows, false);
  assert.equal(c.data.mediaGalleryHeight, 229.45);
  assert.equal(c.data.mediaFrames.length, 2);
  assert.equal(c.data.mediaFrames[0].widthRpx + 8 + c.data.mediaFrames[1].widthRpx, 588);
  assert.equal(c.data.mediaViewItems[0].entering, false);
  assert.equal(c.data.mediaViewItems[1].entering, true);
  assert.ok(c.data.mediaFrames[0].widthRpx > c.data.mediaFrames[1].widthRpx);

  // 动态加载解码尺寸改为 1:1 后，[16:9, 1:1] 触发 X 2026 基准高度横向轮播（不污染全局缓存）
  c.onSelectedMediaLoad({ currentTarget: { dataset: { key: 'img-2' } }, detail: { width: 1000, height: 1000 } });
  assert.equal(c.data.mediaOverflows, true);
  assert.equal(c.data.mediaGalleryHeight, 399.84);
  assert.equal(c.data.mediaFrames[0].widthRpx, 470.4);
  assert.equal(c.data.mediaFrames[1].widthRpx, 399.84);

  // 移除第一张：业务数组立即变为 1 张，视图投影中第一张带离场折叠动画，第二张无缝左移并平滑恢复单图尺寸
  c.removeImage({ currentTarget: { dataset: { key: 'img-1', index: 0 } } });
  assert.equal(c.data.images.length, 1);
  assert.equal(c.data.mediaGalleryHeight, 588);
  assert.equal(c.data.mediaViewItems.length, 2);
  assert.equal(c.data.mediaViewItems[0].leaving, true);
  assert.equal(c.data.mediaViewItems[0].widthRpx, 0);
  assert.equal(c.data.mediaViewItems[1].hasGap, false);
  assert.equal(c.data.mediaViewItems[1].widthRpx, 588);
  f.flushClose();
  assert.equal(c.data.mediaViewItems.length, 1);

  // 移除最后一张：业务数组立即清空，轨道播离场收起后再清理节点，并切回独立满高非 auto-height 输入框
  c.removeImage({ currentTarget: { dataset: { key: 'img-2', index: 0 } } });
  assert.equal(c.data.images.length, 0);
  assert.equal(c.data.mediaStripLeaving, true);
  f.flushClose();
  assert.equal(c.data.mediaViewItems.length, 0);
  assert.equal(c.data.mediaStripLeaving, false);
  assert.equal(c.data.editorFocusRequested, false);
  assert.equal(c.data.keyboardHeight, 0);

  // 若在最后一张离场收起期间输入框正处于聚焦，切回满高输入框时平滑接续焦点
  batch = [first];
  await c.choosePostImages();
  c.editorDidFocus();
  c.keyboard({ detail: { height: 300 } });
  c.removeImage({ currentTarget: { dataset: { key: 'img-1', index: 0 } } });
  f.flushClose();
  assert.equal(c.data.mediaViewItems.length, 0);
  assert.equal(c.data.editorFocusRequested, true);
  f.detach();
});
