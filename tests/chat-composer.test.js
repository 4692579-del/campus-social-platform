const test = require('node:test');
const assert = require('node:assert/strict');
const { runSource } = require('./helpers/vm-source');

function chatFixture(platform='devtools'){
  const requests=[];
  let owner='viewer';
  const users={getCachedUser:()=>({accountId:owner}),searchSessionKey:()=>owner,cloudSession:()=>({})};
  const wx={
    getDeviceInfo:()=>({platform}),
    getWindowInfo:()=>({windowHeight:800}),getStorageSync:()=>'',setStorageSync(){},removeStorageSync(){},
    cloud:{callFunction:({data})=>new Promise(resolve=>requests.push({data,finish:result=>resolve({result:{success:true,...result}})}))}
  };
  const chat=require('./helpers/vm-source').loadWxModule('services/chat.js',wx,{require:()=>users});
  function open(){
    let page;
    runSource('miniprogram/pages/chat/index.js',{
      Page(p){page=p;},wx,clearTimeout(){},setTimeout(){},
      require:id=>id==='../../services/chat'?chat:{readTabLayout:()=>({}),readGlassMaterial:()=>''}
    });
    page.setData=(patch,done)=>{
      for(const [key,value] of Object.entries(patch)){
        const match=/^rows\[(\d+)\](?:\.(\w+))?$/.exec(key);
        if(!match) page.data[key]=value;
        else if(match[2]) page.data.rows[match[1]][match[2]]=value;
        else page.data.rows[match[1]]=value;
      }
      done?.();
    };
    page.onLoad({accountId:'23456789'});
    page.visible=true;
    return page;
  }
  return {chat,requests,open,wx,switchUser(){owner='other';}};
}

test('送达标记只跟随云端已确认的本人消息，重进、撤回和删除后重新定位',async()=>{
  const {chat,requests,open}=chatFixture();
  const warm=chat.prefetch('23456789');
  requests.shift().finish({conversationId:'dm',reset:true,after:4,items:[
    {seq:1,mine:true,clientMsgId:'first',type:'text',createdAt:1},
    {seq:2,mine:true,clientMsgId:'photo',type:'image',createdAt:2},
    {seq:3,mine:true,recalled:true,createdAt:3},
    {seq:4,mine:false,type:'text',createdAt:4}
  ]});
  await warm;
  const page=open();
  assert.equal(page.data.deliveredKey,'mine_photo');
  page.removals=new Map([[2,{exited:true}]]);
  page.paint();
  assert.equal(page.data.deliveredKey,'mine_first');
  page.removals.clear();
  page.paint();
  assert.equal(page.data.deliveredKey,'mine_photo');
  page.pending.push({mine:true,status:'failed',clientMsgId:'failed',seq:'failed'});
  assert.equal(page.deliveryState().deliveredKey,'mine_photo');
});

test('发送立即隐藏旧送达标记，连发时只有最新一条确认后才重新显示',async()=>{
  const {open}=chatFixture();
  const page=open();
  page.sync=()=>{};
  let finish;
  page.call=()=>new Promise(resolve=>{finish=resolve;});
  page.enqueue('text','第一条');
  const key=page.data.rows[0].rowKey;
  assert.equal(page.data.deliverySlot,key);
  assert.equal(page.data.deliveredKey,'');
  await Promise.resolve();
  finish({seq:1});
  await page.queue;
  assert.equal(page.data.deliveredKey,key);
  page.enqueue('text','第二条');
  assert.equal(page.data.deliveredKey,'');
  assert.equal(page.data.deliverySlot,'mine_'+page.pending[1].clientMsgId);
  const second=page.queue;
  page.enqueue('text','第三条');
  const latest='mine_'+page.pending[2].clientMsgId;
  assert.equal(page.data.deliverySlot,latest);
  await Promise.resolve();
  finish({seq:2});
  await second;
  assert.equal(page.data.deliveredKey,'');
  assert.equal(page.data.deliverySlot,latest);
  finish({seq:3});
  await page.queue;
  assert.equal(page.data.deliveredKey,latest);
  assert.notEqual(page.data.deliveredKey,key);
});

test('私信输入框只在手机端补偿原生文字基线',()=>{
  for(const platform of ['ios','android','ohos','harmony','devtools','windows']){
    assert.equal(chatFixture(platform).open().data.nativeTextareaMetrics,!['devtools','windows'].includes(platform));
  }
});

