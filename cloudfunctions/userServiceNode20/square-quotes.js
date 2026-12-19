const { sameScope } = require('./campus');
const { presentation } = require('./campus-business');
const { presentPoll } = require('./square-poll');
const ID = /^p_[a-f0-9]{40}$/;
const sourceId = row => row?.repostPostId || row?.quotePostId;
// 只读取数据库中的当前成品；不保存客户端传来的引用快照或私有原图路径。
function createQuoteReader(db, profilesFor, declarations, excludeBlockedPosts, { readPollVotes, now = () => Date.now() } = {}) {
  return async function quoteViews(rows, viewer, schoolId) {
    const records = new Map();
    let ids = rows.map(sourceId).filter(id => ID.test(id || ''));
    for (let depth = 0; depth < 3 && ids.length; depth++) {
      const missing = [...new Set(ids)].filter(id => !records.has(id));
      for (let start = 0; start < missing.length; start += 20) {
        const batch = missing.slice(start, start + 20);
        const result = await db.collection('square_posts').where({ _id: db.command.in(batch) }).limit(20).get();
        for (const id of batch) records.set(id, null);
        for (const row of result.data) if (sameScope(row, schoolId ? 'campus' : 'square', schoolId) && row.status === 'published') records.set(row._id, row);
      }
      ids = missing.map(id => sourceId(records.get(id))).filter(id => ID.test(id || ''));
    }
    const visible = await excludeBlockedPosts([...records.values()].filter(Boolean), viewer);
    const allowed = new Map(visible.map(row => [row._id, row]));
    const pollIds = visible.filter(row => row.scope === 'square' && row.poll && !row.repostPostId).map(row => row._id);
    const [authors, pollVotes] = await Promise.all([
      profilesFor([...new Set(visible.map(row => row.authorId))]),
      readPollVotes && pollIds.length && viewer ? readPollVotes(pollIds, viewer._id) : Promise.resolve(new Map()),
    ]);
    const currentNow = now();
    function view(id, seen = new Set(), depth = 0) {
      if (!ID.test(id || '')) return null;
      if (depth >= 3 || seen.has(id)) return { _id: id, ...(schoolId ? { scope: 'campus' } : {}), collapsed: true };
      const row = allowed.get(id);
      if (!row) return { _id: id, ...(schoolId ? { scope: 'campus' } : {}), unavailable: true };
      const next = new Set([...seen, id]);
      if (row.repostPostId) {
        const source = view(row.repostPostId, next, depth + 1);
        const { campusBusiness: _business, ...original } = source || {};
        return { ...original, _id: id, repostPostId: row.repostPostId, ...(source?.author?.accountId ? { repostAuthorAccountId: source.author.accountId } : {}),
          author: authors.get(row.authorId), createdAt: row.createdAt, declaration: 'repost' };
      }
      const business = schoolId && presentation(row);
      const poll = !schoolId && row.poll ? presentPoll(row.poll, { viewerId: viewer?._id, authorId: row.authorId, viewerVote: pollVotes.get(row._id) ?? -1, now: currentNow }) : null;
      return { _id: id, ...(schoolId ? { scope: 'campus', campusSection: row.campusSection } : {}), ...(business ? { campusBusiness: business } : {}), ...(poll ? { poll } : {}), author: authors.get(row.authorId), content: row.content || '', images: row.images || [], ...(row.media ? { media: row.media } : {}),
        createdAt: row.createdAt, declaration: declarations.includes(row.declaration) ? row.declaration : 'none',
        ...(row.quotePostId ? { quote: view(row.quotePostId, next, depth + 1) } : {}) };
    }
    return new Map(rows.filter(sourceId).map(row => [row._id, view(sourceId(row), new Set([row._id]))]));
  };
}
module.exports = { createQuoteReader };
