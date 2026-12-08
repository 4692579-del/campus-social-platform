const cloud = require('wx-server-sdk');
const { createUserService } = require('./service');
const { createSquareImageProcessor } = require('./square-images');
const { createSquareVideoProcessor } = require('./square-videos');
const { createDeepseek } = require('./deepseek');
const { createAIImageResolver, createAICommentImageResolver } = require('./ai-images');
const { createComposeImageResolver } = require('./ai-compose-images');
const { createTextChecker } = require('./content-check');
const { createNewsService } = require('./news-service');
const { expireStories, STORY_EXPIRY_TRIGGER } = require('./stories');
const { createSecurityMailer, deliverSecurityMail } = require('./security-mail');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database({ throwOnNotFound: false });
const mailer = createSecurityMailer();
const service = createUserService(db, {
  security: { mailer, secret: process.env.CUI_SECURITY_KEY },
  news: createNewsService(db),
  generateAI: createDeepseek(),
  resolveAIImages: createAIImageResolver(cloud),
  resolveAICommentImages: createAICommentImageResolver(cloud),
  resolveComposeImages: createComposeImageResolver(cloud),
  optimizeAI: createDeepseek({ purpose: 'polish' }),
  translateAI: createDeepseek({ purpose: 'translate', timeoutMs: 40000 }),
  processSquareImages: createSquareImageProcessor(cloud),
  processSquareVideo: createSquareVideoProcessor(cloud),
  checkText: createTextChecker({ getEnv: () => process.env,
    getAppId: () => cloud.getWXContext().APPID, getSecret: () => process.env.WECHAT_APP_SECRET || '',
    cloudCheck: input => cloud.openapi.security.msgSecCheck(input) }),
  proofStorageReady: process.env.CERTIFICATION_UPLOAD_ENABLED === 'true',
  uploadProof: async options => (await cloud.uploadFile(options)).fileID,
  getPrivateMediaUrls: async files => {
    const result = await cloud.getTempFileURL({ fileList: files.map(fileID => ({ fileID, maxAge: 120 })) });
    return (result.fileList || []).filter(file => file.status === 0 && /^https:\/\//.test(file.tempFileURL))
      .map(({ fileID, tempFileURL }) => ({ fileID, tempFileURL }));
  },
  getProofUrl: async fileID => {
    const result = await cloud.getTempFileURL({ fileList: [{ fileID, maxAge: 120 }] });
    const file = result.fileList && result.fileList[0];
    return file && file.status === 0 ? file.tempFileURL : '';
  },
  verifyProof: async fileID => {
    try {
      const result = await cloud.downloadFile({ fileID });
      return Buffer.isBuffer(result.fileContent) && result.fileContent.length >= 16 && result.fileContent.length <= 1024 * 1024;
    } catch (error) { return false; }
  },
});

// 客户端传来的 openid、角色或用户 ID 都不作为身份依据。
exports.main = async (event) => {
  const context = cloud.getWXContext();
  if (!context.OPENID && context.SOURCE === 'wx_trigger' && event?.Type === 'Timer' && event.TriggerName === STORY_EXPIRY_TRIGGER) {
    const [stories, mail] = await Promise.allSettled([expireStories(db), deliverSecurityMail(db, mailer)]);
    if (mail.status === 'rejected') console.error('Security mail: timer delivery failed');
    if (stories.status === 'rejected') throw stories.reason;
    return stories.value;
  }
  // 微信调用时会自动附带 userInfo，它不是发布内容或其他业务参数。
  // 身份始终取 getWXContext，不使用这个可出现在 event 中的字段。
  const payload = { ...event };
  delete payload.userInfo;
  return service(payload, { openid: context.OPENID, env: context.ENV });
};