test('连续输入只在停顿或隐藏时合并保存，切账号不保存旧输入',()=>{
  const {open,wx,chat,switchUser}=chatFixture();
  const writes=[];
  let checks=0;
  chat.editVersion=()=>1;
  const page=open();
  page.data.meta={conversationId:'dm'};
  page.restoreDraft(page.data.meta);
  wx.setStorageSync=(key,value)=>writes.push([key,value]);
  const session=chat.session;
  chat.session=()=>{checks++;return session();};
  for(let i=1;i<=50;i++) page.input({detail:{value:'字'.repeat(i)}});
  assert.equal(checks,0);
  assert.equal(writes.length,0);
  page.onHide();
  assert.equal(writes.filter(([key])=>key===page.key).length,1);
  assert.equal(writes[0][1],'字'.repeat(50));
  page.visible=true;
  page.input({detail:{value:'不应跨账号保存'}});
  switchUser();
  page.onHide();
  assert.equal(writes.filter(([key])=>key===page.key).length,1);
});

test('浏览历史时增量接收只发送新行，不强制滚动，回到底部再标已读',async()=>{
  const {open,wx,requests}=chatFixture();
  let observe;
  wx.createIntersectionObserver=()=>({relativeTo(){return this;},observe(id,cb){observe=cb;},disconnect(){}});
  const page=open();
  page.data.ready=true;
  page.messages=Array.from({length:300},(_,i)=>({seq:i+1,createdAt:i+1,type:'text',content:'旧消息'.repeat(20)}));
  page.after=300;
  page.paint();
  page.onReady();
  observe({intersectionRatio:0});
  const old=page.data.rows[0], patches=[],apply=page.setData;
  page.setData=(patch,done)=>{patches.push(patch);apply(patch,done);};
  const task=page.sync();
  requests.shift().finish({after:301,unreadCount:1,items:[{seq:301,createdAt:301,type:'text',content:'新消息'}]});
  await task;
  assert.equal(page.data.rows.length,301);
  assert.equal(page.data.rows[0],old);
  assert.equal(page.data.newBelow,true);
  assert.ok(patches.some(p=>p['rows[300]']));
  assert.ok(patches.every(p=>!('rows' in p) && !('anchor' in p)));
  assert.equal(requests.length,0);
  observe({intersectionRatio:1});
  assert.equal(page.data.newBelow,false);
  assert.equal(requests[0].data.action,'markChatRead');
  assert.equal(requests[0].data.seq,301);
  requests[0].finish({});
});

test('图片确认后沿用当前节点和本地预览，重进仅恢复比例，撤回不恢复图片',async()=>{
  const {chat,requests,open}=chatFixture();
  const page=open();
  page.pending=[{seq:'local',mine:true,clientMsgId:'local',type:'image',url:'wxfile://picked',status:'sending',createdAt:1}];
  page.paint();
  const key=page.data.rows[0].rowKey;
  const loaded={currentTarget:{dataset:{key,source:'wxfile://picked'}},detail:{width:1000,height:2000}};
  page.size(loaded);
  assert.equal(page.pending[0].photoWidth,320);
  assert.equal(page.pending[0].photoHeight,640);
  const item={seq:1,mine:true,clientMsgId:'local',type:'image',url:'signed',createdAt:1};
  const response={conversationId:'dm',reset:true,after:1,version:1,items:[item]};
  const sending=page.sync();
  requests.shift().finish(response);
  await sending;
  const confirmed=page.data.rows[0];
  assert.equal(confirmed.rowKey,key);
  assert.equal(confirmed.displayUrl,'wxfile://picked');
  assert.equal(confirmed.loaded,true);
  assert.equal(page.pending.length,0);
  assert.equal(chat.snapshot(page.id).items[0].displayUrl,undefined);
  page.onUnload();
  const reopened=open();
  assert.equal(reopened.data.rows[0].photoWidth,320);
  assert.equal(reopened.data.rows[0].url,'');
  assert.equal(reopened.data.rows[0].displayUrl,undefined);
  const refresh=reopened.sync();
  requests.shift().finish({...response,items:[{...item,url:'fresh'}]});
  await refresh;
  reopened.size(loaded);
  assert.ok(!reopened.messages[0].loaded);
  assert.equal(reopened.messages[0].url,'fresh');
  const recall=reopened.sync();
  requests.shift().finish({...response,version:2,items:[{...item,url:'',recalled:true}]});
  await recall;
  assert.equal(reopened.data.rows[0].displayUrl,undefined);
  assert.ok(reopened.data.rows[0].recalled);
});

