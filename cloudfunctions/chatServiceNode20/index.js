const cloud = require('wx-server-sdk');
const { createChatService } = require('./service');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const handle = createChatService(cloud.database({ throwOnNotFound:false }), {
  secret: process.env.CUI_SECURITY_KEY,
  async checkText(content, openid) {
    const r = await cloud.openapi.security.msgSecCheck({ content, openid, version: 2, scene: 3 });
    return Number(r.errcode ?? r.errCode ?? 0) === 0 && r.result?.suggest === 'pass';
  },
  async upload(path, bytes) {
    return (await cloud.uploadFile({ cloudPath: path, fileContent: bytes })).fileID;
  },
  async getPrivateMediaUrls(ids) {
    const { fileList } = await cloud.getTempFileURL({ fileList: ids.map(fileID => ({ fileID, maxAge: 120 })) });
    return Object.fromEntries(fileList.filter(x => x.status===0 && /^https:\/\//.test(x.tempFileURL)).map(x => [x.fileID, x.tempFileURL]));
  }
});
exports.main = event => {
  const payload = { ...event };
  delete payload.userInfo;
  return handle(payload, { openid: cloud.getWXContext().OPENID });
};
