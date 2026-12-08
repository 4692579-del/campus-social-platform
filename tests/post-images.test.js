const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
function fixture(options = {}) {
  let user = { _id: 'alice' }, version = 0, serial = 0;
  const calls = [], uploads = [], previews = [];
  const users = {
    getCachedUser: () => user, getSessionVersion: () => version,
    getPrivateMediaUrls: async files => {
      calls.push(['getPrivateMediaUrls', Array.from(files)]);
      return files.map(fileID => ({ fileID, tempFileURL: 'https://image.test/' + fileID.split('/').pop() }));
    },
  };
  const wx = { cloud: {
    uploadFile: async args => { uploads.push(args); return options.upload ? options.upload(args) : { fileID: 'cloud://test.bucket/' + args.cloudPath }; },
    getTempFileURL: async ({ fileList }) => { calls.push(['getTempFileURL', fileList]); return { fileList: fileList.map(fileID => ({ fileID, status: 0, tempFileURL: 'https://image.test/' + fileID.split('/').pop() })) }; },
    deleteFile: async args => calls.push(['deleteFile', args]),
  } };
  const results = { showActionSheet: { tapIndex: options.camera ? 1 : 0 },
    chooseMedia: { tempFiles: options.files || [{ tempFilePath: '/tmp/photo.jpg', size: 100 }] },
    getImageInfo: { type: 'jpeg', width: options.large ? 4000 : 1200, height: 1200 },
    compressImage: { tempFilePath: '/tmp/compressed.jpg' }, getFileInfo: { size: 100 } };
  for (const name of [...Object.keys(results), 'previewImage', 'previewMedia']) wx[name] = args => {
    calls.push([name, args]);
    if (name === 'previewImage') previews.push(args);
    args.success(results[name] || {});
  };
  const context = { module: { exports: {} }, wx, require: name => name === './user' ? users :
    name.endsWith('/post-media') ? require('../miniprogram/utils/post-media') : { token: () => `photo_${++serial}` } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/services/post-images.js'), 'utf8'), context);
  return { service: context.module.exports, calls, uploads, previews, wx, setUser(value) { user = value; version++; } };
}
const image = (key = 'one') => ({ key, path: '/tmp/' + key + '.jpg', type: 'jpg', fileID: '' });

test('混选超过剩余视频名额时提前提示，满三条视频后相册仍可补图', async () => {
  const f = fixture({ files: [0, 1].map(i => ({ tempFilePath: `/tmp/clip${i}.mp4`, fileType: 'video' })) });
  await assert.rejects(f.service.chooseImages(7, true, 1), /最多发布 3 条视频/);
  assert.equal(f.calls.find(([name]) => name === 'chooseMedia')[1].count, 7);
  assert.equal(f.calls.some(([name]) => name === 'getFileInfo'), false);

  const photos = fixture();
  await photos.service.chooseImages(6, true, 0);
  const picker = photos.calls.find(([name]) => name === 'chooseMedia')[1];
  assert.equal(picker.mediaType[0], 'image');
  assert.equal(picker.count, 6);
});

test('九个发布附件可另外上传三张视频封面，超出附件或视频上限不上传', async () => {
  const f = fixture();
  const photos = Array.from({ length: 6 }, (_, i) => image(`photo${i}`));
  const clips = Array.from({ length: 3 }, (_, i) => ({ key: `clip${i}`, path: `/tmp/clip${i}.mp4`, type: 'mp4' }));
  const covers = clips.map(({ key }) => ({ ...image(`${key}-cover`), isPoster: true }));
  await assert.rejects(f.service.uploadPostMedia([...photos, ...clips, image('extra')]), /合计最多 9 个/);
  await assert.rejects(f.service.uploadPostMedia([...photos.slice(0, 5), ...clips, { ...clips[0], key: 'extra-clip' }]), /最多发布 3 条视频/);
  assert.equal(f.uploads.length, 0);
  assert.equal((await f.service.uploadPostMedia([...photos, ...clips, ...covers])).length, 12);
  assert.equal(f.uploads.length, 12);
});

test('发布复用影音时下载公开成品并上传到本人目录，原附件不能进入普通图片上传', async () => {
  const f = fixture();
  const source = 'cloud://test.bucket/square-media/bob/post/sample.mp4';
  const reads = [];
  f.wx.cloud.downloadFile = async ({ fileID }) => { reads.push(fileID); return { tempFilePath: '/tmp/reused.mp4' }; };
  const borrowed = { key: 'borrowed', fileID: '', type: 'mp4', sourceFileID: source };
  await assert.rejects(f.service.uploadImages([borrowed], undefined, undefined, true), /失效/);
  await assert.rejects(f.service.uploadPostMedia([{ ...borrowed, sourceFileID: source.replace('square-media', 'square-uploads') }]), /失效/);
  assert.deepEqual(reads, []);
  const [fileID] = await f.service.uploadPostMedia([borrowed]);
  assert.equal(fileID, 'cloud://test.bucket/square-uploads/alice/borrowed.video');
  assert.deepEqual(reads, [source]);
  assert.equal(f.uploads[0].filePath, '/tmp/reused.mp4');

  let finish;
  f.wx.cloud.downloadFile = () => new Promise(resolve => { finish = resolve; });
  const pending = f.service.uploadPostMedia([borrowed]);
  f.setUser({ _id: 'bob' });
  finish({ tempFilePath: '/tmp/late.mp4' });
  await assert.rejects(pending, error => error.code === 'SESSION_CHANGED');
  assert.equal(f.uploads.length, 1);
});

test('原生选图明确支持相册和拍照，数量只使用剩余位置，大图先压缩', async () => {
  for (const camera of [false, true]) {
    const f = fixture({ camera, large: true });
    const images = await f.service.chooseImages(2);
    const args = f.calls.find(([name]) => name === 'chooseMedia')[1];
    assert.equal(args.count, 2); assert.equal(args.sourceType[0], camera ? 'camera' : 'album'); assert.equal(args.mediaType[0], 'image');
    assert.equal(images[0].path, '/tmp/compressed.jpg'); assert.equal(images[0].type, 'jpg');
    assert.equal(f.calls.find(([name]) => name === 'compressImage')[1].compressedWidth, 2048);
    assert.equal((await f.service.chooseImages(0)).length, 0);
  }
});
test('相册允许混合选择，云文件和封面解析后按原顺序打开原生混合预览', async () => {
  const f = fixture({ files: [
    { tempFilePath: '/tmp/photo.jpg', fileType: 'image' },
    { tempFilePath: '/tmp/clip.mp4', fileType: 'video', thumbTempFilePath: '/tmp/cover.jpg' },
  ] });
  const [image, video] = await f.service.chooseImages(2, true);
  const picker = f.calls.find(([name]) => name === 'chooseMedia')[1];
  assert.equal(picker.mediaType[0], 'mix'); assert.equal(picker.count, 2);
  assert.equal(video.type, 'mp4'); assert.equal(video.poster.path, '/tmp/cover.jpg');
  const [photoID, videoID, poster] = await f.service.uploadImages([image, video, video.poster], () => {}, () => {}, true);
  await f.service.previewMedia([{ type: 'image', fileID: photoID }, { type: 'video', fileID: videoID, poster }], 1);
  assert.deepEqual(f.calls.find(([name]) => name === 'getPrivateMediaUrls')[1], [photoID, videoID, poster]);
  assert.equal(f.calls.some(([name]) => name === 'getTempFileURL'), false);
  const options = f.calls.find(([name]) => name === 'previewMedia')[1];
  assert.equal(options.current, 1);
  assert.equal(options.sources[0].type, 'image'); assert.match(options.sources[0].url, /\.jpg$/);
  assert.equal(options.sources[1].type, 'video'); assert.match(options.sources[1].url, /\.video$/);
  assert.match(options.sources[1].poster, /-poster\.jpg$/);
});

test('手机压缩两档后仍超过旧门槛时，保留较小可读版本交给云端继续处理', async () => {
  const f = fixture({ files: [{ tempFilePath: '/tmp/source.mov', fileType: 'video' }] });
  const calls = [];
  f.wx.getFileInfo = ({ filePath, success }) => success({ size: (filePath.includes('low') ? 26 : filePath.includes('medium') ? 42 : 65) * 1024 * 1024 });
  f.wx.compressVideo = ({ src, quality, success }) => {
    calls.push({ src, quality }); success({ tempFilePath: `/tmp/${quality}.mov` });
  };
  const [video] = await f.service.chooseImages(1, true);
  assert.deepEqual(calls, [{ src: '/tmp/source.mov', quality: 'medium' }, { src: '/tmp/source.mov', quality: 'low' }]);
  assert.equal(video.path, '/tmp/low.mov');
});

test('部分上传失败保留完成结果，重试仅上传剩余图片，不超过九张', async () => {
  let fail = true;
  const f = fixture({ upload: async args => { if (args.cloudPath.includes('/two.') && fail) throw new Error('offline'); return { fileID: 'cloud://test.bucket/' + args.cloudPath }; } });
  const files = [image('one'), image('two')];
  await assert.rejects(f.service.uploadImages(files, (index, fileID) => { files[index].fileID = fileID; }), /offline/);
  assert.match(files[0].fileID, /square-uploads\/alice\/one.jpg$/); assert.equal(files[1].fileID, '');
  fail = false;
  const result = await f.service.uploadImages(files);
  assert.equal(result.length, 2); assert.equal(f.uploads.length, 3);
  await assert.rejects(f.service.uploadImages(Array.from({ length: 10 }, () => image())), /最多发布 9/);
  assert.equal(f.uploads.length, 3);
});

test('上传迟到响应不能写入新账号；预览解析云文件并复用缓存，清理只删除本人暂存文件', async () => {
  let finish;
  const f = fixture({ upload: () => new Promise(resolve => { finish = resolve; }) });
  let patched = false;
  const pending = f.service.uploadImages([image()], () => { patched = true; });
  f.setUser({ _id: 'bob' }); finish({ fileID: 'cloud://test.bucket/square-uploads/alice/one.jpg' });
  await assert.rejects(pending, error => error.code === 'SESSION_CHANGED'); assert.equal(patched, false);
  const files = ['cloud://test.bucket/square-media/alice/a.jpg', 'cloud://test.bucket/square-media/alice/b.jpg'];
  await f.service.previewImages(files, files[1]);
  assert.equal(f.previews[0].urls.length, 2); assert.equal(f.previews[0].current, 'https://image.test/b.jpg');
  await f.service.previewImages(files, files[0]);
  assert.equal(f.calls.filter(([name]) => name === 'getTempFileURL').length, 1);
  await f.service.discardUploads([...files, 'cloud://test.bucket/square-uploads/alice/one.jpg', 'cloud://test.bucket/square-uploads/bob/two.jpg']);
  const deleted = f.calls.find(([name]) => name === 'deleteFile')[1].fileList;
  assert.equal(deleted.length, 1); assert.match(deleted[0], /bob\/two.jpg$/);
});

test('图片轮播预览使用当前动态全部图片与点击位置，预览期间不能重复调用，也不触发详情跳转', async () => {
  let definition, finish;
  const previews = [], events = [];
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/components/square-post/index.js'), 'utf8'), {
    Component: value => { definition = value; }, require: name => name.includes('/utils/') ? require('../miniprogram/utils/' + name.split('/').pop()) : ({ previewImages: (...args) => { previews.push(args); return new Promise(resolve => { finish = resolve; }); } }), wx: { showToast() {} },
  });
  const files = ['cloud://test.bucket/a.jpg', 'cloud://test.bucket/b.jpg'];
  const component = { ...definition.methods, data: { ...structuredClone(definition.data), post: { _id: 'post', images: files } }, setData(values) { Object.assign(this.data, values); }, triggerEvent: (...args) => events.push(args) };
  definition.observers['post.images'].call(component, files);
  component.imageChanged({ detail: { current: 1 } }); assert.equal(component.data.imageIndex, 1);
  const event = { currentTarget: { dataset: { index: 1 } } };
  const pending = component.previewImage(event); await component.previewImage(event);
  assert.equal(previews.length, 1); assert.equal(previews[0][0], component.data.imageFiles); assert.equal(previews[0][1], files[1]);
  assert.equal(events.length, 0); finish(); await pending;
});

