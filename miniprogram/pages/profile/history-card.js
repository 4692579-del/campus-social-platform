const { cachedSize } = require('../../utils/post-image-layout');

const PRESS_MS = 230;
const RENDER_GRACE_MS = 24;
const pressMotionStyle = `--history-card-press-ms:${PRESS_MS}ms;`;

function pressPeakDelay(touch, id, now) {
  const elapsed = touch?.id === id ? now - touch.at : 0;
  return Math.max(0, PRESS_MS - elapsed) + RENDER_GRACE_MS;
}

const emptyColumns = () => [{ key: 'left', cards: [] }, { key: 'right', cards: [] }];

function coverHeight(size, video, cover) {
  const aspect = size ? Math.max(.75, Math.min(1.6, size.height / size.width)) : video ? .85 : cover ? 1.12 : .72;
  return Math.round(355 * aspect);
}

function cardFor(post, readSize = cachedSize) {
  const first = post.media?.[0];
  const video = first?.type === 'video';
  const cover = video ? first.poster || '' : first?.fileID || post.images?.[0] || '';
  const size = first?.width && first?.height ? first : cover && readSize(cover);
  const title = (post.title || post.content || post.quote?.content || '').trim().replace(/\s+/g, ' ');
  return { _id: post._id, cover, video, title, height: coverHeight(size, video, cover), author: post.author || {},
    liked: Boolean(post.liked), likeCount: post.likeCount || 0 };
}

function columnsFor(posts, existing, readSize) {
  const columns = emptyColumns(), heights = [0, 0], sides = new Map();
  existing.forEach((column, index) => column.cards.forEach(card => sides.set(card._id, index)));
  for (const post of posts) {
    const card = cardFor(post, readSize);
    const index = sides.get(card._id) ?? (heights[0] <= heights[1] ? 0 : 1);
    columns[index].cards.push(card);
    heights[index] += card.height + (card.cover || card.video ? 140 : 70);
  }
  return columns;
}

module.exports = { emptyColumns, coverHeight, cardFor, columnsFor, pressMotionStyle, pressPeakDelay, RENDER_GRACE_MS };