test('预取与冷启动合并，重进先展示消息，增量刷新不改正在输入的草稿',async()=>{
  const {chat,requests,open}=chatFixture();
  const warm=chat.prefetch('23456789');
  const first=open();
  const loading=first.sync();
  assert.equal(requests.length,1);
  assert.equal(first.data.ready,false);
  first.lineChange({detail:{lineCount:5}});
  assert.equal(first.data.inputLines,1);
  const meta={conversationId:'dm',version:1,peer:{accountId:'23456789'},remaining:null};
  requests[0].finish({...meta,reset:true,after:1,before:1,items:[{seq:1,content:'你好',createdAt:1}]});
  await Promise.all([warm,loading]);
  first.onUnload();
  const next=open();
  assert.equal(next.data.rows[0].content,'你好');
  assert.equal(next.data.anchor,'bottom');
  const refresh=next.sync();
  assert.equal(requests[1].data.afterSeq,1);
  next.input({detail:{value:'新草稿'}});
  next.lineChange({detail:{lineCount:6}});
  assert.equal(next.data.inputLines,5);
  requests[1].finish({...meta,reset:false,after:2,items:[{seq:2,content:'新消息',createdAt:2}]});
  await refresh;
  assert.equal(next.value,'新草稿');
  assert.equal(next.data.rows.length,2);
  assert.equal(open().data.rows[1].content,'新消息');
});

test('缓存不保存临时图片链接，清空和切账号使旧请求失效',async()=>{
  const {chat,requests,open,switchUser}=chatFixture();
  const accountId='23456789';
  const result={conversationId:'dm',reset:true,after:1,version:1,items:[{type:'image',seq:1,url:'signed',createdAt:1}]};
  const warm=chat.prefetch(accountId);
  requests[0].finish(result);
  await warm;
  assert.equal(requests.length,1);
  assert.equal(chat.snapshot(accountId).items[0].url,'');
  const page=open();
  assert.equal(page.after,undefined);
  const old=chat.call('listChatMessages',{accountId});
  const clear=chat.call('updateChatConversationState',{accountId,clear:true});
  requests[2].finish({});
  await clear;
  requests[1].finish(result);
  await assert.rejects(old,/会话已更新/);
  assert.equal(chat.snapshot(accountId),null);
  const late=chat.prefetch(accountId);
  switchUser();
  requests[3].finish(result);
  await late;
  assert.equal(open().data.rows.length,0);
});

test('免打扰保存后重进沿用已确认结果，早先的会话读取不回退状态',async()=>{
  const {chat,requests,open}=chatFixture();
  const accountId='23456789';
  const initial={conversationId:'dm',pinned:false,muted:false,items:[],reset:true,after:0,version:0};
  const warm=chat.prefetch(accountId);
  requests[0].finish(initial);
  await warm;
  const reading=chat.call('listChatMessages',{accountId});
  const saving=chat.call('updateChatConversationState',{accountId,muted:true});
  requests[2].finish({muted:true,pinned:true});
  await saving;
  assert.equal(open().data.meta.muted,true);
  requests[1].finish(initial);
  await reading;
  assert.equal(open().data.meta.muted,true);
  assert.equal(open().data.meta.pinned,false);
});

test('撤回中重进显示提示，重复点击合并，云端拒绝后恢复已确认内容',async()=>{
  const {chat,requests,open}=chatFixture();
  const accountId='23456789';
  const warm=chat.prefetch(accountId);
  requests[0].finish({conversationId:'dm',reset:true,after:1,version:1,
    items:[{seq:1,type:'text',mine:true,content:'原文',createdAt:Date.now()}]});
  await warm;
  const task=chat.call('recallChatMessage',{accountId,seq:1});
  assert.equal(chat.call('recallChatMessage',{accountId,seq:1}),task);
  const row=open().data.rows[0];
  assert.equal(row.recalled,true);
  assert.equal(row.content,undefined);
  requests[1].finish({success:false,code:'DM_RECALL',message:'无法撤回'});
  await assert.rejects(task,/无法撤回/);
  assert.equal(open().data.rows[0].content,'原文');
});

test('删除期间重进会话不回显旧缓存，重复删除合并，列表等写入完成再刷新',async()=>{
  const {chat,requests,open}=chatFixture();
  const accountId='23456789';
  const result={conversationId:'dm',reset:true,after:1,version:1,items:[{type:'text',seq:1,createdAt:1}]};
  const warm=chat.prefetch(accountId);
  requests[0].finish(result);
  await warm;
  const deleting=chat.call('deleteChatMessage',{accountId,seq:1});
  assert.equal(chat.call('deleteChatMessage',{accountId,seq:1}),deleting);
  const page=open();
  assert.equal(page.data.rows.length,0);
  const refresh=page.sync();
  assert.equal(requests.length,2);
  requests[1].finish({});
  await deleting;
  await Promise.resolve();
  requests[2].finish({...result,version:2,items:[]});
  await refresh;
  assert.equal(page.data.rows.length,0);
});