test('图文卡片往返页面与大图预览时不重建图片，保留当前图片和展开正文，同组图片更新不复位', () => {
  let definition;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../miniprogram/components/square-post/index.js'), 'utf8'), {
    Component: value => { definition = value; }, require: name => require('../miniprogram/utils/' + name.split('/').pop()), wx: {},
  });
  const post = { _id: 'first', content: '真实正文', author: { nickname: '真实用户' }, images: ['one', 'two', 'three'] };
  const changes = [];
  const c = { ...definition.methods, data: { ...structuredClone(definition.data), post },
    setData(values) { changes.push(values); Object.assign(this.data, values); } };
  definition.observers['post._id'].call(c, post._id);
  definition.observers['post.images'].call(c, post.images);
  c.toggleExpanded(); c.imageChanged({ detail: { current: 2 } });
  const originalPost = c.data.post, originalFiles = c.data.imageFiles, initialChanges = changes.length;
  for (let i = 0; i < 20; i++) {
    definition.pageLifetimes.hide.call(c);
    // 隐藏和显示只标记生命周期，不写入视图或替换轮播节点。
    c.imageChanged({ detail: { current: 0 } }); assert.equal(c.data.imageIndex, 2);
    definition.observers['post._id'].call(c, post._id);
    definition.observers['post.images'].call(c, [...post.images]);
    assert.equal(c.data.expanded, true); assert.equal(c.data.imageIndex, 2);
    definition.pageLifetimes.show.call(c);
    assert.equal(c.data.imageFiles, originalFiles); assert.equal(c.data.post, originalPost);
    assert.equal(c.data.post.content, '真实正文'); assert.equal(c.data.post.author.nickname, '真实用户');
  }
  assert.equal(changes.length, initialChanges);
  c.imageChanged({ detail: { current: 9 } }); assert.equal(c.data.imageIndex, 2);
  definition.observers['post.images'].call(c, ['three', 'two', 'one']);
  assert.deepEqual(Array.from(c.data.imageFiles), ['three', 'two', 'one']);
  assert.notEqual(c.data.imageFiles, originalFiles); assert.equal(c.data.imageIndex, 2);
  definition.observers['post.images'].call(c, []); assert.equal(c.data.imageFiles.length, 0);
  assert.equal(c.data.imageIndex, 0);
  definition.observers['post.images'].call(c, ['one']); assert.equal(c.data.imageIndex, 0);
  definition.observers['post._id'].call(c, 'other'); assert.equal(c.data.expanded, false);
  definition.lifetimes.detached.call(c); const count = changes.length;
  definition.pageLifetimes.hide.call(c); definition.pageLifetimes.show.call(c); c.imageChanged({ detail: { current: 1 } });
  assert.equal(changes.length, count);
});

