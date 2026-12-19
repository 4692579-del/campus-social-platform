const test = require('node:test');
const assert = require('node:assert/strict');
const {runSource} = require('./helpers/vm-source');

test('会话刷新仅查询草稿索引中的正文，相同列表不下发，摘要变化只更新一行',()=>{
  const items=Array.from({length:40},(_,i)=>({
    conversationId:String(i),peer:{accountId:String(i)},etag:'v1',updatedAt:Date.now()
  }));
  const calls=[],reads=[];
  let panel;
  const wx={getStorageSync:key=>{reads.push(key);return '草稿';}};
  const chat={session:()=>1,cached:()=>({items,unreadByChannel:{dm:0},totalUnread:0}),
    draftRows:()=>[items[3]],draft:id=>id};
  const mocks={
    '../../utils/secondary-tab-page':()=>({data:{}}),'../../utils/account-menu':{accountMenuRoutes:()=>({})},
    '../../services/chat':chat,'../../shell/panel':(i,p)=>{panel=p;}
  };
  runSource('miniprogram/pages/inbox/panel.js',{wx,require:id=>mocks[id]||{}});
  Object.assign(panel,{owner:1,getShellDock:()=>null,setData(patch){
    calls.push(patch);
    for(const [key,value] of Object.entries(patch)){
      const match=/^rows\[(\d+)\]$/.exec(key);
      if(match) this.data.rows[match[1]]=value;
      else this.data[key]=value;
    }
  }});
  panel.data.logged=true;
  panel.render();
  assert.deepEqual(reads,['3']);
  assert.equal(panel.data.rows[3].draft,'草稿');
  calls.length=0;
  panel.render();
  assert.equal(calls.length,0);
  items[4]={...items[4],etag:'v2',preview:'新消息'};
  panel.render();
  assert.deepEqual(Object.keys(calls[0]),['rows[4]']);
});

test('消息页沿用首页导航高度，标题搜索可取消，头像打开侧栏并与底栏同步', () => {
  const user = {_id:'viewer',accountId:'12345678'};
  const dock = {setData(){},syncFromPage(index,values){assert.equal(index,1);this.open=values.menuOpen;}};
  const wx = {getStorageSync:()=>'',getWindowInfo:()=>({statusBarHeight:44,windowWidth:390}),
    getMenuButtonBoundingClientRect:()=>({top:50,height:32})};
  const mocks = {
    '../../utils/secondary-tab-page':require('./helpers/vm-source').loadWxModule('utils/secondary-tab-page.js',wx,{
      require:()=>require('../miniprogram/utils/tab-page-layout')
    }),
    '../../services/user':{getCachedUser:()=>user,getSessionVersion:()=>1,searchSessionKey:()=>1},
    '../../services/chat':{session:()=>1,cached:()=>({items:panel.data.rows}),draftRows:()=>[],draft:()=>''},
    '../../services/square':{cachedOwnStats:()=>({receivedLikes:12}),cachedFollowProfile:()=>null,
      getOwnStats:async()=>null,getFollowProfile:async()=>null},
    '../../shell/panel':(index,definition)=>{panel=definition;}
  };
  let panel;
  runSource('miniprogram/pages/inbox/panel.js',{wx,require:id=>mocks[id]||require('../miniprogram/'+id.slice(6))});
  Object.assign(panel,{getShellDock:()=>dock,refresh(){},setData(patch){
    for(const [key,value] of Object.entries(patch)){
      const match=key.match(/^rows\[(\d+)\]\.hide$/);
      if(match) this.data.rows[match[1]].hide=value;
      else this.data[key]=value;
    }
  }});
  panel.onLoad();
  panel.onShow();
  assert.equal(panel.data.navHeight,90);
  assert.equal(panel.data.searching,false);
  panel.data.rows=[{peer:{nickname:'同学',accountId:'87654321'},preview:'春游',hide:false}];
  panel.startSearch();
  for(const value of ['同学','8765','春游','不匹配']){
    panel.search({detail:{value}});
    assert.equal(panel.data.rows[0].hide,value==='不匹配');
  }
  panel.openMenu();
  assert.equal(panel.data.searching,false);
  assert.equal(panel.data.rows[0].hide,false);
  assert.equal(panel.data.menuLikeCount,12);
  assert.equal(dock.open,true);
  panel.closeMenu();
  assert.equal(dock.open,false);
});

test('消息左滑支持轻甩开关、点其他会话先收起不误进，纵向滚动与重置信号自动归位',()=>{
  const fs=require('node:fs');
  const vm=require('node:vm');
  const code=fs.readFileSync('miniprogram/pages/inbox/swipe.wxs','utf8');
  const mod={exports:{}};
  vm.runInNewContext(code,{module:mod,exports:mod.exports});
  const sw=mod.exports;
  const styles=new Map(), entered=[];
  const owner={
    selectComponent:sel=>({setStyle:s=>styles.set(sel,s)}),
    callMethod:(name,arg)=>{if(name==='enter') entered.push(arg.id);}
  };
  const ev=(id,x,y,t=0)=>({currentTarget:{dataset:{id}},touches:[{clientX:x,clientY:y}],timeStamp:t});
  // Fast short flick left opens row A.
  sw.start(ev('A',200,100,0),owner);
  sw.move(ev('A',160,100,50));
  sw.end();
  assert.equal(styles.get('#dmA').transform,'translate3d(-204px,0,0)');
  // Tapping row B while row A is open closes row A without navigating into B.
  sw.start(ev('B',100,200,100),owner);
  sw.tap(ev('B',100,200,120),owner);
  assert.equal(styles.get('#dmA').transform,'translate3d(0px,0,0)');
  assert.deepEqual(entered,[]);
  // Next tap on row B enters chat B cleanly.
  sw.start(ev('B',100,200,200),owner);
  sw.tap(ev('B',100,200,220),owner);
  assert.deepEqual(entered,['B']);
  // Open row A again, then a small rightward flick closes it smoothly.
  sw.start(ev('A',200,100,300),owner);
  sw.move(ev('A',120,100,360));
  sw.end();
  assert.equal(styles.get('#dmA').transform,'translate3d(-204px,0,0)');
  sw.start(ev('A',100,100,400),owner);
  sw.move(ev('A',130,100,440));
  sw.end();
  assert.equal(styles.get('#dmA').transform,'translate3d(0px,0,0)');
  // Reset signal closes an open row.
  sw.start(ev('A',200,100,500),owner);
  sw.move(ev('A',100,100,550));
  sw.end();
  sw.reset(1,0);
  assert.equal(styles.get('#dmA').transform,'translate3d(0px,0,0)');
});