test('私信恢复草稿后按有效正文切换发送键，普通输入不回写原生文本', async () => {
  let page;
  const chat = {session:()=>1, draft:()=>'draft', trackDraft(){}};
  const wx = {getStorageSync:()=>'草稿', setStorageSync(){}, removeStorageSync(){}};
  runSource('miniprogram/pages/chat/index.js', {
    wx, Page(definition){page=definition;},
    require:id=>id==='../../services/chat'?chat:{},
    clearTimeout(){}, setTimeout(){}
  });
  const patches = [];
  const sent = [];
  Object.assign(page, {
    visible:true, owner:1, messages:[], pending:[],
    call:async()=>({items:[],remaining:null,conversationId:'c'}),
    setData(patch){patches.push(patch);Object.assign(this.data,patch);},
    enqueue(type,value){sent.push([type,value]);}
  });
  await page.sync();
  assert.equal(page.data.native,'草稿');
  assert.equal(page.data.canSend,true);
  patches.length=0;
  const input = value=>page.input({detail:{value}});
  input(' \n');
  page.send();
  assert.equal(page.data.canSend,false);
  input('你');
  input('你好');
  assert.deepEqual(patches.map(p=>p.canSend),[false,true]);
  assert.ok(patches.every(p=>!Object.hasOwn(p,'native')));
  page.send();
  assert.deepEqual(sent,[['text','你好']]);
  assert.equal(page.data.native,'');
  assert.equal(page.data.canSend,false);
});

test('连发只追加新行，最后一次排版后平滑滑到底部，确认不重绘旧行或再次滚动',async()=>{
  const {open}=chatFixture();
  const page=open();
  const old={seq:1,type:'image',url:'private',createdAt:1};
  page.messages=[old];
  page.data.ready=true;
  page.paint('bottom');
  const first=page.data.rows[0], patches=[], renders=[];
  page.setData=(patch,done)=>{
    patches.push(patch);
    for(const [key,value] of Object.entries(patch)){
      const match=/^rows\[(\d+)\]$/.exec(key);
      if(match) page.data.rows[Number(match[1])]=value;
      else page.data[key]=value;
    }
    if(done) renders.push(done);
  };
  const sync=page.sync;
  page.sync=()=>{};
  let seq=1;
  page.call=async()=>({seq:++seq});
  page.enqueue('text','第一条');
  page.enqueue('text','第二条\n多行');
  assert.equal(page.data.rows.length,3);
  assert.equal(page.data.sendScroll,true);
  assert.equal(page.data.rows[2].entering,true);
  assert.equal(page.data.rows[2].close,true);
  renders[0]();
  assert.equal(page.data.anchor,'');
  renders[1]();
  assert.equal(page.data.anchor,'bottom');
  await page.queue;
  const items=page.pending.map(({type,content,mine,createdAt,accepted,clientMsgId})=>
    ({type,content,mine,createdAt,seq:accepted,clientMsgId}));
  page.call=async()=>({items,after:3,reset:false});
  await sync.call(page);
  assert.equal(page.data.rows[0],first);
  assert.equal(page.data.rows[2].seq,3);
  assert.equal(page.pending.length,0);
  assert.ok(patches.every(p=>!Object.hasOwn(p,'rows') && !Object.hasOwn(p,'rows[0]')));
  assert.equal(patches.filter(p=>p.anchor==='bottom').length,1);
  assert.equal(renders.length,2);
});

test('发送按实际底边在 220ms 内滚动，连发忽略旧测量',()=>{
  const page=chatFixture().open();
  const callbacks=[],moves=[];
  page.createSelectorQuery=()=>({
    select(){return this;},node(){},fields(){},boundingClientRect(){},exec(fn){callbacks.push(fn);}
  });
  page.renderRows({},'send');
  page.renderRows({},'send');
  const result=[{node:{scrollTo:opts=>moves.push({...opts})}},{scrollTop:300,bottom:500},{bottom:595}];
  callbacks[0](result);
  assert.equal(moves.length,0);
  callbacks[1](result);
  assert.deepEqual(moves,[{top:395,animated:true,duration:220}]);
});

