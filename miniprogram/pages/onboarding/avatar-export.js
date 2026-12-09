const MAX_AVATAR_EDGE = 768;

async function exportAvatar(page, filePath) {
  const canvas = await new Promise(resolve => page.createSelectorQuery().select('#avatar-export-canvas')
    .fields({ node: true }).exec(result => resolve(result?.[0]?.node)));
  if (!canvas || page._unloaded) throw new Error('头像处理失败，请重试');
  const image = await new Promise((resolve, reject) => {
    const bitmap = canvas.createImage();
    bitmap.onload = () => resolve(bitmap);
    bitmap.onerror = () => reject(new Error('图片无法读取，请重新选择'));
    bitmap.src = filePath;
  });
  if (page._unloaded) throw new Error('头像处理已取消');
  const cropEdge = Math.min(image.width, image.height);
  if (!(cropEdge > 0)) throw new Error('图片无法读取，请重新选择');
  const size = Math.min(cropEdge, MAX_AVATAR_EDGE);
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  context.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in context) context.imageSmoothingQuality = 'high';
  // 只导出正方形像素，避免上传原图及其元数据。
  context.drawImage(image, (image.width - cropEdge) / 2, (image.height - cropEdge) / 2, cropEdge, cropEdge, 0, 0, size, size);
  const result = await new Promise((resolve, reject) => wx.canvasToTempFilePath({
    canvas, width: size, height: size, destWidth: size, destHeight: size, fileType: 'png', success: resolve, fail: reject,
  }));
  if (!result.tempFilePath) throw new Error('头像处理失败，请重试');
  return result.tempFilePath;
}

module.exports = { exportAvatar };
