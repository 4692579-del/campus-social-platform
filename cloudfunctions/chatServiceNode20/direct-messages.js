const crypto = require('crypto');
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const C = 'chat_conversations', S = 'chat_member_states', M = 'chat_messages';
const read = async (db, table, id) => (await db.collection(table).doc(id).get()).data || null;
function put(db, table, id, row) {
  const data = { ...row };
  delete data._id;
  return db.collection(table).doc(id).set({ data });
}
function profile({accountId,nickname,avatarFileID,officialVerified,role,schoolId,schoolName,certificationStatus}) {
  const verified = role === 'student' && !!schoolId && certificationStatus === 'approved';
  return { accountId,nickname,avatarFileID,officialVerified:!!officialVerified,verified,schoolName:verified ? schoolName : '' };
}
function summary(m) {
  const {seq,senderId,type,createdAt,recalled} = m;
  return {seq,senderId,type,createdAt,recalled,preview: recalled ? '' : type === 'image' ? '[图片]' : Array.from(m.content).slice(0,60).join('')};
}
function flags(s) {
  return { pinned:s.pinned, muted:s.muted, unreadCount:s.unreadCount, clearedBeforeSeq:s.clearedBeforeSeq };
}
async function inbox(db,uid,channel,offset,active,known) {
  const unreadByChannel = { dm:0, market:0, errand:0 };
  const rows = [];
  let cursor = '';
  for (;;) {
    const where = { userId:uid, hidden:false };
    if (cursor) where._id = db.command.gt(cursor);
    const {data} = await db.collection(S).where(where).orderBy('_id','asc').limit(100).get();
    for (const s of data) {
      if (!Object.hasOwn(unreadByChannel,s.channel)) continue;
      if (!s.muted) unreadByChannel[s.channel] += s.unreadCount;
      if (s.channel === channel && channel === 'dm') rows.push(s);
    }
    if (data.length < 100) break;
    cursor = data[data.length-1]._id;
  }
  rows.sort((a,b)=>b.pinnedAt-a.pinnedAt || b.updatedAt-a.updatedAt || a._id.localeCompare(b._id));
  const items = await Promise.all(rows.slice(offset,offset+20).map(async s=>{
    const user = await read(db,'users',s.peerId);
    if (!active(user)) return null;
    const other = await read(db,S,s.conversationId+':'+s.peerId);
    const last = s.lastMessage, mine = last?.senderId === uid;
    return { ...flags(s), conversationId:s.conversationId,peer:profile(user),updatedAt:s.updatedAt,
      seq:s.seq, preview:last?.recalled ? (mine?'你':'对方')+'撤回了一条消息' : last?.preview || '',
      receipt:mine && !last.recalled ? (other?.lastReadSeq >= last.seq ? '✓✓':'✓') : '' };
  }));
  const page=items.filter(Boolean).map(item=>({...item,etag:hash(JSON.stringify(item)).slice(0,24)}));
  const order=page.map(item=>item.conversationId);
  return {order,items:page.filter(item=>known?.[item.conversationId]!==item.etag), unreadByChannel,totalUnread:Object.values(unreadByChannel).reduce((a,b)=>a+b,0),
    next:offset+20 < rows.length ? offset+20 : null};
}
async function directMessages(db,e,me,opt) {
  const { fail,active,now } = opt, {action,channel='dm',accountId,offset=0} = e;
  const uid = me._id;
  if (!['dm','market','errand'].includes(channel)) fail('INVALID_ACTION');
  if (action === 'listChatConversations' && Number.isSafeInteger(offset) && offset>=0) return inbox(db,uid,channel,offset,active,e.known);
  if (channel !== 'dm' || !['getOrCreateDmConversation','listChatMessages','searchChatMessages','sendChatMessage','markChatRead',
    'updateChatConversationState','recallChatMessage','deleteChatMessage'].includes(action)) fail('INVALID_ACTION');
  if (typeof accountId !== 'string' || !/^[1-9]\d{7}$/.test(accountId)) fail('DM_UNAVAILABLE');
  const peer = (await db.collection('users').where({accountId}).limit(1).get()).data[0];
  if (!active(peer)) fail('DM_UNAVAILABLE');
  const pid = peer._id;
  if (pid === uid) fail('DM_SELF_FORBIDDEN');
  const participantIds = [uid,pid].sort(), id = 'dm_'+hash(participantIds.join(':'));
  if (e.conversationId && e.conversationId !== id) fail('INVALID_ACTION');
  const mid = seq => 'm_'+hash(id+':'+seq);
  const state = async (scope,userId,peerId) => await read(scope,S,id+':'+userId) ||
    { userId,peerId,channel,conversationId:id,unreadCount:0,lastReadSeq:0,pinned:false,pinnedAt:0,
      muted:false,hidden:true,clearedBeforeSeq:0,updatedAt:0,seq:0 };
  async function context(scope) {
    const c = await read(scope,C,id) || {channel,participantIds,seq:0,dmUnlocked:false,updatedAt:0};
    const s = await state(scope,uid,pid), other = await state(scope,pid,uid);
    const edge = (a,b) => read(scope,'user_follows','f_'+hash(a+':'+b));
    const a = await edge(uid,pid), b = await edge(pid,uid);
    const mutual = !!(a?.active && b?.active);
    const blocked = a?.blocked ? 'DM_BLOCKED_BY_SELF' : b?.blocked ? 'DM_BLOCKED_BY_PEER' : '';
    const limited = !mutual && !c.dmUnlocked;
    const remaining = limited ? Math.max(0,3-(s.sent || 0)) : null;
    return { c,s,other,meta:{ ...flags(s),conversationId:id,peer:profile(peer),mutual,following:!!a?.active,
      blocked,remaining,peerLastReadSeq:other.lastReadSeq,version:c.version || 0 } };
  }
  const visible = (m,s) => m && m.seq > s.clearedBeforeSeq && !m.deletedBy.includes(uid);
  if (action === 'getOrCreateDmConversation' || action === 'listChatMessages') {
    const {meta,c,s} = await context(db);
    if (action === 'getOrCreateDmConversation') return meta; // 首次发送才落库
    const {afterSeq=0,beforeSeq=c.seq+1} = e;
    if (![afterSeq,beforeSeq].every(x=>Number.isSafeInteger(x)&&x>=0)) fail('INVALID_MESSAGE');
    const incremental = e.afterSeq !== undefined && (e.version === undefined || e.version === meta.version);
    const floor = Math.max(s.clearedBeforeSeq,incremental ? afterSeq : 0);
    const media = Array.isArray(e.mediaSeq) && e.mediaSeq.length<=30 && e.mediaSeq.every(Number.isSafeInteger);
    const seq = media ? db.command.in(e.mediaSeq) : db.command.gt(floor).and(db.command.lt(Math.min(c.seq+1,beforeSeq)));
    const {data} = await db.collection(M).where({conversationId:id,channel,seq}).orderBy('seq',incremental?'asc':'desc').limit(30).get();
    const rows = data.filter(m=>visible(m,s)).sort((a,b)=>a.seq-b.seq);
    const ids = rows.map(m=>m.imageFileID).filter(Boolean);
    const urls = ids.length ? await opt.getPrivateMediaUrls(ids) : {};
    const items = await Promise.all(rows.map(async m=>{
      const {seq,clientMsgId,type,content,recalled,createdAt,replyTo} = m;
      const original = replyTo && await read(db,M,mid(replyTo));
      const quote = visible(original,s) && !original.recalled ? { seq:replyTo,mine:original.senderId===uid,preview:summary(original).preview } : null;
      return {seq,clientMsgId,type,content,recalled,createdAt,mine:m.senderId===uid,quote,url:urls[m.imageFileID] || ''};
    }));
    return {...meta,items,reset:!incremental && !e.beforeSeq,more:data.length===30,
      before:data.length ? Math.min(...data.map(m=>m.seq)) : 0,
      after:incremental && data.length===30 ? data[data.length-1].seq : c.seq};
  }
  if (action === 'searchChatMessages') {
    const {meta,c,s} = await context(db);
    const filter = e.filter === undefined ? 'all' : e.filter;
    const sender = e.sender === undefined ? 'all' : e.sender;
    const beforeSeq = e.beforeSeq === undefined ? c.seq + 1 : e.beforeSeq;
    const limit = e.limit === undefined ? 20 : e.limit;
    if (!['all','text','image'].includes(filter) || !['all','mine','peer'].includes(sender) ||
      !Number.isSafeInteger(beforeSeq) || beforeSeq < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 30) {
      fail('INVALID_MESSAGE');
    }
    const rawQuery = typeof e.query === 'string' ? e.query.trim() : '';
    if (Array.from(rawQuery).length > 50) fail('INVALID_MESSAGE');
    if (filter !== 'image' && !rawQuery) {
      return { items: [], hasMore: false, nextBeforeSeq: 0, version: meta.version };
    }
    const needle = rawQuery.toLowerCase();
    const floor = s.clearedBeforeSeq;
    let cursor = Math.min(c.seq + 1, beforeSeq);
    const matched = [];
    let exhausted = cursor <= floor + 1;
    for (let batch = 0; batch < 10 && !exhausted && matched.length <= limit; batch++) {
      const seq = db.command.gt(floor).and(db.command.lt(cursor));
      const {data} = await db.collection(M).where({conversationId:id,channel,seq}).orderBy('seq','desc').limit(100).get();
      if (!data.length) { exhausted = true; break; }
      for (const m of data) {
        if (m.seq < cursor) cursor = m.seq;
        if (!visible(m,s) || m.recalled) continue;
        if (sender === 'mine' && m.senderId !== uid) continue;
        if (sender === 'peer' && m.senderId !== pid) continue;
        if (filter === 'image') {
          if (m.type !== 'image') continue;
        } else if (m.type !== 'text' || !String(m.content || '').toLowerCase().includes(needle)) {
          continue;
        }
        matched.push(m);
        if (matched.length > limit) break;
      }
      if (data.length < 100 && matched.length <= limit) exhausted = true;
      if (cursor <= floor + 1) exhausted = true;
    }
    const hasMore = matched.length > limit || !exhausted;
    const pageRows = matched.slice(0, limit);
    const nextBeforeSeq = matched.length > limit
      ? pageRows[pageRows.length - 1].seq
      : (hasMore ? cursor : 0);
    const ids = pageRows.map(m => m.imageFileID).filter(Boolean);
    const urls = ids.length ? await opt.getPrivateMediaUrls(ids) : {};
    const items = pageRows.map(m => ({
      seq: m.seq,
      type: m.type,
      content: m.content || '',
      createdAt: m.createdAt,
      mine: m.senderId === uid,
      url: urls[m.imageFileID] || '',
    }));
    return { items, hasMore, nextBeforeSeq, version: meta.version };
  }
  const sending = action === 'sendChatMessage';
  const {clientMsgId,type,content='',replyTo=0} = e;
  let imageFileID='',receipt,signature;
  function allowed(meta) {
    if (meta.blocked) fail(meta.blocked);
    if (meta.remaining === 0) fail('DM_LIMIT');
    if (meta.remaining !== null && type==='image') fail('DM_TEXT_ONLY');
  }
  if (sending) {
    if (typeof clientMsgId!=='string' || !/^[\w-]{1,80}$/.test(clientMsgId) || !['text','image'].includes(type) ||
      !Number.isSafeInteger(replyTo) || replyTo<0 || typeof content!=='string' ||
      (type==='text' ? !content.trim() || Array.from(content).length>500 : content || typeof e.image!=='string' || e.image.length>1200000)) fail('INVALID_MESSAGE');
    receipt = 'r_'+hash(id+':'+uid+':'+clientMsgId);
    signature = hash(JSON.stringify([type,content,replyTo,type==='image'?e.image:'']));
    const prior = await read(db,M,receipt);
    if (prior) {
      if (prior.signature!==signature) fail('DM_CONFLICT');
      return {seq:prior.acceptedSeq};
    }
    allowed((await context(db)).meta);
    // 外部调用不在可重试的数据库事务内执行，事务内重验所有关系和配额。
    if (type==='text') {
      if (!await opt.checkText(content,opt.openid)) fail('TEXT_REJECTED');
    } else {
      const bytes = Buffer.from(e.image,'base64');
      const jpg = bytes.subarray(0,3).toString('hex')==='ffd8ff' && bytes.subarray(-2).toString('hex')==='ffd9';
      const png = bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a' && bytes.toString('ascii',12,16)==='IHDR';
      if (bytes.length<16 || !(jpg || png)) fail('INVALID_MESSAGE');
      imageFileID = await opt.upload('chat-media/'+id+'/'+uid+'/'+signature+(jpg?'.jpg':'.png'),bytes);
      if (!imageFileID) fail('INVALID_MESSAGE');
    }
  }
  const result = await db.runTransaction(async tx=>{
    await opt.authenticate(tx);
    const current = await read(tx,'users',pid);
    if (!active(current) || current.accountId!==accountId) fail('DM_UNAVAILABLE');
    const {s,other,c,meta} = await context(tx);
    const time = now();
    const save = member=>put(tx,S,id+':'+member.userId,member);
    if (sending) {
      const prior = await read(tx,M,receipt);
      if (prior) {
        if (prior.signature!==signature) fail('DM_CONFLICT');
        return {seq:prior.acceptedSeq};
      }
      allowed(meta);
      if (replyTo) {
        const original = await read(tx,M,mid(replyTo));
        if (!visible(original,s) || original.recalled) fail('INVALID_MESSAGE');
      }
      const seq = ++c.seq;
      const m = {conversationId:id,channel,seq,clientMsgId,senderId:uid,receiverId:pid,type,content,imageFileID,replyTo,
        recalled:false,recalledAt:0,deletedBy:[],createdAt:time};
      s.sent = (s.sent || 0)+1;
      if (other.sent) c.dmUnlocked = true;
      c.lastMessage = summary(m);
      c.updatedAt = time;
      for (const member of [s,other]) Object.assign(member,{seq,hidden:false,updatedAt:time,lastMessage:c.lastMessage});
      other.unreadCount++;
      await put(tx,M,receipt,{signature,acceptedSeq:seq});
      await put(tx,M,mid(seq),m);
      await put(tx,C,id,c);
      await save(s);
      await save(other);
      return {seq};
    }
    if (action==='markChatRead') {
      if (e.seq !== undefined && e.seq !== c.seq) return {stale:true};
      s.lastReadSeq = c.seq;
      s.unreadCount = 0;
    } else if (action==='updateChatConversationState') {
      if (typeof e.pinned==='boolean') Object.assign(s,{pinned:e.pinned,pinnedAt:e.pinned?time:0});
      if (typeof e.muted==='boolean') s.muted=e.muted;
      if (e.clear===true) {
        Object.assign(s,{hidden:true,clearedBeforeSeq:c.seq,lastReadSeq:c.seq,unreadCount:0,lastMessage:null});
        c.version=(c.version||0)+1;
        await put(tx,C,id,c);
      }
    } else {
      if (!Number.isSafeInteger(e.seq)) fail('INVALID_MESSAGE');
      const m = await read(tx,M,mid(e.seq));
      if (!visible(m,s)) fail('INVALID_MESSAGE');
      const recall = action==='recallChatMessage';
      if (recall) {
        if (m.senderId!==uid || time-m.createdAt>120000 || m.recalled) fail('DM_RECALL');
        Object.assign(m,{recalled:true,recalledAt:time,content:'',imageFileID:'',replyTo:0});
        for (const row of [c,s,other]) if (row.lastMessage?.seq===m.seq) row.lastMessage=summary(m);
        await save(other);
      } else {
        m.deletedBy.push(uid);
        if (m.senderId!==uid && m.seq>s.lastReadSeq) s.unreadCount=Math.max(0,s.unreadCount-1);
        if (s.lastMessage?.seq===m.seq) s.lastMessage=null;
      }
      c.version=(c.version||0)+1;
      await put(tx,M,mid(m.seq),m);
      await put(tx,C,id,c);
    }
    await save(s);
    return flags(s);
  });
  return result.result || result;
}
module.exports = {directMessages,hash,read};