test('点击输入框只释放旧锚点，收到键盘高度后按真实时长平滑回底一次',()=>{
  const page=chatFixture('ios').open();
  const moves=[];
  page.data.anchor='bottom';
  page.createSelectorQuery=()=>({
    select(){return this;},node(){},fields(){},boundingClientRect(){},
    exec(fn){fn([{node:{scrollTo:opts=>moves.push({...opts})}},{scrollTop:100,bottom:800,height:800,scrollHeight:1200+page.data.keyboardSpace},{bottom:1100+page.data.keyboardSpace},{height:page.data.keyboardSpace}]);}
  });
  const up={detail:{height:320,duration:0.26}};
  page.prepareComposer();
  page.keyboard({detail:{height:0}});
  assert.equal(page.data.anchor,'');
  assert.equal(page.data.keyboardOpen,false);
  assert.equal(page.data.keyboard,0);
  assert.equal(moves.length,0);
  page.keyboard(up);
  page.prepareComposer();
  page.keyboard(up);
  assert.equal(page.data.anchor,'');
  assert.equal(page.data.keyboardOpen,true);
  assert.equal(page.data.keyboardSpace,320);
  assert.equal(page.data.keyboardDuration,260);
  assert.deepEqual(moves,[{top:720,animated:true,duration:260}]);
  page.keyboard({detail:{height:0,duration:0.2}});
  assert.equal(page.data.keyboardOpen,false);
  assert.equal(page.data.keyboard,0);
  assert.equal(page.data.keyboardSpace,320);
  assert.equal(moves.length,1);
  page.keyboardSettled({target:{id:'chat-foot'},currentTarget:{id:'chat-foot'}});
  assert.equal(page.data.keyboardSpace,0);
});

test('键盘展开立即撑开占位且严禁越界过滚，收起时先平滑回位再释放占位，浏览历史时不强拉',()=>{
  const fixture=chatFixture('ios');
  fixture.wx.getWindowInfo=()=>({windowHeight:800,safeArea:{bottom:766}});
  const page=fixture.open();
  assert.equal(page.data.safeBottom,34);
  const moves=[];
  let layoutSpace=34,scrollTop=400;
  page.createSelectorQuery=()=>({
    select(){return this;},node(){},fields(){},boundingClientRect(){},
    exec(fn){
      const space=layoutSpace;
      const scrollHeight=1200+space-34;
      fn([{node:{scrollTo:opts=>moves.push({...opts})}},{scrollTop,bottom:800,height:800,scrollHeight},
        {bottom:800+scrollHeight-800-scrollTop},{height:space}]);
    }
  });
  // Defensive guard: if native layout has not yet expanded keyboard-space, never overscroll past current bounds.
  page.keyboard({detail:{height:320}});
  assert.equal(page.data.keyboardSpace,320);
  assert.equal(moves.length,0);
  // Once layout reflects keyboardSpace, scrollTo targets the exact in-bounds bottom in one pass.
  layoutSpace=320;
  page.scrollToLatest(page.scrollTicket,250);
  assert.deepEqual(moves,[{top:686,animated:true,duration:250}]);
  // Growing keyboard expands space immediately and scrolls smoothly without overshooting.
  scrollTop=686;
  layoutSpace=360;
  page.keyboard({detail:{height:360,duration:0.22}});
  assert.equal(page.data.keyboardSpace,360);
  assert.deepEqual(moves[1],{top:726,animated:true,duration:220});
  // Closing keyboard from bottom keeps keyboardSpace during the slide-down and smoothly scrolls back to 400.
  scrollTop=726;
  page.keyboard({detail:{height:0,duration:0.22}});
  assert.equal(page.data.keyboardOpen,false);
  assert.equal(page.data.keyboardSpace,360);
  assert.deepEqual(moves[2],{top:400,animated:true,duration:220});
  // Child transitionend inside foot must not release keyboardSpace early.
  page.keyboardSettled({target:{id:'other'},currentTarget:{id:'chat-foot'}});
  assert.equal(page.data.keyboardSpace,360);
  page.keyboardSettled({target:{id:'chat-foot'},currentTarget:{id:'chat-foot'}});
  assert.equal(page.data.keyboardSpace,0);
  // Reopen, scroll up to read history, then close: messages stay put without forced scrolling.
  layoutSpace=320;
  scrollTop=400;
  page.keyboard({detail:{height:320}});
  assert.equal(moves.length,4);
  scrollTop=120;
  page.keyboard({detail:{height:0}});
  assert.equal(moves.length,4);
  page.keyboardSettled({target:{id:'chat-foot'},currentTarget:{id:'chat-foot'}});
  assert.equal(page.data.keyboardSpace,0);
  // Manual touch cancels pending keyboard scroll.
  page.cancelKeyboardScroll();
  assert.equal(page.scrollTicket,null);
});

