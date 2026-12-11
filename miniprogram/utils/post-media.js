const { campusMediaPath } = require('./campus');
const { rememberSize } = require('./post-image-layout');

const MAX_POST_MEDIA = 9;
const MAX_POST_VIDEOS = 3;
const POST_MEDIA_LIMIT_MESSAGE = `图片和视频合计最多 ${MAX_POST_MEDIA} 个`;
const POST_VIDEO_LIMIT_MESSAGE = `最多发布 ${MAX_POST_VIDEOS} 条视频`;

function postMediaLimitError(items) {
  if (items.length > MAX_POST_MEDIA) return POST_MEDIA_LIMIT_MESSAGE;
  if (items.filter(item => item?.type === 'mp4' || item?.type === 'video').length > MAX_POST_VIDEOS) return POST_VIDEO_LIMIT_MESSAGE;
  return '';
}

function postMedia(post) {
  if (!post) return [];
  if (Array.isArray(post.media) && post.media.length) {
    return post.media.map(item => {
      if (item.width > 0 && item.height > 0) rememberSize(item.fileID, item.width, item.height);
      return { fileID: item.fileID, type: item.type, poster: item.poster || '' };
    });
  }
  return (Array.isArray(post.images) ? post.images : []).map(fileID => ({ fileID, type: 'image', poster: '' }));
}

function publishedMediaType(fileID) {
  if (typeof fileID !== 'string') return '';
  const campus = campusMediaPath(fileID);
  if (campus) return campus.split('.').at(-1);
  return fileID.match(/^cloud:\/\/[^/?#]+\/square-media\/[\w-]+\/[\w-]+\/[\w-]+\.(jpg|png|webp|mp4)$/)?.[1] || '';
}

function reusablePostMedia(post) {
  if (!post || post.contentType === 'news' || post.repostUnavailable) return [];
  return postMedia(post).filter(item => {
    const type = publishedMediaType(item.fileID);
    return type && (item.type === 'video' ? type === 'mp4' : item.type === 'image' && type !== 'mp4');
  });
}

module.exports = { postMedia, publishedMediaType, reusablePostMedia, postMediaLimitError,
  MAX_POST_MEDIA, MAX_POST_VIDEOS, POST_MEDIA_LIMIT_MESSAGE, POST_VIDEO_LIMIT_MESSAGE };
