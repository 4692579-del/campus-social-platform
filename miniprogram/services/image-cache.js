const KEY = 'cui.images.v1';
const LIMIT = 24 * 1024 * 1024;
const AGE = 7 * 86400000;
const pending = new Map();
let files, flushTimer, writing = false, dirty = false, folderReady, epoch = 0, serial = 0;
const directory = () => wx.env.USER_DATA_PATH + '/cui-images-v1';
const sessionChanged = () => Object.assign(new Error('图片会话已变更'), { code: 'SESSION_CHANGED' });
function eligible(src, news = false) {
  if (news && /^https:\/\/[^/?#@]+\/[^?#]+$/i.test(src)) return true;
  return /^cloud:\/\/[^/]+\/(avatars|square-media)\//.test(src);
}
function entries() {
  if (!files) {
    const saved = wx.getStorageSync(KEY);
    files = Array.isArray(saved) ? saved.filter(row => typeof row?.name === 'string' &&
      /^[a-z0-9-]+\.(png|jpg|jpeg|webp|gif)$/.test(row.name) && Number.isFinite(row.size)) : [];
  }
  return files;
}
function unlink(filePath) {
  try {
    const fs = wx.getFileSystemManager();
    if (fs.unlink) fs.unlink({ filePath, fail() {} });
    else fs.unlinkSync(filePath);
  } catch (_) {}
}
function remove(row) {
  const index = entries().indexOf(row);
  if (index < 0) return;
  files.splice(index, 1);
  unlink(directory() + '/' + row.name);
}
// 一次只允许一个索引写入。换号时同步清空，并在旧写入结束后再核对最新快照。
function flush() {
  flushTimer = null;
  if (writing || !dirty) return;
  dirty = false;
  try {
    if (!files?.length) return wx.removeStorageSync(KEY);
    if (!wx.setStorage) return wx.setStorageSync(KEY, files);
    writing = true;
    wx.setStorage({ key: KEY, data: files.slice(), complete() {
      writing = false;
      if (dirty) flush();
    } });
  } catch (_) { writing = false; }
}
function commit() {
  dirty = true;
  if (writing || flushTimer != null) return;
  if (typeof setTimeout !== 'function') flush();
  else flushTimer = setTimeout(flush, 80);
}
function fileOperation(fs, name, options) {
  return new Promise((success, fail) => fs[name]({ ...options, success, fail }));
}
function ensureFolder(fs) {
  if (!folderReady) {
    if (!fs.mkdir) { try { fs.mkdirSync(directory(), true); } catch (_) {} return; }
    folderReady = fileOperation(fs, 'mkdir', { dirPath: directory(), recursive: true }).catch(() => {});
  }
  return folderReady;
}
function cached(src, news) {
  if (!eligible(src, news)) return '';
  try {
    const row = entries().find(item => item.src === src);
    if (!row) return '';
    const path = directory() + '/' + row.name;
    if (Date.now() < row.until) {
      try {
        const fs = wx.getFileSystemManager();
        if (!fs.access) fs.accessSync(path);
        return path;
      } catch (_) {}
    }
    remove(row); commit();
  } catch (_) {}
  return '';
}
function forget(src) {
  const row = entries().find(item => item.src === src);
  if (row) { remove(row); commit(); }
}
function clear() {
  epoch++;
  pending.clear();
  if (flushTimer != null) clearTimeout(flushTimer);
  flushTimer = null;
  dirty = writing;
  try { entries().slice().forEach(remove); wx.removeStorageSync(KEY); } catch (_) {}
}
function resolve(src, news) {
  if (!eligible(src, news) || !wx.env?.USER_DATA_PATH) return Promise.resolve(src);
  if (pending.has(src)) return pending.get(src);
  const version = epoch;
  const request = readImage(src, news, version)
    .catch(error => { if (version !== epoch) throw sessionChanged(); throw error; })
    .finally(() => { if (pending.get(src) === request) pending.delete(src); });
  pending.set(src, request);
  return request;
}
async function readImage(src, news, version) {
  const saved = cached(src, news);
  if (saved) {
    const fs = wx.getFileSystemManager();
    try {
      if (fs.access) await fileOperation(fs, 'access', { path: saved });
      if (version !== epoch) throw sessionChanged();
      return saved;
    } catch (_) {
      if (version !== epoch) throw sessionChanged();
      forget(src);
    }
  }
  if (!wx.cloud?.downloadFile) return src;
  const download = src.startsWith('cloud://') ? wx.cloud.downloadFile({ fileID: src }) :
    new Promise((resolve, reject) => wx.getImageInfo({ src, success: info => resolve({ tempFilePath: info.path }), fail: reject }));
  return download.then(async ({ tempFilePath }) => {
    if (version !== epoch) throw sessionChanged();
    const fs = wx.getFileSystemManager();
    try {
      const size = fs.stat ? (await fileOperation(fs, 'stat', { path: tempFilePath })).stats.size : fs.statSync(tempFilePath).size;
      if (version !== epoch) throw sessionChanged();
      if (!size || size > 5 * 1024 * 1024) return tempFilePath;
      const now = Date.now();
      await ensureFolder(fs);
      if (version !== epoch) throw sessionChanged();
      const ext = src.match(/\.(png|jpg|jpeg|webp|gif)$/i)?.[1].toLowerCase() || 'jpg';
      let name;
      do { name = now.toString(36) + '-' + (++serial).toString(36) + '.' + ext; }
      while (entries().some(row => row.name === name));
      const path = directory() + '/' + name;
      await new Promise((success, fail) => fs.copyFile({ srcPath: tempFilePath, destPath: path, success, fail }));
      if (version !== epoch) {
        unlink(path);
        throw sessionChanged();
      }
      entries().filter(row => row.until <= now).forEach(remove);
      let bytes = entries().reduce((sum, row) => sum + row.size, size);
      while (files.length && (bytes > LIMIT || files.length >= 256)) {
        bytes -= files[0].size; remove(files[0]);
      }
      files.push({ src, name, size, until: now + AGE });
      commit();
      return path;
    } catch (error) { folderReady = null; if (version !== epoch) throw sessionChanged(); return tempFilePath; }
  });
}
module.exports = { eligible, cached, resolve, forget, clear };