test('窗口先缩小时不重复扣键盘高度，收起前的迟到测量不触发滚动',()=>{
  const page=chatFixture('android').open();
  page.height=1100;
  const callbacks=[];
  page.createSelectorQuery=()=>({
    select(){return this;},node(){},fields(){},boundingClientRect(){},exec(fn){callbacks.push(fn);}
  });
  page.prepareComposer();
  assert.equal(callbacks.length,0);
  page.keyboard({detail:{height:300}});
  page.keyboard({detail:{height:300}});
  assert.equal(page.data.keyboard,0);
  assert.equal(page.data.keyboardOpen,true);
  assert.equal(callbacks.length,1);
  page.keyboard({detail:{height:0}});
  callbacks[0]([]);
  assert.equal(page.data.anchor,'');
});

test('点击输入框后忽略旧回底测量，快速收起重开只接受当前键盘的目标',()=>{
  const page=chatFixture('ios').open();
  const callbacks=[],moves=[];
  page.createSelectorQuery=()=>({
    select(){return this;},node(){},fields(){},boundingClientRect(){},exec(fn){callbacks.push(fn);}
  });
  page.renderRows({},'send');
  page.prepareComposer();
  page.keyboard({detail:{height:320}});
  page.keyboard({detail:{height:0}});
  page.prepareComposer();
  page.keyboard({detail:{height:300}});
  assert.equal(callbacks.length,4);
  for(const cb of callbacks) cb([{node:{scrollTo:opts=>moves.push({...opts})}},{scrollTop:90,bottom:800},{bottom:1100}]);
  assert.deepEqual(moves,[{top:370,animated:true,duration:250}]);
  page.keyboardSettled({target:{id:'chat-foot'},currentTarget:{id:'chat-foot'}});
  assert.equal(page.data.keyboardSpace,300);
});

test('离开聊天页后，迟到的发送排版回调不滚动列表',()=>{
  const {open}=chatFixture();
  const page=open();
  let finish;
  page.setData=(patch,done)=>{Object.assign(page.data,patch);if(done) finish=done;};
  page.renderRows({},'send');
  page.onHide();
  page.visible=true;
  finish();
  assert.equal(page.data.anchor,'');
  assert.equal(page.data.sendScroll,false);
});

test('私信发送时仅新气泡入场，服务端确认后保留节点且同步不重播', async () => {
  let page;
  const chat = {session:()=>1};
  runSource('miniprogram/pages/chat/index.js', {
    Page(definition){page=definition;},
    require:id=>id==='../../services/chat'?chat:{}
  });
  Object.assign(page, {
    visible:true, owner:1, messages:[], pending:[], entering:new Set(),
    call:async()=>({seq:2}), sync(){},
    setData(patch,done){Object.assign(this.data,patch);done?.();}
  });
  page.enqueue('text','新消息');
  const local = page.data.rows[0];
  assert.equal(local.entering,true);
  await page.queue;
  const {clientMsgId,createdAt} = local;
  page.messages=[
    {seq:1,clientMsgId,createdAt,mine:false},
    {seq:2,clientMsgId,createdAt,mine:true}
  ];
  page.pending=[];
  page.paint();
  assert.equal(page.data.rows[0].entering,false);
  assert.notEqual(page.data.rows[0].rowKey,local.rowKey);
  assert.equal(page.data.rows[1].rowKey,local.rowKey);
  assert.equal(page.data.rows[1].entering,true);
  page.finishEntry({currentTarget:{dataset:{clientId:clientMsgId}}});
  page.paint();
  assert.equal(page.data.rows[1].entering,false);
});

test('点击或拖动聊天区收起键盘，点击输入胶囊外圈可聚焦，不与原生点击重复请求焦点',()=>{
  const fixture=chatFixture('ios');
  let hid=0;
  fixture.wx.hideKeyboard=()=>{hid++;};
  const page=fixture.open();
  page.data.ready=true;
  page.data.anchor='bottom';
  page.focusComposer();
  assert.equal(page.data.focusRequested,true);
  assert.equal(page.data.anchor,'');
  page.onInputFocus();
  page.keyboard({detail:{height:320}});
  // Temporary blur while keyboard is still open must not clear focusRequested.
  page.onInputBlur();
  assert.equal(page.data.focusRequested,true);
  // Tapping stream dismisses keyboard cleanly.
  page.onStreamTap();
  assert.equal(page.data.focusRequested,false);
  assert.equal(hid,1);
  // Dragging stream while keyboard is open also dismisses keyboard.
  page.onInputFocus();
  page.onStreamDrag();
  assert.equal(hid,2);
  page.keyboard({detail:{height:0}});
  // Direct textarea touch does not redundantly toggle focusRequested on bubble tap.
  page.prepareComposer();
  page.focusComposer();
  assert.equal(page.data.focusRequested,false);
});

