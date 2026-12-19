const test=require('node:test');
const assert=require('node:assert/strict');
const {loadWxModule,runSource}=require('./helpers/vm-source');

async function fixture(){
  let owner='a',page;
  const calls=[],storage=new Map(),previews=[];
  const users={searchSessionKey:()=>owner,getCachedUser:()=>({accountId:owner}),cloudSession:()=>({})};
  const wx={
    getWindowInfo:()=>({windowHeight:800}),getStorageSync:k=>storage.get(k)||'',
    setStorageSync:(k,v)=>storage.set(k,v),removeStorageSync:k=>storage.delete(k),
    previewImage:r=>previews.push(r),
    cloud:{callFunction:({data})=>new Promise(resolve=>calls.push({data,finish:r=>resolve({result:{success:true,...r}})}))}
  };
  const square={setBlock:()=>new Promise(resolve=>calls.push({finish:resolve}))};
  const chat=loadWxModule('services/chat.js',wx,{require:id=>id==='./square'?square:users});
  const meta={peer:{accountId:'b'},conversationId:'dm',unreadCount:3,pinned:false,muted:false};
  const list=chat.list();
  calls.shift().finish({items:[{peer:{accountId:'c'},conversationId:'other',updatedAt:2},
    {...meta,seq:4,preview:'旧消息',updatedAt:1}],order:['other','dm'],unreadByChannel:{dm:3},totalUnread:3});
  await list;
  const open=chat.call('listChatMessages',{accountId:'b'});
  calls.shift().finish({...meta,items:[{type:'text',seq:4,content:'旧消息',createdAt:1}],after:4,reset:true});
  await open;
  runSource('miniprogram/pages/chat/index.js',{wx,Page:p=>{page=p;},clearTimeout(){},setTimeout(){},
    require:id=>id==='../../services/chat'?chat:{readTabLayout:()=>({}),readGlassMaterial:()=>''}});
  page.setData=(patch,done)=>{Object.assign(page.data,patch);done?.();};
  page.onLoad({accountId:'b'});
  page.visible=true;
  return {chat,page,calls,storage,previews,switchUser:()=>{owner='z';}};
}

test('置顶立即排序，免打扰即时扣减角标，失败只恢复对应字段',async()=>{
  const {chat,calls}=await fixture();
  const pin=chat.call('updateChatConversationState',{accountId:'b',pinned:true});
  const mute=chat.call('updateChatConversationState',{accountId:'b',muted:true});
  assert.equal(chat.cached().items[0].conversationId,'dm');
  assert.equal(chat.cached().totalUnread,0);
  assert.equal(chat.snapshot('b').meta.muted,true);
  calls[0].finish({pinned:true});
  await pin;
  calls[1].finish({success:false});
  await assert.rejects(mute);
  assert.equal(chat.cached().totalUnread,3);
  assert.equal(chat.cached().items[0].pinned,true);
  assert.equal(chat.snapshot('b').meta.muted,false);
});

test('过期已读请求不消除新消息角标，服务端拒绝后恢复未读',async()=>{
  const {chat,calls}=await fixture();
  const mark=seq=>chat.call('markChatRead',{accountId:'b',seq});
  const old=mark(3);
  assert.equal(chat.cached().totalUnread,3);
  calls.shift().finish({stale:true});
  await old;
  const latest=mark(4);
  assert.equal(chat.cached().totalUnread,0);
  calls.shift().finish({stale:true});
  await latest;
  assert.equal(chat.cached().totalUnread,3);
});

test('清空时立即移除列表和气泡，失败恢复记录且保留新输入',async()=>{
  const {chat,page,calls}=await fixture();
  page.change('旧草稿');
  const clear=page.clearHistory();
  assert.equal(page.data.rows.length,0);
  assert.equal(chat.cached().items.length,1);
  assert.equal(chat.snapshot('b'),null);
  assert.equal(chat.draftRows().length,0);
  page.change('新内容');
  calls.shift().finish({success:false});
  await assert.rejects(clear);
  assert.equal(page.messages[0].content,'旧消息');
  assert.equal(page.value,'新内容');
  assert.equal(chat.cached().items.length,2);
});

test('清空成功不会删除后写入的草稿，重新打开不能看到旧消息',async()=>{
  const {chat,page,calls,storage}=await fixture();
  page.change('旧草稿');
  const clear=page.clearHistory();
  page.change('新草稿');
  calls.shift().finish({clearedBeforeSeq:4});
  await clear;
  assert.equal(storage.get(page.key),'新草稿');
  assert.equal(chat.snapshot('b'),null);
  assert.equal(chat.cached().items.length,1);
});

test('拉黑立即更新，未确认恢复原状态，切换账号隔离迟到结果',async()=>{
  const {chat,calls,switchUser}=await fixture();
  const task=chat.setBlock('b',true);
  assert.equal(chat.snapshot('b').meta.blocked,'DM_BLOCKED_BY_SELF');
  calls.shift().finish({blocked:false});
  await assert.rejects(task);
  assert.ok(!chat.snapshot('b').meta.blocked);
  const clear=chat.clearConversation('b','dm');
  switchUser();
  calls.shift().finish({});
  await assert.rejects(clear);
  assert.equal(chat.cached(),null);
});

test('发送时列表先显示进行中，失败回退，已确认后显示真实文本',async()=>{
  const {chat}=await fixture();
  const send=()=>chat.trackOutgoing('b',{createdAt:3,type:'text',content:'新消息'});
  const finish=send();
  assert.equal(chat.cached().items[0].preview,'正在发送…');
  finish();
  assert.equal(chat.cached().items[1].preview,'旧消息');
  send()(5);
  assert.equal(chat.cached().items[0].preview,'新消息');
});

test('本地图片即开，私信图片点击后立即反馈并等新授权',async()=>{
  const {page,calls,previews}=await fixture();
  const click=seq=>page.preview({currentTarget:{dataset:{seq}}});
  page.pending=[{seq:'local',url:'temp'}];
  await click('local');
  assert.equal(previews[0].current,'temp');
  page.messages=[{type:'image',seq:4,url:'old'}];
  const preview=click(4);
  assert.ok(page.data.loadingAction);
  assert.equal(previews.length,1);
  calls.shift().finish({items:[{seq:4,url:'fresh'}]});
  await preview;
  assert.equal(previews[1].current,'fresh');
  assert.equal(page.data.loadingAction,'');
});

test('首条消息未确认时仅展示正在发送，成功后回填摘要',async()=>{
  const {chat}=await fixture();
  const finish=chat.trackOutgoing('d',{createdAt:5,type:'image'},{conversationId:'new',peer:{accountId:'d'}});
  assert.equal(chat.draftRows()[0].preview,'正在发送…');
  assert.equal(chat.cached().items.length,2);
  finish(1);
  assert.equal(chat.draftRows().length,0);
  assert.equal(chat.cached().items[0].preview,'[图片]');
});

test('发送中返回列表删除会话，界面先隐藏，写入排在发送之后',async()=>{
  const {chat,calls}=await fixture();
  const finish=chat.trackOutgoing('b',{createdAt:5,type:'text',content:'发送中'});
  const clearing=chat.clearConversation('b','dm');
  assert.equal(chat.cached().items.length,1);
  assert.equal(calls.length,0);
  finish(5);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls[0].data.clear,true);
  calls[0].finish({clearedBeforeSeq:5});
  await clearing;
  assert.equal(chat.cached().items.length,1);
});
