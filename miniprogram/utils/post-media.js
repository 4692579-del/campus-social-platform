const { rememberSize } = require('./post-image-layout');

function postMedia(post) {
  if (!post) return [];
  if (Array.isArray(post.media) && post.media.length) {
    return post.media.map(item => {
      if (item.type === 'video') rememberSize(item.fileID, item.width, item.height);
      return { fileID: item.fileID, type: item.type, poster: item.poster || '' };
    });
  }
  return (Array.isArray(post.images) ? post.images : []).map(fileID => ({ fileID, type: 'image', poster: '' }));
}

function publishedMediaType(fileID) {
  if (typeof fileID !== 'string') return '';
  return fileID.match(/^cloud:\/\/[^/?#]+\/square-media\/[\w-]+\/[\w-]+\/[\w-]+\.(jpg|png|webp|mp4)$/)?.[1] || '';
}

function reusablePostMedia(post) {
  if (!post || post.contentType === 'news' || post.repostUnavailable) return [];
  return postMedia(post).filter(item => {
    const type = publishedMediaType(item.fileID);
    return type && (item.type === 'video' ? type === 'mp4' : item.type === 'image' && type !== 'mp4');
  });
}

module.exports = { postMedia, publishedMediaType, reusablePostMedia };