test('气泡轻触和长按抖动不收键盘，明确竖向拖动才收一次，系统归零仍生效',()=>{
  const motion=require('../miniprogram/pages/chat/stream-touch.wxs');
  const {open,wx}=chatFixture('ios');
  const page=open(),state={};
  let hidden=0;
  wx.hideKeyboard=()=>hidden++;
  const owner={getState:()=>state,callMethod:name=>page[name]()};
  const touch=(x,y)=>({touches:[{clientX:x,clientY:y}]});
  page.onInputFocus();
  page.keyboard({detail:{height:320}});
  page.onBubbleTouch();
  motion.start(touch(20,100),owner);
  motion.move(touch(21,108),owner);
  motion.end({},owner);
  motion.move(touch(21,140),owner);
  assert.equal(hidden,0);
  assert.equal(page.data.keyboardSpace,320);
  motion.start(touch(20,100),owner);
  motion.move(touch(50,115),owner);
  assert.equal(hidden,0);
  motion.move(touch(21,128),owner);
  motion.move(touch(21,160),owner);
  assert.equal(hidden,1);
  page.keyboard({detail:{height:0}});
  page.onInputFocus();
  page.keyboard({detail:{height:320}});
  page.onBubbleTouch();
  page.onInputBlur();
  page.keyboard({detail:{height:0}});
  assert.equal(page.data.keyboardOpen,false);
});

test('实时收到对方新消息播放入场动画，引用定位平滑滚动并支持重复高亮',async()=>{
  const {open,requests}=chatFixture('ios');
  const page=open();
  page.data.ready=true;
  page.messages=[{seq:1,mine:false,type:'text',content:'你好',createdAt:1}];
  page.after=1;
  page.paint();
  assert.equal(page.data.rows[0].entering,false);
  const moves=[];
  page.createSelectorQuery=()=>({
    select(){return this;},node(){},fields(){},boundingClientRect(){},
    exec(fn){fn([{node:{scrollTo:opts=>moves.push({...opts})}},{scrollTop:420,top:0,bottom:800,height:800,scrollHeight:1400},{top:-200}]);}
  });
  const polling=page.sync();
  requests.shift().finish({after:2,items:[{seq:2,mine:false,type:'text',content:'在吗',createdAt:2}]});
  await polling;
  assert.equal(page.data.rows[1].entering,true);
  page.finishEntry({currentTarget:{dataset:{entryKey:page.data.rows[1].rowKey}}});
  page.paint();
  assert.equal(page.data.rows[1].entering,false);
  await page.locate({currentTarget:{dataset:{seq:1}}});
  assert.equal(page.data.highlight,1);
  const firstFlash=page.data.flashVersion;
  await page.locate({currentTarget:{dataset:{seq:1}}});
  assert.equal(page.data.flashVersion,firstFlash+1);
  assert.deepEqual(moves.slice(-2),[{top:220,animated:true,duration:280},{top:220,animated:true,duration:280}]);
});

test('选取面板主动关闭保留退场动画，撤回或离页立即清除不残留原文',async()=>{
  const fixture=chatFixture('ios');
  const page=fixture.open();
  page.messages=[{seq:1,mine:false,type:'text',content:'机密内容',createdAt:1}];
  page.data.textSelection={seq:1,content:'机密内容'};
  page.closeTextSelection();
  assert.equal(page.data.textSelection,null);
  assert.equal(page.data.closingTextSelection.content,'机密内容');
  page.data.textSelection={seq:1,content:'机密内容'};
  page.messages[0].recalled=true;
  page.copySelectionAll();
  assert.equal(page.data.textSelection,null);
  assert.equal(page.data.closingTextSelection,null);
});

