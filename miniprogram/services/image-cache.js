const KEY = 'cui.images.v1';
const LIMIT = 24 * 1024 * 1024;
const AGE = 7 * 86400000;
const pending = new Map();
let files, epoch = 0, serial = 0;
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
function remove(row) {
  files = entries().filter(item => item !== row);
  try { wx.getFileSystemManager().unlinkSync(directory() + '/' + row.name); } catch (_) {}
}
function commit() { try { if (files?.length) wx.setStorageSync(KEY, files); else wx.removeStorageSync(KEY); } catch (_) {} }
function cached(src, news) {
  if (!eligible(src, news)) return '';
  try {
    const row = entries().find(item => item.src === src);
    if (!row) return '';
    const path = directory() + '/' + row.name;
    if (Date.now() < row.until) {
      try { wx.getFileSystemManager().accessSync(path); return path; } catch (_) {}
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
  try { entries().slice().forEach(remove); commit(); } catch (_) {}
}
function resolve(src, news) {
  const saved = cached(src, news);
  if (saved || !eligible(src, news) || !wx.cloud?.downloadFile || !wx.env?.USER_DATA_PATH) return Promise.resolve(saved || src);
  if (pending.has(src)) return pending.get(src);
  const version = epoch;
  const download = src.startsWith('cloud://') ? wx.cloud.downloadFile({ fileID: src }) :
    new Promise((resolve, reject) => wx.getImageInfo({ src, success: info => resolve({ tempFilePath: info.path }), fail: reject }));
  const request = download.then(async ({ tempFilePath }) => {
    if (version !== epoch) throw sessionChanged();
    const fs = wx.getFileSystemManager();
    try {
      const size = fs.statSync(tempFilePath).size;
      if (!size || size > 5 * 1024 * 1024) return tempFilePath;
      const now = Date.now();
      try { fs.mkdirSync(directory(), true); } catch (_) {}
      const ext = src.match(/\.(png|jpg|jpeg|webp|gif)$/i)?.[1].toLowerCase() || 'jpg';
      let name;
      do { name = now.toString(36) + '-' + (++serial).toString(36) + '.' + ext; }
      while (entries().some(row => row.name === name));
      const path = directory() + '/' + name;
      await new Promise((success, fail) => fs.copyFile({ srcPath: tempFilePath, destPath: path, success, fail }));
      if (version !== epoch) {
        try { fs.unlinkSync(path); } catch (_) {}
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
    } catch (error) { if (version !== epoch) throw sessionChanged(); return tempFilePath; }
  }).catch(error => { if (version !== epoch) throw sessionChanged(); throw error; })
    .finally(() => { if (pending.get(src) === request) pending.delete(src); });
  pending.set(src, request);
  return request;
}
module.exports = { eligible, cached, resolve, forget, clear };