test('图片存储规则保留头像公开读取，原件只允许创建者写入，读取须经云函数', () => {
  const rules = JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/square-images-storage.rules.json'), 'utf8'));
  assert.deepEqual(rules, JSON.parse(fs.readFileSync(path.join(__dirname, '../docs/certification-storage.rules.json'), 'utf8')));
  const allow = (action, file, creator, viewer) => Boolean(vm.runInNewContext(rules[action], { resource: { path: file, openid: creator }, auth: { openid: viewer, uid: viewer } }));
  assert.equal(allow('read', 'square-media/alice/post/one.jpg', 'server', 'guest'), true);
  assert.equal(allow('write', 'square-media/alice/post/one.jpg', 'alice', 'alice'), false);
  assert.equal(allow('read', 'square-uploads/alice/one.jpg', 'alice', 'alice'), false);
  assert.equal(allow('write', 'square-uploads/alice/one.jpg', 'alice', 'alice'), true);
  assert.equal(allow('read', 'square-uploads/alice/one.jpg', 'alice', 'bob'), false);
  assert.equal(allow('write', 'square-uploads/alice/one.jpg', 'alice', 'bob'), false);
  for (const action of ['read', 'write']) assert.equal(allow(action, 'certification-proofs/alice/proof.png', 'alice', 'alice'), false);
  assert.equal(allow('read', 'avatars/alice/avatar.jpg', 'alice', 'bob'), true);
  assert.equal(allow('write', 'avatars/alice/avatar.jpg', 'alice', 'bob'), false);
});

test('小体积 HEVC 也尝试手机转换，允许使用略大的有效输出', async () => {
  const f = fixture({ files: [{ tempFilePath: '/tmp/in.mov', fileType: 'video' }] });
  f.wx.getVideoInfo = ({ success }) => success({ type: 'HEVC' });
  f.wx.getFileInfo = ({ filePath, success }) => success({ size: (filePath === '/tmp/in.mov' ? 7 : 8) * 1024 * 1024 });
  f.wx.compressVideo = ({ success }) => success({ tempFilePath: '/tmp/out.mp4' });
  const [video] = await f.service.chooseImages(1, true);
  assert.equal(video.path, '/tmp/out.mp4');
});