test('入页后自动释放底部锚点且不绑定0位置，首次聚焦过滤iOS瞬时高度抖动',()=>{
  const timers=new Map();
  let page;
  const moves=[];
  const wx={
    getDeviceInfo:()=>({platform:'ios'}),
    getWindowInfo:()=>({windowHeight:800,safeArea:{bottom:766}}),
    getStorageSync:()=>'',setStorageSync(){},removeStorageSync(){},hideKeyboard(){}
  };
  runSource('miniprogram/pages/chat/index.js',{
    Page(p){page=p;},wx,
    setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);},
    require:id=>id==='../../services/chat'?{session:()=>1,snapshot:()=>({meta:{conversationId:'dm',version:1},items:[{seq:1,createdAt:1,content:'你好'}],after:1,before:1,more:false}),cached:()=>null,draft:()=>'d'}:{readTabLayout:()=>({}),readGlassMaterial:()=>''}
  });
  page.setData=(patch,done)=>{Object.assign(page.data,patch);done?.();};
  page.onLoad({accountId:'23456789'});
  page.visible=true;
  assert.equal(page.data.stackScroll,'');
  assert.equal(page.data.anchor,'bottom');
  page.onReady();
  const [releaseAnchor]=[...timers].find(([,ms])=>ms===60);
  releaseAnchor();
  assert.equal(page.data.anchor,'');
  // Direct tap on textarea never triggers redundant focusRequested from wrapper.
  page.focusComposer({target:{id:'chat-input'}});
  assert.equal(page.data.focusRequested,false);
  // Cold iOS focus: 336 -> transient 0 -> transient 44 -> 336 must not bounce messages back down.
  page.createSelectorQuery=()=>({
    select(){return this;},node(){},fields(){},boundingClientRect(){},
    exec(fn){fn([{node:{scrollTo:opts=>moves.push({...opts})}},{scrollTop:400,bottom:800,height:800,scrollHeight:1200+page.data.keyboardSpace-34},{bottom:800+400+page.data.keyboardSpace-34-400},{height:page.data.keyboardSpace}]);}
  });
  page.onInputFocus();
  page.keyboard({detail:{height:336,duration:0.25}});
  assert.equal(moves.length,1);
  assert.equal(page.data.keyboardOpen,true);
  page.keyboard({detail:{height:0,duration:0}});
  assert.equal(page.data.keyboardOpen,true);
  assert.equal(page.data.keyboardSpace,336);
  assert.equal(moves.length,1);
  page.keyboard({detail:{height:44,duration:0.25}});
  assert.equal(page.data.keyboardOpen,true);
  assert.equal(page.data.keyboardSpace,336);
  assert.equal(moves.length,1);
  page.keyboard({detail:{height:336,duration:0.25}});
  assert.equal(moves.length,1);
  // Explicit dismiss immediately collapses without waiting for jitter window.
  page.dismissKeyboard();
  page.keyboard({detail:{height:0,duration:0.22}});
  assert.equal(page.data.keyboardOpen,false);
});

test('公开资料提示立即显示标题，新鲜图片免二次请求即开预览，浏览历史累计新消息数',async()=>{
  const {chat,requests,open,wx,switchUser}=chatFixture('ios');
  const previews=[];
  wx.previewImage=opts=>previews.push(opts);
  chat.hintPeer({accountId:'23456789',nickname:'小萃',avatarFileID:'cloud://a',verified:true});
  const page=open();
  assert.equal(page.data.meta.peer.nickname,'小萃');
  assert.equal(page.data.titleLate,undefined);
  const initial=page.sync();
  requests.shift().finish({
    conversationId:'dm',version:1,after:2,before:1,more:false,reset:true,
    peer:{accountId:'23456789',nickname:'小萃',verified:true},
    items:[
      {seq:1,mine:false,type:'image',url:'https://signed/1',createdAt:1},
      {seq:2,mine:true,type:'text',content:'你好',createdAt:2}
    ]
  });
  await initial;
  assert.equal(page.data.reveal,true);
  assert.equal(page.data.anchor,'bottom');
  // Freshly authorized image opens preview directly without another cloud roundtrip.
  await page.preview({currentTarget:{dataset:{seq:1}}});
  assert.equal(requests.length,0);
  assert.equal(previews.length,1);
  assert.equal(previews[0].current,'https://signed/1');
  assert.deepEqual([...previews[0].urls],['https://signed/1']);
  // New messages while reading history increment newBelowCount and clear on showLatest.
  page.readingHistory=true;
  const incoming=page.sync();
  requests.shift().finish({
    after:4,unreadCount:2,items:[
      {seq:3,mine:false,type:'text',content:'第一条',createdAt:3},
      {seq:4,mine:false,type:'text',content:'第二条',createdAt:4}
    ]
  });
  await incoming;
  assert.equal(page.data.newBelow,true);
  assert.equal(page.data.newBelowCount,2);
  page.readingHistory=false;
  page.showLatest();
  assert.equal(page.data.newBelow,false);
  assert.equal(page.data.newBelowCount,0);
  // Switching accounts clears peer hints.
  switchUser();
  assert.equal(chat.peerHint('23456789'),null);
});
