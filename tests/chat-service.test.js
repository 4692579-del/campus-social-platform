const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createChatService}=require('../cloudfunctions/chatServiceNode20/service');
const {hash}=require('../cloudfunctions/chatServiceNode20/direct-messages');
const A='12345678',B='23456789',D='34567890';
const uid=id=>'u_'+hash(id).slice(0,32);
function fixture(check){
  const tables={users:{},user_follows:{},chat_messages:{},chat_member_states:{},chat_conversations:{},account_security:{}};
  for(const accountId of [A,B,D]){
    const _id=uid(accountId);
    tables.users[_id]={_id,accountId,status:'active',role:'user',nickname:'同学',certificationStatus:'unverified'};
  }
  let time=1000,counter=0;
  const db={
    command:{gt:n=>Object.assign(x=>x>n,{and:f=>x=>x>n&&f(x)}),lt:n=>x=>x<n,in:ids=>x=>ids.includes(x)},
    runTransaction:async fn=>({result:await fn(db)}),
    collection(name){
      const table=tables[name];
      if(!table) throw new Error('collection does not exist');
      return {
        doc(id){return {
          get:async()=>({data:structuredClone(table[id])}),
          set:async({data})=>{table[id]={_id:id,...structuredClone(data)};}
        };},
        where(query){
          let rows=Object.values(table).filter(r=>Object.entries(query).every(([k,v])=>typeof v==='function'?v(r[k]):r[k]===v));
          return {
            orderBy(k,dir){rows.sort((a,b)=>(a[k]>b[k]?1:-1)*(dir==='asc'?1:-1));return this;},
            limit(n){rows=rows.slice(0,n);return this;},async get(){return {data:structuredClone(rows)};}
          };
        }
      };
    }
  };
  const call=createChatService(db,{secret:'ab'.repeat(32),now:()=>time,checkText:check || (async text=>text!=='拒绝'),
    upload:async path=>'cloud://'+path,getPrivateMediaUrls:async ids=>Object.fromEntries(ids.map(x=>[x,'signed']))});
  const run=(id,action,args={})=>call({accountId:id===A?B:A,action,...args},{openid:id});
  const send=(id,extra={})=>run(id,'sendChatMessage',{clientMsgId:'m'+(++counter),type:'text',content:'你好',...extra});
  const edge=(from,to,data)=>{tables.user_follows['f_'+hash(uid(from)+':'+uid(to))]=data;};
  const list=(id,args)=>run(id,'listChatMessages',args);
  const inbox=(id,args)=>run(id,'listChatConversations',args);
  return {run,send,edge,tables,list,inbox,advance:ms=>{time+=ms;}};
}
test('私信只认可信身份、有效账号和角色，拒绝自聊和伪造会话',async()=>{
  const {run,tables,send}=fixture();
  assert.equal((await run('', 'getOrCreateDmConversation',{userInfo:{openid:A}})).code,'UNAUTHENTICATED');
  assert.equal((await send(A,{accountId:A})).code,'DM_SELF_FORBIDDEN');
  assert.equal((await send(A,{conversationId:'market_x'})).code,'INVALID_ACTION');
  const u=tables.users[uid(A)];
  u.loginTwoStep=true;
  assert.equal((await send(A,{sessionToken:'fake'})).code,'SECURITY_REAUTH_REQUIRED');
  u.loginTwoStep=false;u.role='bad';
  assert.equal((await send(A)).code,'UNAUTHENTICATED');
  u.role='user';u.status='disabled';
  assert.equal((await send(A)).code,'UNAUTHENTICATED');
});
test('未认证用户陌生人三条，拒绝图片，幂等重发不耗额度，对方回复解锁',async()=>{
  const {send,list}=fixture();
  assert.equal((await send(A,{type:'image',content:'',image:'abc'})).code,'DM_TEXT_ONLY');
  assert.equal((await send(A,{clientMsgId:'one'})).seq,1);
  assert.equal((await send(A,{clientMsgId:'one'})).seq,1);
  assert.equal((await send(A,{clientMsgId:'one',content:'different'})).code,'DM_CONFLICT');
  await send(A);await send(A);
  assert.equal((await send(A)).code,'DM_LIMIT');
  assert.equal((await list(A)).remaining,0);
  assert.equal((await send(B)).seq,4);
  assert.equal((await list(A)).remaining,null);
  assert.equal((await send(A)).seq,5);
});
test('互关可发图，仅参与者获得短期链接，双向拉黑仍能查看历史',async()=>{
  const {edge,send,list}=fixture();
  edge(A,B,{active:true});edge(B,A,{active:true});
  const image=Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9','hex').toString('base64');
  assert.equal((await send(A,{type:'image',content:'',image})).seq,1);
  edge(B,A,{blocked:true});
  assert.equal((await send(A)).code,'DM_BLOCKED_BY_PEER');
  assert.equal((await send(B)).code,'DM_BLOCKED_BY_SELF');
  const r=await list(B,{mediaSeq:[1]});
  assert.equal(r.items[0].url,'signed');
  assert.ok(!JSON.stringify(r).includes(uid(A)));
  assert.deepEqual((await list(D,{mediaSeq:[1]})).items,[]);
});
test('三通道列表隔离，静音与已读各自生效，迟到已读不能吞新消息',async()=>{
  const {send,inbox,run,list,tables}=fixture();
  await send(A);
  assert.equal((await send(A,{channel:'errand'})).code,'INVALID_ACTION');
  tables.chat_member_states.other={_id:'other',userId:uid(B),channel:'market',hidden:false,unreadCount:2};
  assert.deepEqual((await inbox(B,{channel:'market'})).items,[]);
  assert.deepEqual((await inbox(B)).unreadByChannel,{dm:1,market:2,errand:0});
  await run(B,'updateChatConversationState',{muted:true,pinned:true});
  assert.equal((await inbox(B)).totalUnread,2);
  assert.equal((await inbox(A)).items[0].pinned,false);
  await send(A);
  assert.ok((await run(B,'markChatRead',{seq:1})).stale);
  await run(B,'markChatRead',{seq:2});
  assert.equal((await list(A)).peerLastReadSeq,2);
  assert.equal((await inbox(A)).items[0].receipt,'✓✓');
});
test('只允许两分钟内撤回本人消息，撤回清空原文及引用，增量回包通知刷新',async()=>{
  const {send,list,run,advance,inbox}=fixture();
  await send(A);await send(B,{replyTo:1});
  const recall=(id,seq)=>run(id,'recallChatMessage',{seq});
  assert.equal((await recall(B,1)).code,'DM_RECALL');
  advance(120000);
  assert.ok((await recall(A,1)).success);
  const r=await list(B,{afterSeq:2,version:0});
  assert.ok(r.reset);
  assert.equal(r.items[0].content,'');
  assert.equal(r.items[1].quote,null);
  advance(1);
  assert.equal((await recall(B,2)).code,'DM_RECALL');
  await send(A);await recall(A,3);
  assert.equal((await inbox(B)).items[0].preview,'对方撤回了一条消息');
});
test('单方删除、清空水位、重新浮出与前后分页',async()=>{
  const {send,list,run,inbox}=fixture();
  await send(A);await send(B);
  await run(B,'deleteChatMessage',{seq:1});
  assert.equal((await list(B)).items.length,1);
  assert.equal((await list(A)).items.length,2);
  await run(A,'updateChatConversationState',{clear:true});
  assert.equal((await inbox(A)).items.length,0);
  assert.equal((await list(B)).items.length,1);
  await send(B);await send(A);
  const r=await list(A);
  assert.deepEqual(r.items.map(x=>x.seq),[3,4]);
  assert.equal((await inbox(A)).items.length,1);
  assert.deepEqual((await list(A,{afterSeq:3,version:r.version})).items.map(x=>x.seq),[4]);
  assert.deepEqual((await list(A,{beforeSeq:4})).items.map(x=>x.seq),[3]);
});
test('文字按码点计数，审核失败不落库，缺集合给配置提示',async()=>{
  const {send,tables,list}=fixture();
  assert.equal((await send(A,{content:'拒绝'})).code,'TEXT_REJECTED');
  assert.equal((await send(A,{content:'😀'.repeat(501)})).code,'INVALID_MESSAGE');
  assert.equal((await send(A,{content:'😀'.repeat(500)})).seq,1);
  delete tables.chat_messages;
  assert.equal((await list(A)).code,'CHAT_STORAGE_NOT_READY');
});
test('铃铛为通知，聊天页在独立分包',()=>{
  const source=p=>fs.readFileSync('miniprogram/'+p,'utf8');
  assert.match(source('custom-tab-bar/index.js'),/通知.*messages.*bell/);
  assert.match(source('pages/messages/panel.wxml'),/bell-active\.svg[\s\S]*通知功能暂未开放/);
  assert.deepEqual(JSON.parse(source('app.json')).subpackages.find(p=>p.root==='pages/chat').pages,['index','settings']);
});
test('文字审核期间被拉黑，事务内再次校验且不写入',async()=>{
  const f=fixture(async()=>{f.edge(B,A,{blocked:true});return true;});
  assert.equal((await f.send(A)).code,'DM_BLOCKED_BY_PEER');
  assert.deepEqual(f.tables.chat_messages,{});
  assert.deepEqual(f.tables.chat_member_states,{});
});
test('真实会话格式校验签名、撤销状态与安全版本',async()=>{
  const {tables,send}=fixture();
  tables.users[uid(A)].loginTwoStep=true;
  const id='a'.repeat(32);
  const body=Buffer.from(JSON.stringify({kind:'session',uid:uid(A),rev:0,id,exp:2000})).toString('base64url');
  const mac=require('node:crypto').createHmac('sha256',Buffer.from('ab'.repeat(32),'hex')).update('ticket\0'+body).digest('hex');
  const proof={sessionToken:body+'.'+mac};
  assert.equal((await send(A,proof)).seq,1);
  tables.account_security['revoked_'+id]={};
  assert.equal((await send(A,proof)).code,'SECURITY_REAUTH_REQUIRED');
  delete tables.account_security['revoked_'+id];
  tables.users[uid(A)].securityVersion=1;
  assert.equal((await send(A,proof)).code,'SECURITY_REAUTH_REQUIRED');
});
test('列表按当前页顺序增量同步，已读回执也会使摘要失效',async()=>{
  const {send,inbox,run}=fixture();
  await send(A);
  const [first]=(await inbox(A)).items;
  const known={[first.conversationId]:first.etag};
  const next=await inbox(A,{known});
  assert.deepEqual(next.order,[first.conversationId]);
  assert.deepEqual(next.items,[]);
  await run(B,'markChatRead');
  assert.equal((await inbox(A,{known})).items[0].receipt,'✓✓');
});
test('列表请求合并，迟到回包和草稿不会串入下一账号',async()=>{
  let viewer=A, finish;
  const users={getCachedUser:()=>({accountId:viewer}),cloudSession:()=>({}),searchSessionKey:()=>viewer};
  const wx={cloud:{callFunction:()=>new Promise(resolve=>{finish=resolve;})}};
  const chat=require('./helpers/vm-source').loadWxModule('services/chat.js',wx,{require:()=>users});
  const a=chat.list(),key=chat.draft('dm_a');
  assert.equal(chat.list(),a);
  viewer=B;
  finish({result:{success:true,items:[],order:[]}});
  await assert.rejects(a,/登录状态已变更/);
  assert.equal(chat.cached(),null);
  assert.notEqual(chat.draft('dm_a'),key);
});
test('查找聊天记录按关键词、发送人、图片分页检索，严格遵守撤回、单方删除与清空水位',async()=>{
  const {edge,send,run}=fixture();
  edge(A,B,{active:true});edge(B,A,{active:true});
  const image=Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9','hex').toString('base64');
  await send(A,{content:'图书馆三楼见 Hello'}); // seq 1
  await send(B,{content:'hello 好的我带电脑'}); // seq 2
  await send(A,{type:'image',content:'',image}); // seq 3
  await send(B,{content:'今天图书馆人多吗'}); // seq 4
  await send(A,{content:'这条稍后撤回 图书馆'}); // seq 5
  await send(A,{content:'下午两点去图书馆'}); // seq 6
  await send(B,{type:'image',content:'',image}); // seq 7
  await run(A,'recallChatMessage',{seq:5});
  await run(A,'deleteChatMessage',{seq:1});

  const search=(id,args)=>run(id,'searchChatMessages',args);
  // 大小写不敏感、分页无重复无漏项、排除撤回与本人已删
  const p1=await search(A,{query:'图书馆',limit:1});
  assert.equal(p1.success,true);
  assert.deepEqual(p1.items.map(x=>x.seq),[6]);
  assert.equal(p1.hasMore,true);
  assert.equal(p1.nextBeforeSeq,6);
  const p2=await search(A,{query:'图书馆',limit:2,beforeSeq:p1.nextBeforeSeq});
  assert.deepEqual(p2.items.map(x=>x.seq),[4]);
  assert.equal(p2.hasMore,false);

  // 对方仍可见本人单方删除的 seq 1，但不可见已撤回的 seq 5
  const peerHits=await search(B,{query:'图书馆'});
  assert.deepEqual(peerHits.items.map(x=>x.seq),[6,4,1]);

  // 发送人筛选 & 大小写不敏感
  assert.deepEqual((await search(B,{query:'HELLO',sender:'mine'})).items.map(x=>x.seq),[2]);
  assert.deepEqual((await search(B,{query:'HELLO',sender:'peer'})).items.map(x=>x.seq),[1]);

  // 图片检索返回短期签名且支持发送人筛选，不暴露私有 fileID
  const photos=await search(A,{filter:'image'});
  assert.deepEqual(photos.items.map(x=>x.seq),[7,3]);
  assert.ok(photos.items.every(x=>x.url==='signed'));
  assert.ok(!JSON.stringify(photos).includes('cloud://'));
  assert.deepEqual((await search(A,{filter:'image',sender:'mine'})).items.map(x=>x.seq),[3]);

  // 清空后本人不可再搜到水位以下记录，但新消息可搜；对方仍可搜旧记录
  await run(A,'updateChatConversationState',{clear:true});
  assert.deepEqual((await search(A,{query:'图书馆'})).items,[]);
  assert.deepEqual((await search(A,{filter:'image'})).items,[]);
  assert.deepEqual((await search(B,{query:'图书馆'})).items.map(x=>x.seq),[6,4,1]);
  await send(B,{content:'清空后的图书馆新消息'}); // seq 8
  assert.deepEqual((await search(A,{query:'图书馆'})).items.map(x=>x.seq),[8]);

  // 拉黑后仍可检索可见历史，非法参数和超长关键词被拒，第三人查不到双方记录
  edge(B,A,{blocked:true});
  assert.deepEqual((await search(A,{query:'图书馆'})).items.map(x=>x.seq),[8]);
  assert.deepEqual((await search(D,{query:'图书馆'})).items,[]);
  assert.equal((await search(A,{query:'a'.repeat(51)})).code,'INVALID_MESSAGE');
  assert.equal((await search(A,{filter:'video',query:'a'})).code,'INVALID_MESSAGE');
  assert.equal((await search(A,{sender:'other',query:'a'})).code,'INVALID_MESSAGE');
  assert.deepEqual((await search(A,{query:'   '})).items,[]);
});
