const users = require('./user');
let cache, pending, owner, serial = 0;
// Only confirmed messages in the current login session. Never retain signed image URLs.
const recent = new Map();
const opening = new Map();
const removals = new Map();
const changes = new Set();
// Public profile fields already shown on the page that opens a chat. Display only.
const peers = new Map();
// Re-entering a recent chat shows its confirmed tail at once, then syncs in the background.
const SNAPSHOT_TTL = 30*60*1000;
const listeners = new Set();
function observeInbox(listener) {
  listeners.add(listener);
  return ()=>listeners.delete(listener);
}
function notifyInbox(refresh=false) {
  for(const listener of listeners) {
    try { listener(refresh); } catch { /* A hidden panel must not interrupt a write. */ }
  }
}
// Project only the affected conversation onto the latest confirmed list. A failed
// write drops its own projection without undoing changes to other conversations.
function project(list,{id,patch,seq}) {
  if(!list) return list;
  const index=list.items.findIndex(row=>row.peer?.accountId===id);
  if(index<0) return list;
  const prior=list.items[index];
  if(seq!==undefined && (patch.unreadCount===0?prior.seq>seq:seq!==prior.seq)) return list;
  if(patch.seq!==undefined && prior.seq>=patch.seq) return list;
  if(patch.clear && prior.seq>patch.clearedBeforeSeq) return list;
  const items=list.items.slice();
  const row={...prior,...patch,etag:''};
  items[index]=row;
  if(patch.clear) items.splice(index,1);
  else if((patch.pinned!==undefined && prior.pinned!==patch.pinned) || (patch.updatedAt && !row.pinned)){
    items.splice(index,1);
    const at=row.pinned?0:items.findIndex(x=>!x.pinned && x.updatedAt<=row.updatedAt);
    items.splice(at<0?items.length:at,0,row);
  }
  const delta=(row.muted || patch.clear?0:row.unreadCount||0)-(prior.muted?0:prior.unreadCount||0);
  const dm=Math.max(0,(list.unreadByChannel?.dm||0)+delta);
  return {...list,items,unreadByChannel:{...list.unreadByChannel,dm},totalUnread:Math.max(0,(list.totalUnread||0)+delta)};
}
function cached(){
  session();
  let list=cache;
  for(const change of changes) list=project(list,change);
  return list;
}
function commit(change){
  cache=project(cache,change);
  // Discard any inbox read that started before this commit.
  if(pending){pending.invalidated=true;pending=null;}
}
function trackOutgoing(id,row,meta){
  const change={id,patch:{preview:'正在发送…',updatedAt:row.createdAt}};
  if(meta?.conversationId && meta.peer?.accountId===id){
    const {conversationId,peer,pinned,muted}=meta;
    change.local={conversationId,peer,pinned,muted,local:true};
  }
  change.sent=new Promise(resolve=>{change.finish=resolve;});
  changes.add(change);
  notifyInbox();
  return seq=>{
    change.finish();
    session();
    if(!changes.delete(change)) return;
    const first=!!seq && !cache?.items.some(x=>x.peer.accountId===id);
    if(seq){
      if(first && change.local){
        const {conversationId,peer,pinned,muted}=change.local;
        cache ||= {items:[],unreadByChannel:{},totalUnread:0};
        cache={...cache,items:[{conversationId,peer,pinned,muted},...cache.items]};
      }
      const preview=row.type==='image'?'[图片]':Array.from(row.content).slice(0,60).join('');
      commit({id,patch:{seq,preview,updatedAt:row.createdAt}});
    }
    notifyInbox(first);
  };
}
function updateState(id,patch,save,seq){
  const key=session();
  const change={id,patch,seq};
  changes.add(change);
  const task=save().then(result=>{
    if(key!==session()) throw new Error('登录状态已变更');
    if(result.stale) return result;
    for(const field of ['pinned','muted']){
      if(field in patch && result[field]!==patch[field]) throw new Error('会话设置未确认，请重试');
    }
    if(patch.clear) patch.clearedBeforeSeq=result.clearedBeforeSeq;
    commit(change);
    return result;
  }).finally(()=>{
    if(changes.delete(change)) notifyInbox();
  });
  change.task=task;
  notifyInbox();
  return task;
}
function clearConversation(id,conversationId,priorSend){
  const key=session();
  const sends=[...changes].filter(c=>c.id===id && c.sent).map(c=>c.sent);
  if(priorSend) sends.push(priorSend);
  const storageKey=draft(conversationId);
  const original=wx.getStorageSync(storageKey);
  return updateState(id,{clear:true},async()=>{
    if(sends.length) await Promise.allSettled(sends);
    if(key!==session()) throw new Error('登录状态已变更');
    const result=await request('updateChatConversationState',{accountId:id,clear:true});
    if(key===session()){
      try{
        if(wx.getStorageSync(storageKey)!==original) return result;
        wx.removeStorageSync(storageKey);
        trackDraft({conversationId},false);
      }catch{result.draftError=true;}
    }
    return result;
  });
}
function setBlock(id,blocked){
  const patch={blocked:blocked?'DM_BLOCKED_BY_SELF':''};
  const key=session();
  opening.delete(id);
  return updateState(id,patch,async()=>{
    const result=await require('./square').setBlock(id,blocked);
    if(key!==session() || result.blocked!==blocked) throw new Error('拉黑状态未确认，请重试');
    const entry=recent.get(id);
    if(entry) entry.meta={...entry.meta,...patch};
    return result;
  });
}
function forget(id) {
  recent.delete(id);
  opening.delete(id);
}
function session() {
  const key = users.searchSessionKey();
  if (owner !== key) {
    owner = key; cache = pending = null; serial++;
    recent.clear();
    opening.clear();
    removals.clear();
    changes.clear();
    peers.clear();
  }
  return key;
}
function snapshot(id) {
  session();
  let entry = recent.get(id);
  if (entry && Date.now()-entry.time < SNAPSHOT_TTL) {
    for(const change of changes){
      if(change.id!==id || 'preview' in change.patch || (change.seq!==undefined && change.seq!==entry.after)) continue;
      if(change.patch.clear) return null;
      entry={...entry,meta:{...entry.meta,...change.patch}};
    }
    const writes=removals.get(id);
    if (!writes) return entry;
    const items=entry.items.filter(row=>writes.get(row.seq)?.action!=='deleteChatMessage')
      .map(row=>{
        if(writes.has(row.seq)){
          const {seq,clientMsgId,mine,createdAt}=row;
          return {seq,clientMsgId,mine,createdAt,recalled:true};
        }
        return writes.has(row.quote?.seq)?{...row,quote:null}:row;
      });
    return {...entry,items,after:undefined};
  }
  recent.delete(id);
  return null;
}
function prefetch(accountId) {
  if (!accountId || snapshot(accountId)) return;
  // This read never marks messages as read. Only a visible chat can do that.
  return call('listChatMessages',{accountId}).catch(()=>null);
}
function hintPeer(peer) {
  session();
  const accountId=peer?.accountId;
  if (!/^[1-9]\d{7}$/.test(accountId || '') || !peer.nickname) return;
  const {nickname,avatarFileID='',verified=false,officialVerified=false}=peer;
  peers.delete(accountId);
  peers.set(accountId,{accountId,nickname,avatarFileID,verified:!!verified,officialVerified:!!officialVerified});
  if (peers.size>16) peers.delete(peers.keys().next().value);
}
function peerHint(accountId) {
  session();
  return peers.get(accountId) || null;
}
function rememberPhotoSize(id,seq,{photoWidth,photoHeight}){
  session();
  const row=recent.get(id)?.items.find(x=>x.seq===seq && x.type==='image' && !x.recalled);
  if(row) Object.assign(row,{photoWidth,photoHeight});
}
function remember(id, result, prior) {
  const {items,reset,more,before,after,...meta} = result;
  const rows = reset ? items : [...prior.items,...items];
  const tail = rows.slice(-30).map(item=>{
    const row={...item,url:''};
    if(item.type==='image' && !item.recalled){
      const old=prior?.items.find(x=>x.seq===item.seq);
      if(old?.photoWidth) Object.assign(row,{photoWidth:old.photoWidth,photoHeight:old.photoHeight});
    }
    return row;
  });
  recent.delete(id);
  recent.set(id,{time:Date.now(),meta,items:tail,after,
    before:rows.length>30 ? tail[0].seq : reset ? before : prior.before,
    more:rows.length>30 || (reset ? more : prior.more)});
  if (recent.size>8) recent.delete(recent.keys().next().value);
}
function call(action, params = {}) {
  const key = session();
  const id = params.accountId;
  if(action==='updateChatConversationState'){
    const patch={};
    for(const field of ['pinned','muted','clear']) if(typeof params[field]==='boolean') patch[field]=params[field];
    const previous=[...changes].reverse().find(c=>c.id===id && ['pinned','muted'].some(f=>f in patch && f in c.patch));
    return updateState(id,patch,async()=>{
      if(previous) await previous.task.catch(()=>{});
      if(key!==session()) throw new Error('登录状态已变更');
      return request(action,params);
    });
  }
  if(action==='markChatRead') return updateState(id,{unreadCount:0},()=>request(action,params),params.seq);
  if(['listChatMessages','searchChatMessages','getOrCreateDmConversation','sendChatMessage'].includes(action)){
    const waiting=[...changes].filter(c=>c.id===id && ((action!=='sendChatMessage' && c.patch.clear) || 'blocked' in c.patch));
    if(waiting.length) return Promise.allSettled(waiting.map(c=>c.task)).then(()=>{
      if(key!==session()) throw new Error('登录状态已变更');
      return call(action,params);
    });
  }
  if (action==='deleteChatMessage' || action==='recallChatMessage') {
    const writes=removals.get(id) || new Map();
    const active=writes.get(params.seq);
    if (active) return active.action===action?active.task:Promise.reject(new Error('该消息正在处理中'));
    opening.delete(id);
    const patch={preview:action==='recallChatMessage'?'你撤回了一条消息':''};
    const task=updateState(id,patch,()=>request(action,params),params.seq).finally(()=>{
      writes.delete(params.seq);
      if (!writes.size && removals.get(id)===writes) removals.delete(id);
    });
    writes.set(params.seq,{action,task});
    removals.set(id,writes);
    return task;
  }
  // A reopened page must not read the old server row during a recall or deletion.
  if ((action==='listChatMessages' || action==='searchChatMessages') && removals.has(id)) {
    return Promise.allSettled(Array.from(removals.get(id).values(),write=>write.task)).then(()=>{
      if (key!==session()) throw new Error('登录状态已变更');
      return call(action,params);
    });
  }
  if (action!=='listChatMessages' || params.beforeSeq!==undefined || params.mediaSeq) {
    return request(action,params);
  }
  const prior = recent.get(id);
  const cursor = JSON.stringify([params.afterSeq,params.version]);
  if (opening.get(id)?.cursor===cursor) return opening.get(id).task;
  const confirmedFlags={};
  const task = request(action,params).then(result=>{
    if (opening.get(id)?.task!==task) throw new Error('会话已更新，请重试');
    Object.assign(result,confirmedFlags);
    if (result.reset || (prior && prior.after===params.afterSeq && prior.meta.version===params.version)) {
      remember(id,result,prior);
    }
    return result;
  }).finally(()=>{if(opening.get(id)?.task===task) opening.delete(id);});
  opening.set(id,{cursor,task,confirmedFlags});
  return task;
}
async function request(action, params) {
  const key = session(), viewer = users.getCachedUser()?.accountId;
  if (!viewer) throw new Error('请先登录');
  const proof=users.cloudSession();
  let result;
  try{
    ({result}=await wx.cloud.callFunction({ name:'chatServiceNode20',
      data:{ channel:'dm', ...params, action, viewer, ...proof } }));
  }catch(err){
    if(session()!==key) throw new Error('登录状态已变更');
    if(action!=='sendChatMessage' || params.type!=='image') throw new Error('连接失败，请稍后重试');
    // Never expose request bodies, tokens or signed URLs in diagnostics.
    const detail=[err?.errMsg,err?.message,err?.errCode,err?.statusCode,err?.code,
      err?.cause?.errMsg,err?.cause?.message,err?.cause?.errCode,typeof err==='string'?err:''].join(' ');
    const number=detail.match(/-\d{5,8}\b/)?.[0] || [err?.errCode,err?.code,err?.statusCode].find(n=>/^-?\d{1,8}$/.test(n));
    const suffix=number?'（'+number+'）':'';
    const sizeError=/\b413\b|(?:payload|request body|entity|\bdata\b|data size|request size|参数大小|请求体|数据大小).{0,50}(?:too (?:large|long|big)|exceed|limit|过大|超出|超过)|exceed.{0,30}(?:request size|payload|data size|max(?:imum)? size)/i;
    if(sizeError.test(detail.replace(/[_-]+/g,' '))){
      throw Object.assign(new Error('图片请求过大，请换一张较小的图片'+suffix),{code:'IMAGE_PAYLOAD_LIMIT'});
    }
    const timeout=/time[\s_-]*out|timed out|超时/i.test(detail);
    const network=/network|connection reset|socket hang up|网络/i.test(detail);
    const message=timeout?'图片发送超时':network?'网络连接失败':'图片发送请求失败';
    const hint=suffix || '（'+Math.ceil((params.image?.length||0)/1024)+'KB）';
    throw Object.assign(new Error(message+hint+'，点击感叹号重试'),{retryable:timeout||network});
  }
  if (session() !== key) throw new Error('登录状态已变更');
  if (!result?.success) {
    if (result?.code==='DM_UNAVAILABLE') forget(params.accountId);
    if (result?.code === 'SECURITY_REAUTH_REQUIRED' && proof.sessionToken===users.cloudSession().sessionToken) users.rejectSession(result.code);
    throw Object.assign(new Error(result?.message || '聊天暂不可用'), { code:result?.code });
  }
  // A poll started before a send cannot confirm that send, even with the same cursor.
  if (action==='sendChatMessage') opening.delete(params.accountId);
  if(action==='markChatRead' && !result.stale){
    const entry=recent.get(params.accountId);
    if(entry && entry.after===params.seq) entry.meta={...entry.meta,unreadCount:0};
  }
  if (action==='updateChatConversationState' && !params.clear) {
    const id=params.accountId, entry=recent.get(id), reading=opening.get(id);
    for(const field of ['pinned','muted']){
      if(typeof params[field]!=='boolean' || typeof result[field]!=='boolean') continue;
      if(entry) entry.meta={...entry.meta,[field]:result[field]};
      if(reading) reading.confirmedFlags[field]=result[field];
      try{
        const rows=draftRows();
        const local=rows.find(x=>x.peer.accountId===id);
        if(local){
          local[field]=result[field];
          wx.setStorageSync(draft('dm-index'),rows);
        }
      }catch{ /* The cloud setting is authoritative even if local storage is unavailable. */ }
    }
  }
  if (action==='recallChatMessage' || action==='deleteChatMessage' ||
      (action==='updateChatConversationState' && params.clear)) forget(params.accountId);
  return result;
}
function list(offset=0,force=false) {
  session();
  if (!force && pending?.offset===offset) return pending.task;
  const n = ++serial;
  const ticket={offset};
  const prior = cache?.items || [];
  const known = Object.fromEntries(prior.slice(offset,offset+20).map(x=>[x.conversationId,x.etag]));
  const task = call('listChatConversations',{offset,known}).then(r=>{
    if (n!==serial) return null;
    if(ticket.invalidated) return list(0,true);
    const byId = new Map([...prior,...r.items].map(x=>[x.conversationId,x]));
    const rows = [...prior.slice(0,offset),...r.order.map(id=>byId.get(id)).filter(Boolean)];
    cache = {...r,items:[...new Map(rows.map(x=>[x.conversationId,x])).values()]};
    return cached();
  }).finally(()=>{ if (n===serial) pending=null; });
  ticket.task=task;
  pending=ticket;
  return task;
}
function draft(id) { return 'chat:'+users.getCachedUser()?.accountId+':'+id; }
// 首条消息发出前只有本机草稿。单独保存真实收件人，绝不生成服务端消息或回执。
function draftRows(){
  return wx.getStorageSync(draft('dm-index')) || [];
}
function visibleDrafts(){
  session();
  let list={items:draftRows()};
  for(const change of changes){
    if(change.local && !list.items.some(x=>x.conversationId===change.local.conversationId)){
      list.items=[change.local,...list.items];
    }
    list=project(list,change);
  }
  return list.items;
}
function trackDraft({conversationId,peer,pinned=false,muted=false},keep){
  const rows=draftRows().filter(x=>x.conversationId!==conversationId);
  if(keep) rows.unshift({conversationId,peer,pinned,muted,updatedAt:Date.now(),preview:'',local:true});
  wx.setStorageSync(draft('dm-index'),rows);
}
async function badge(shell) {
  if (!users.getCachedUser()) await users.restore({force:false}).catch(()=>null);
  if (!shell.shellVisible) return;
  if (!users.getCachedUser()) { shell.selectComponent('#shell-dock')?.setData({chatUnread:0}); return; }
  const current=cached();
  if(current) shell.selectComponent('#shell-dock')?.setData({chatUnread:current.totalUnread});
  const result = await list().catch(()=>null);
  if (result && shell.shellVisible) shell.selectComponent('#shell-dock')?.setData({chatUnread:cached()?.totalUnread||0});
}
module.exports = { session,editVersion:users.getSessionVersion,call,list,draft,draftRows:visibleDrafts,trackDraft,trackOutgoing,badge,snapshot,prefetch,hintPeer,peerHint,cached,observeInbox,clearConversation,setBlock,rememberPhotoSize };