test('消息页清空搜索、已有缓存刷新不闪忙态，app.json 预加载私信分包',async()=>{
  const fs=require('node:fs');
  const app=JSON.parse(fs.readFileSync('miniprogram/app.json','utf8'));
  assert.deepEqual(app.preloadRule['pages/inbox/index'],{network:'all',packages:['pages/chat']});
  assert.deepEqual(app.preloadRule['pages/profile/index'],{network:'all',packages:['pages/chat']});
  let panel;
  const patches=[];
  const chat={session:()=>1,cached:()=>({items:panel.data.rows,unreadByChannel:{dm:0},totalUnread:0}),
    draftRows:()=>[],draft:()=>'',list:async()=>({items:panel.data.rows}),prefetch(){}};
  const mocks={
    '../../utils/secondary-tab-page':()=>({data:{}}),'../../utils/account-menu':{accountMenuRoutes:()=>({})},
    '../../services/chat':chat,'../../shell/panel':(i,p)=>{panel=p;}
  };
  runSource('miniprogram/pages/inbox/panel.js',{wx:{getStorageSync:()=>''},require:id=>mocks[id]||{}});
  Object.assign(panel,{owner:1,_visible:true,getShellDock:()=>null,setData(patch){
    patches.push(patch);
    for(const [k,v] of Object.entries(patch)){
      const m=/^rows\[(\d+)\]\.hide$/.exec(k);
      if(m) this.data.rows[m[1]].hide=v;
      else this.data[k]=v;
    }
  }});
  panel.data.logged=true;
  panel.data.rows=[{conversationId:'1',peer:{nickname:'小萃',accountId:'12345678'},preview:'你好',hide:false}];
  await panel.load(0,false);
  assert.ok(patches.every(p=>!('busy' in p)));
  panel.startSearch();
  panel.search({detail:{value:'不存在'}});
  assert.equal(panel.data.rows[0].hide,true);
  panel.clearSearch();
  assert.equal(panel.data.query,'');
  assert.equal(panel.data.rows[0].hide,false);
});

test('消息页取消搜索单批提交并保留退场态，删除会话先折叠再移除且切页清理计时器',()=>{
  const timers=new Map();
  let panel;
  const patches=[], items=[
    {conversationId:'1',peer:{nickname:'甲',accountId:'11111111'},preview:'你好',updatedAt:2,etag:'a'},
    {conversationId:'2',peer:{nickname:'乙',accountId:'22222222'},preview:'在吗',updatedAt:1,etag:'b'}
  ];
  const chat={session:()=>1,cached:()=>({items,unreadByChannel:{dm:0},totalUnread:0}),
    draftRows:()=>[],draft:()=>''};
  const mocks={
    '../../utils/secondary-tab-page':()=>({data:{},onHide(){},onUnload(){}}),
    '../../utils/account-menu':{accountMenuRoutes:()=>({})},
    '../../services/chat':chat,'../../shell/panel':(i,p)=>{panel=p;}
  };
  runSource('miniprogram/pages/inbox/panel.js',{
    wx:{getStorageSync:()=>''},
    setTimeout(fn,ms){timers.set(fn,ms);return fn;},
    clearTimeout(fn){timers.delete(fn);},
    require:id=>mocks[id]||{}
  });
  Object.assign(panel,{owner:1,_visible:true,getShellDock:()=>null,setData(patch){
    patches.push(patch);
    for(const [k,v] of Object.entries(patch)){
      const m=/^rows\[(\d+)\](?:\.(\w+))?$/.exec(k);
      if(!m) this.data[k]=v;
      else if(m[2]) this.data.rows[m[1]][m[2]]=v;
      else this.data.rows[m[1]]=v;
    }
  }});
  panel.data.logged=true;
  panel.render();
  panel.startSearch();
  panel.search({detail:{value:'不存在'}});
  patches.length=0;
  panel.cancelSearch();
  assert.equal(patches.length,1);
  assert.equal(panel.data.searching,false);
  assert.equal(panel.data.searchClosing,true);
  assert.equal(panel.data.query,'');
  const [finishSearch]=[...timers].find(([,ms])=>ms===240);
  finishSearch();
  assert.equal(panel.data.searchClosing,false);
  // Folding a deleted conversation preserves its row briefly for collapse transition.
  const removed=items.shift();
  panel.foldConversation(removed,0);
  panel.render();
  assert.equal(panel.data.rows.length,2);
  assert.equal(panel.data.rows[0].folding,true);
  const [finishFold]=[...timers].find(([,ms])=>ms===230);
  finishFold();
  assert.equal(panel.data.rows.length,1);
  assert.equal(panel.data.rows[0].conversationId,'2');
});
