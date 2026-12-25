function isDeveloperToolsEnabled() {
  try {
    const version = wx.getAccountInfoSync().miniProgram.envVersion;
    return version === 'develop' || version === 'trial';
  } catch (_) {
    return false;
  }
}

module.exports = { isDeveloperToolsEnabled };
