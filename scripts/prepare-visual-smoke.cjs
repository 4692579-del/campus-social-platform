const { cpSync, existsSync, mkdirSync, writeFileSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { outputRoot } = require('./quality-output.cjs');

const project = path.resolve(__dirname, '..');
const target = path.join(outputRoot(), 'visual-smoke');
const config = require('../project.config.json');
const source = path.join(project, config.miniprogramRoot);
if (existsSync(target)) throw new Error('Archive or remove the previous simulator copy: ' + target);

mkdirSync(target, { recursive: true });
cpSync(source, path.join(target, config.miniprogramRoot), {
  recursive: true,
  filter: file => !path.relative(source, file).split(path.sep).includes('miniprogram_npm'),
});
writeFileSync(path.join(target, 'project.config.json'), JSON.stringify({
  ...config, projectname: 'Cui offline visual smoke', cloudfunctionRoot: 'offline-functions/',
}, null, 2));

// This file is prepended to the app in a disposable copy before DevTools opens it.
// None of these APIs have a real network or storage implementation.
const fixture = `(() => {
  const storage = new Map();
  const loginUser = { _id: 'fixture_onboarding', accountId: '12345678', nickname: '离线测试同学',
    role: 'user', certificationStatus: 'unverified' };
  const following = new Set();
  const unavailable = () => ({ success: false, code: 'OFFLINE_FIXTURE', message: '离线夹具未实现此操作' });
  const reply = data => {
    switch (data.action) {
      case 'login':
        return data.method === 'email' ? unavailable() : { success: true, user: loginUser, onboardingRequired: true };
      case 'getProfile': return { success: true, user: loginUser };
      case 'updateProfile': return { success: true, user: { ...loginUser, ...data.profile } };
      case 'getSquarePublicProfile': return { success: true, square: { profile: {
        accountId: data.accountId, nickname: '离线推荐 ' + data.accountId,
      } } };
      case 'getSquareFollowStates': return { success: true, square: { items: data.accountIds.map(accountId => ({
        accountId, following: following.has(accountId),
      })) } };
      case 'setSquareFollow':
        if (data.following) following.add(data.accountId); else following.delete(data.accountId);
        return { success: true, square: { state: { accountId: data.accountId, following: data.following } } };
      default: return unavailable();
    }
  };
  const localApis = {
    cloud: { init() {}, callFunction: async ({ data }) => ({ result: reply(data || {}) }) },
    getStorageSync: key => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: key => storage.delete(key),
    request: () => { throw new Error('Offline visual fixture blocked wx.request'); },
  };
  for (const [name, value] of Object.entries(localApis)) Object.defineProperty(wx, name, { configurable: true, value });
})();\n`;
const app = path.join(target, config.miniprogramRoot, 'app.js');
writeFileSync(app, fixture + readFileSync(app, 'utf8'));
console.log(target);
