const test=require('node:test');
const assert=require('node:assert/strict');
const {runSource}=require('./helpers/vm-source');
const popover=require('../miniprogram/utils/post-popover');

const event=(seq,action)=>({currentTarget:{dataset:{seq,action}}});
function fixture({useSync=false}={}){
  let page,resolveRect,owner=1;
  const calls=[],copies=[],timers=new Map(),toasts=[];
  const storage=new Map();
  const wx={
    vibrateShort(){},
    getStorageSync:k=>storage.get(k),
    setStorageSync:(k,v)=>storage.set(k,v),
    removeStorageSync:k=>storage.delete(k),
    hideKeyboard(){},
    getWindowInfo:()=>({windowWidth:375,windowHeight:800}),
    setClipboardData:({data})=>copies.push(data)
  };
  runSource('miniprogram/pages/chat/index.js',{
    wx,Page(p){page=p;},getApp:()=>({showGlassToast:({title})=>toasts.push(title)}),
    require:id=>id.endsWith('nav-menu-motion')?require('../miniprogram/utils/nav-menu-motion'):id.endsWith('continuous-card')?require('../miniprogram/utils/continuous-card'):id.endsWith('chat-search')?require('../miniprogram/pages/chat/chat-search'):id.endsWith('post-menu-motion')?require('../miniprogram/utils/post-menu-motion'):id.endsWith('post-popover')?popover:id.endsWith('glass-dialog')?
      require('../miniprogram/utils/glass-dialog'):id.endsWith('services/user')?{getCachedUser:()=>({avatarFileID:'my-avatar'})}:{session:()=>owner,draft:id=>'chat:'+owner+':'+id},
    setTimeout(fn,delay){timers.set(fn,delay);return fn;},clearTimeout(fn){timers.delete(fn);}
  });
  const now=Date.now();
  page.data.navHeight=90;
  Object.assign(page,{
    owner,visible:true,pending:[],entering:new Set(),
    selectComponent:()=>({open:async()=>({confirm:true})}),
    messages:[
      {seq:1,type:'text',content:'原文',mine:false,createdAt:now},
      {seq:2,type:'image',mine:true,createdAt:now},
      {seq:3,type:'text',mine:true,createdAt:now-121000}
    ],
    setData(values,done){
      for(const [key,value] of Object.entries(values)){
        if(key==='selected.closing') this.data.selected.closing=value;
        else this.data[key]=value;
      }
      done?.();
    },
    createSelectorQuery(){return {select(){return this;},boundingClientRect(){},exec(cb){resolveRect=cb;}};},
    async call(action,{seq}){calls.push([action,seq]);},sync:useSync?page.sync:()=>{}
  });
  function measure(top=120,bottom=160){resolveRect([{top,bottom,left:55,right:350},{top:720}]);}
  function open(seq,top,bottom){
    page.menu(event(seq));measure(top,bottom);return page.data.selected;
  }
  return {page,wx,open,measure,calls,copies,timers,toasts,switchAccount(){owner++;}};
}

test('三至五项菜单保持相同图标中心距，撤回过期同步收窄并保持右边缘',()=>{
  const f=fixture();
  const full=f.open(2);
  const four=fixture().open(1);
  const own=fixture();
  own.page.messages[2].createdAt=Date.now();
  const five=own.open(3);
  const padding=18*375/750;
  assert.equal(full.width,210);
  assert.equal(four.width,full.width);
  assert.equal((five.width-padding)/5,(full.width-padding)/4);
  assert.deepEqual(Array.from(five.actions,a=>a.label),['复制','回复','选取','撤回','删除']);
  assert.equal(four.left,55);
  const [expire]=[...f.timers.keys()];
  expire();
  const compact=f.page.data.selected;
  assert.equal(f.page.data.canRecall,false);
  assert.equal((compact.width-padding)/3,(full.width-padding)/4);
  assert.equal(compact.left+compact.width,full.left+full.width);
  assert.equal(compact.top,full.top);
});

test('选取文字仅显示本人或对方的消息原文，复制全部保留换行和空格，不改变草稿',async()=>{
  for(const seq of [1,3]){
    const {page,open,copies}=fixture();
    const body='  一行\n二行🌻  ';
    Object.assign(page.messages[seq-1],{content:body,quote:{preview:'不复制引用'}});
    page.value='草稿';
    open(seq);
    await page.act(event(seq,'selectText'));
    assert.equal(page.data.textSelection.content,body);
    assert.equal(copies.length,0);
    page.copySelectionAll();
    assert.deepEqual(copies,[body]);
    page.closeTextSelection();
    assert.equal(page.data.textSelection,null);
    assert.equal(page.value,'草稿');
  }
});

test('图片没有选取文字入口，撤回、离页或切账号后不复制',async()=>{
  const photo=fixture();
  assert.ok(!photo.open(2).actions.some(a=>a.key==='selectText'));
  await photo.page.act(event(2,'selectText'));
  assert.equal(photo.page.data.textSelection,null);
  for(const reason of ['撤回','离页','切账号']){
    const {page,open,copies,switchAccount}=fixture();
    open(1);
    await page.act(event(1,'selectText'));
    if(reason==='撤回') page.messages[0].recalled=true;
    if(reason==='离页') page.onHide();
    if(reason==='切账号') switchAccount();
    page.copySelectionAll();
    assert.equal(page.data.textSelection,null);
    assert.equal(copies.length,0);
  }
});

test('取消回复立即解除业务引用，过渡中保留预览，迟到清理不影响新回复或输入草稿',async()=>{
  const {page,open,timers}=fixture();
  page.value='草稿';
  open(1);
  await page.act(event(1,'reply'));
  page.cancelReply();
  assert.equal(page.data.reply,null);
  assert.equal(page.data.closingReply.preview,'原文');
  const [end]=[...timers].find(([,ms])=>ms===260);
  page.cancelMenu();
  page.data.selected=null;
  open(2);
  await page.act(event(2,'reply'));
  end();
  assert.equal(page.data.reply.seq,2);
  assert.equal(page.data.closingReply,null);
  page.cancelReply();
  page.replyTimer();
  assert.equal(page.data.closingReply,null);
  assert.equal(page.value,'草稿');
});

const toggle=(field,value)=>({currentTarget:{dataset:{field}},detail:{value}});
test('会话玻璃复用引导页三点液态展开与连续曲率收放动画，保留九宫格光学边层',()=>{
  const fs=require('node:fs');
  const css=fs.readFileSync('miniprogram/styles/nav-menu-motion.wxss','utf8');
  const chatCss=fs.readFileSync('miniprogram/pages/chat/index.wxss','utf8');
  const markup=fs.readFileSync('miniprogram/pages/chat/index.wxml','utf8');
  assert.doesNotMatch(css+markup,/conversation-frost|conversation-material|conversation-clear|circle-dot|is-source|settingsMaterial/);
  assert.match(chatCss,/@import "\.\.\/\.\.\/styles\/nav-menu-motion\.wxss";/);
  assert.match(chatCss,/\.chat-controls\.has-menu\{z-index:190\}/);
  assert.match(markup,/class="chat-controls \{\{settings\?'has-menu':''\}\}"/);
  assert.match(markup,/class="ob-menu-host circle-layer[^"]*"[\s\S]*?style="\{\{settingsBox\.material\}\}\{\{settingsPaint\}\}\{\{settingsMenuPaint\}\}"/);
  assert.match(markup,/id="chat-menu-motion" class="ob-flow ob-face"[^>]*bindanimationstart="settingsAnimation" bindanimationend="settingsAnimation"/);
  assert.match(markup,/class="ob-body-optics"[\s\S]*ob-tile-tl[\s\S]*ob-tile-left/);
  for(const name of ['ob-unfold','ob-merge']){
    const keys=css.split('@keyframes '+name+' {')[1].split('\n}')[0];
    assert.equal(keys.match(/clip-path:/g).length,16);
    assert.doesNotMatch(keys,/opacity|filter|transform/);
  }
  const {page,wx}=fixture();
  wx.arrayBufferToBase64=buf=>Buffer.from(buf).toString('base64');
  page.data.ready=true;
  page.settings();
  const paint=page.data.settingsPaint;
  const menuPaint=page.data.settingsMenuPaint;
  assert.match(paint,/--transfer:blur\(.+--edge-ready:1;/);
  assert.match(menuPaint,/--menu-bleed:blur\(.+--menu-contour:polygon\(.+--menu-tile-display:block;.+--menu-edge-ready:1;/);
  page.dismiss();
  assert.equal(page.data.settingsPaint,paint);
  assert.equal(page.data.settingsMenuPaint,menuPaint);
});

test('顶部会话菜单按主页、会话偏好、危险操作分组，保留开关与查找聊天记录入口',()=>{
  const markup=require('node:fs').readFileSync('miniprogram/pages/chat/index.wxml','utf8');
  const panel=markup.split('id="chat-menu-motion"')[1].split('</scroll-view>')[0];
  const groups=panel.split('class="quote-options-group conversation-group"').slice(1);
  assert.equal(groups.length,3);
  assert.match(groups[0],/user\.svg[\s\S]*查看主页/);
  assert.equal(groups[1].match(/<liquid-glass-switch/g).length,2);
  assert.match(groups[1],/bindtap="openSearch"[\s\S]*查找聊天记录/);
  assert.doesNotMatch(groups[1],/暂未开放/);
  assert.match(groups[2],/data-field="clear"[\s\S]*data-field="block"/);
});

test('会话菜单与三点按钮同心等径，短屏可滚动，展开后测量开关，收回期间不能误触或被旧回调关闭',()=>{
  const {page,wx,timers}=fixture();
  const measured=[];
  page.selectAllComponents=sel=>{
    assert.equal(sel,'.chat-switch');
    return [{measure:()=>measured.push(1)},{measure:()=>measured.push(2)}];
  };
  page.data.ready=true;
  Object.assign(page.data,{navTop:48,navButtonHeight:32});
  wx.getWindowInfo=()=>({windowWidth:375,windowHeight:310});
  wx.getMenuButtonBoundingClientRect=()=>({left:280});
  page.settings();
  const box=page.data.settingsBox;
  assert.ok(box.scroll && box.left+box.width<=272 && box.height+box.top<=294);
  assert.ok(Math.abs(box.left+box.originX-85.5)<.001 && box.top+box.originY===64);
  const origin=page.data.settingsMotion.match(/--p0:([^;]+)/)[1];
  const openEnd=page.data.settingsMotion.match(/--b15:([^;]+)/)[1].split(' ').map(parseFloat);
  assert.ok(Math.abs(box.diameter-openEnd[3]-openEnd[1]-box.width)<.02);
  assert.ok(Math.abs(box.diameter-openEnd[0]-openEnd[2]-box.height)<.02);
  page.settingsAnimation({type:'animationstart',target:{id:'chat-menu-motion'},detail:{animationName:'ob-unfold'}});
  page.settingsAnimation({type:'animationend',target:{id:'chat-menu-motion'},detail:{animationName:'ob-unfold'}});
  assert.deepEqual(measured,[1,2]);
  page.dismiss();
  assert.ok(page.data.settingsMotion.includes('--p15:'+origin+';'));
  const [fallback]=[...timers].find(([,ms])=>ms===580);
  page.settingsAnimation({type:'animationend',target:{id:'chat-menu-motion'},detail:{animationName:'ob-merge'}});
  assert.equal(page.data.settings,false);
  assert.ok(page.data.settingsMotion.includes('--p0:'+origin+';'));
  page.settings();
  fallback();
  assert.equal(page.data.settings,true);
});

test('会话菜单展开和收起时，按钮下缘与面板上缘之间的颈带保持短小',()=>{
  const navMenu=require('../miniprogram/utils/nav-menu-motion');
  for(const [windowWidth,windowHeight] of [[320,568],[375,310],[390,844],[430,932]]){
    const box=navMenu.layout({
      getWindowInfo:()=>({windowWidth,windowHeight,statusBarHeight:44}),
      getMenuButtonBoundingClientRect:()=>({left:windowWidth-94}),
    },{navTop:48,navButtonHeight:32},312,250);
    const motion=navMenu.build(box);
    const close=motion.close(navMenu.DURATION);
    for(const [style,i,scale] of [[motion.open,3,.96],[motion.open,4,.69],
      [close,4,.56],[close,5,.68],[close,6,.81],[close,7,.92]]){
      const top=parseFloat(style.split('--b'+i+':')[1]);
      const lift=parseFloat(style.split('--y'+i+':')[1]);
      const gap=top-lift-box.diameter*(1+scale)/2;
      assert.ok(gap<=box.diameter*.32, `${windowWidth}px frame ${i}: ${gap}px`);
    }
  }
});

test('会话菜单任意采样帧反向时，轮廓、尺寸与光学权重从原帧平滑接续回按钮',()=>{
  const navMenu=require('../miniprogram/utils/nav-menu-motion');
  const box=navMenu.layout({
    getWindowInfo:()=>({windowWidth:390,windowHeight:844,statusBarHeight:44}),
    getMenuButtonBoundingClientRect:()=>({left:296}),
  },{navTop:48,navButtonHeight:32},324,250);
  const motion=navMenu.build(box);
  const points=(style,index,key='p')=>style.split('--'+key+index+':')[1].split(';')[0].split(/[ ,]/).map(parseFloat);
  // Concave metaball neck during both unfold and merge.
  const fullClose=motion.close(navMenu.DURATION);
  for(const coords of [points(motion.open,4),points(fullClose,5)]){
    const v=coords.concat(coords.slice(0,4));
    const turns=[];
    for(let j=0;j<coords.length;j+=2){
      turns.push((v[j+2]-v[j])*(v[j+5]-v[j+3])-(v[j+3]-v[j+1])*(v[j+4]-v[j+2]));
    }
    assert.ok(Math.min(...turns)<-1 && Math.max(...turns)>1);
  }
  const partial=motion.close(150);
  const a=points(motion.open,4), b=points(motion.open,5);
  assert.ok(points(partial,0).every((v,i)=>Math.abs(v-(a[i]+b[i])/2)<.11));
  assert.deepEqual(points(partial,15),points(motion.idle,0));
  assert.deepEqual(points(fullClose,0),points(motion.open,15));
  assert.deepEqual(points(fullClose,15),points(motion.idle,0));
});

test('会话面板的查找占位不提交，开关不关闭面板，收起期间不重复提交',async()=>{
  const {page,timers}=fixture();
  const updates=[];
  page.data.ready=true;
  page.data.meta={pinned:false};
  page.call=async(action,params)=>{updates.push([action,params.pinned]);return params;};
  const choose=field=>page.option({currentTarget:{dataset:{field}}});
  page.settings();
  assert.equal(page.data.settings,true);
  await choose('search');
  assert.equal(updates.length,0);
  assert.equal(page.data.settingsClosing,false);
  await page.toggleOption(toggle('pinned',true));
  assert.equal(page.data.settingsClosing,false);
  assert.equal(page.data.meta.pinned,true);
  page.dismiss();
  await page.toggleOption(toggle('pinned',false));
  assert.deepEqual(updates,[['updateChatConversationState',true]]);
  assert.equal(page.data.settingsClosing,true);
  const [close]=[...timers].find(([,ms])=>ms===580);
  close();
  assert.equal(page.data.settings,false);
});

test('置顶和免打扰分别保存，失败只回退对应开关，旧轮询不覆盖开关',async()=>{
  const {page,toasts}=fixture({useSync:true});
  const tasks={};
  page.call=(action,params)=>new Promise((resolve,reject)=>{
    tasks[Object.keys(params)[0]||action]={resolve,reject};
  });
  page.data.ready=true;
  page.data.meta={pinned:false,muted:true};
  page.settings();
  const poll=page.sync();
  const pin=page.toggleOption(toggle('pinned',true));
  const mute=page.toggleOption(toggle('muted',false));
  assert.equal(page.data.meta.pinned,true);
  assert.equal(page.data.meta.muted,false);
  await page.toggleOption(toggle('muted',true));
  tasks.pinned.resolve({pinned:true,muted:true});
  await pin;
  tasks.listChatMessages.resolve({items:[],pinned:false,muted:true});
  await poll;
  assert.equal(page.data.meta.pinned,true);
  assert.equal(page.data.meta.muted,false);
  tasks.muted.reject(new Error('保存失败'));
  await mute;
  assert.equal(page.data.meta.pinned,true);
  assert.equal(page.data.meta.muted,true);
  assert.deepEqual(toasts,['保存失败']);
  assert.equal(page.data.settings,true);
});

test('撤回立即滑出，补位后保留提示，失败恢复原图和引用',async()=>{
  for(const fail of [false,true]){
    const {page,open,toasts}=fixture();
    let finish;
    page.messages[1].url='private-image';
    page.messages[2].quote={seq:2,preview:'[图片]'};
    page.call=()=>new Promise((resolve,reject)=>{finish=()=>fail?reject(new Error('撤回失败')):resolve();});
    page.paint();
    open(2);
    const pending=page.act(event(2,'recallChatMessage'));
    assert.equal(page.data.rows[1].removing,true);
    assert.equal(page.data.rows[1].url,'private-image');
    assert.equal(page.data.rows[2].quote,null);
    page.exitEnded({...event(2),detail:{animationName:'message-exit'}});
    assert.equal(page.data.rows[1].folding,true);
    assert.equal(page.data.rows[1].recalling,true);
    page.exitEnded({...event(2),detail:{animationName:'message-fold'}});
    page.paint();
    assert.equal(page.data.rows[1].recalled,true);
    assert.equal(page.data.rows[1].url,undefined);
    finish();
    await pending;
    page.paint();
    assert.equal(!!page.data.rows[1].recalled,!fail);
    assert.equal(page.data.rows[1].url,fail?'private-image':undefined);
    assert.equal(page.data.rows[2].quote?.seq,fail?2:undefined);
    assert.deepEqual(toasts,fail?['撤回失败']:[]);
  }
});

test('删除确认即滑出，慢请求期间保持移除，失败按原顺序恢复并提示',async()=>{
  for(const fail of [false,true]){
    const {page,open,toasts}=fixture();
    let finish;
    page.call=()=>new Promise((resolve,reject)=>{finish=()=>fail?reject(new Error('删除失败')):resolve();});
    page.data.reply={seq:1};
    page.messages[1].quote={seq:1,preview:'原文'};
    page.paint();
    open(1);
    const pending=page.act(event(1,'deleteChatMessage'));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(page.data.rows[0].removing,true);
    assert.equal(page.data.reply,null);
    page.exitEnded({...event(1),detail:{animationName:'message-exit'}});
    assert.equal(page.data.rows[0].folding,true);
    assert.equal(page.data.rows[0].hideStamp,true);
    assert.ok(page.data.rows[1].stamp);
    page.exitEnded({...event(1),detail:{animationName:'message-fold'}});
    page.paint();
    assert.deepEqual(Array.from(page.data.rows,r=>r.seq),[2,3]);
    assert.equal(page.data.rows[0].quote,null);
    finish();
    await pending;
    assert.deepEqual(Array.from(page.data.rows,r=>r.seq),fail?[1,2,3]:[2,3]);
    assert.deepEqual(toasts,fail?['删除失败']:[]);
    if(fail) assert.equal(page.data.rows[1].quote.preview,'原文');
  }
});

test('快速删除确认不打断滑出，超时撤回失效，回复预览合并换行且保留原文',async()=>{
  const {page,open,timers}=fixture();
  open(3);
  assert.equal(page.data.canRecall,false);
  await page.act(event(3,'deleteChatMessage'));
  assert.equal(page.data.rows[2].removing,true);
  const [exit]=[...timers].find(([,ms])=>ms===380);
  exit();
  assert.equal(page.data.rows[2].folding,true);
  const [fold]=[...timers].find(([,ms])=>ms===340);
  fold();
  assert.equal(page.data.rows.length,2);
  page.messages[0].content='第一行\n第二行';
  open(1);
  await page.act(event(1,'reply'));
  assert.equal(page.data.reply.preview,'第一行 第二行');
  assert.equal(page.messages[0].content,'第一行\n第二行');
});

test('快速撤回仍完成两段动画，补位按实际高度保持下方消息位置',async()=>{
  for(const top of [0,80,350]){
    const {page,open}=fixture();
    open(2);
    page.createSelectorQuery=()=>({
      select(){return this;},boundingClientRect(){},scrollOffset(){this.offset=true;},
      exec(done){done(this.offset?[{height:780},{scrollTop:top}]:[{height:1000}]);}
    });
    await page.act(event(2,'recallChatMessage'));
    assert.equal(page.data.stackFloor,1000);
    assert.equal(page.data.rows[1].removing,true);
    assert.ok(!page.messages[1].recalled);
    page.exitEnded({...event(2),detail:{animationName:'message-exit'}});
    assert.equal(page.data.rows[1].folding,true);
    page.exitEnded({...event(2),detail:{animationName:'message-fold'}});
    assert.equal(page.messages[1].recalled,true);
    assert.equal(page.data.stackScroll,Math.max(0,top-220));
    assert.equal(Math.max(780,page.data.stackFloor)-page.data.stackScroll,1000-top);
  }
});

test('气泡上方或下方按实际余量展开，长消息也可完整显示菜单',()=>{
  const middle=fixture().open(1,300,350);
  assert.ok(middle.top+middle.height<300);
  assert.equal(fixture().open(1,143,190).top,90);
  assert.ok(fixture().open(1,142,190).top>190);
  const down=fixture().open(1);
  assert.ok(down.top>160 && down.next>down.height);
  assert.equal(down.prior,0);
  const up=fixture().open(2,640,690);
  assert.ok(up.top+up.height<640 && -up.prior>up.height);
  assert.equal(up.next,0);
  const tall=fixture().open(1,40,780);
  assert.ok(tall.top>=90 && tall.top+tall.height<=720);
  assert.ok(tall.top+tall.height<40+tall.shift);
});

test('删除等待玻璃弹窗确认，取消、换账号、离页或消息撤回均不提交',async()=>{
  for(const reason of ['取消','换账号','离页','撤回','确认']){
    const f=fixture();
    let resolve;
    f.page.selectComponent=id=>{
      assert.equal(id,'#glass-dialog');
      return {open:options=>{
        assert.equal(options.confirmText,'删除');
        assert.equal(options.confirmTone,'danger');
        assert.match(options.content,/仅从你的聊天记录/);
        return new Promise(done=>{resolve=done;});
      },finish(){}};
    };
    f.open(1);
    const pending=f.page.act(event(1,'deleteChatMessage'));
    assert.equal(f.calls.length,0);
    if(reason==='换账号') f.switchAccount();
    if(reason==='离页'){f.page.onHide();f.page.visible=true;}
    if(reason==='撤回') f.page.messages[0].recalled=true;
    resolve({confirm:reason!=='取消'});
    await pending;
    assert.deepEqual(f.calls,reason==='确认'?[['deleteChatMessage',1]]:[]);
  }
});

test('再次长按仅收回菜单，收回期间不触发操作，隐藏后忽略迟到测量',async()=>{
  const {page,open,timers,copies,measure}=fixture();
  open(1);
  page.menu(event(2));
  assert.equal(page.data.selected.closing,true);
  await page.act(event(1,'copy'));
  assert.equal(copies.length,0);
  const [[finish,delay]]=timers;
  assert.equal(delay,popover.CLOSE_DURATION);
  finish();
  assert.equal(page.data.selected,null);
  page.menu(event(2));
  page.onHide();
  measure();
  assert.equal(page.data.selected,null);
});

test('仅本人两分钟内可撤回，支持文字复制、图片回复与仅为我删除',async()=>{
  for(const [seq,action,allowed] of [[1,'recallChatMessage',false],[2,'recallChatMessage',true],
    [3,'recallChatMessage',false],[1,'deleteChatMessage',true],[2,'unknown',false]]){
    const {page,open,calls}=fixture();
    open(seq);
    await page.act(event(seq,action));
    assert.deepEqual(calls,allowed?[[action,seq]]:[]);
  }
  const text=fixture();
  text.open(1);
  await text.page.act(event(1,'copy'));
  assert.deepEqual(text.copies,['原文']);
  const photo=fixture();
  photo.open(2);
  await photo.page.act(event(2,'copy'));
  assert.deepEqual(photo.copies,[]);
  const reply=fixture();
  reply.open(2);
  await reply.page.act(event(2,'reply'));
  assert.equal(reply.page.data.reply.seq,2);
});

test('切账号或列表重绘后旧操作失效',async()=>{
  for(const invalidate of [f=>f.switchAccount(),f=>f.page.paint()]){
    const f=fixture();
    f.open(1);
    invalidate(f);
    await f.page.act(event(1,'deleteChatMessage'));
    assert.deepEqual(f.calls,[]);
  }
});

test('气泡拦截点按，长按直接在输入栏上方打开菜单，点按列表空白仍收键盘',()=>{
  const template=require('node:fs').readFileSync(require.resolve('../miniprogram/pages/chat/index.wxml'),'utf8');
  assert.match(template,/<view id="bubble[^>]*mark:bubble[^>]*bindtouchstart="onBubbleTouch"[^>]*catchtap="onBubbleTouch"[^>]*catchlongpress="menu"/);
  assert.doesNotMatch(template,/binddragstart=/);
  assert.match(template,/bindtouchmove="{{streamTouch.move}}"/);
  assert.match(template,/<scroll-view class="stream [^>]*bindtap="onStreamTap"/);
  assert.match(template,/<textarea id="chat-input"[^>]*hold-keyboard/);
  for(const seq of [1,2]){
    const {page,wx,timers}=fixture();
    let hidden=0;
    wx.hideKeyboard=()=>hidden++;
    Object.assign(page.data,{keyboardOpen:true,keyboardSpace:336,keyboard:336,focusRequested:true});
    page.onInputFocus();
    page.createSelectorQuery=()=>({
      select(){return this;},boundingClientRect(){},
      exec(cb){cb([{top:320,bottom:390,left:55,right:350},{top:400}]);}
    });
    page.onBubbleTouch();
    page.onInputBlur();
    page.onStreamTap({mark:{bubble:true}});
    assert.equal(hidden,0);
    assert.equal([...timers.values()].includes(320),false);
    page.menu(event(seq));
    assert.equal(page.data.selected.seq,seq);
    assert.ok(page.data.selected.top+page.data.selected.height<=320);
    page.closeMenu();
    assert.equal(hidden,0);
    assert.equal(page.data.keyboardOpen,true);
    assert.equal(page.data.keyboardSpace,336);
    assert.equal(page.data.focusRequested,true);
    page.onStreamTap();
    assert.equal(hidden,0);
    page.closeTimer();
    page.onStreamTap();
    assert.equal(hidden,1);
    assert.ok([...timers.values()].includes(320));
  }
});

test('键盘正常收起后修正列表越界，缺失高度归零事件时由失焦恢复',()=>{
  const f=fixture();
  const {page,timers}=f;
  page.height=800;
  page.safeBottom=34;
  page.data.rows=page.messages.map(m=>({...m,rowKey:'seq_'+m.seq}));
  const moves=[];
  let scrollTop=700;
  page.createSelectorQuery=()=>({
    selectors:[],
    select(s){this.selectors.push(s);return this;},
    node(){this.hasNode=true;return this;},
    fields(){return this;},
    boundingClientRect(){return this;},
    exec(cb){
      if(this.hasNode){
        const space=page.data.keyboardSpace || 34;
        const scrollHeight=1200+space-34;
        cb([{node:{scrollTo:opts=>{moves.push({...opts});scrollTop=opts.top;}}},{scrollTop,bottom:800,height:800,scrollHeight},{bottom:800+scrollHeight-800-scrollTop},{height:space}]);
      }else{
        cb([{top:520,bottom:560,left:55,right:350},{top:720}]);
      }
    }
  });
  page.onInputFocus();
  page.keyboard({detail:{height:336,duration:0.25}});
  assert.equal(page.data.keyboardOpen,true);
  assert.equal(page.data.keyboardSpace,336);
  page.onStreamTap();
  // Simulate iOS keyboard collapsing while finger-hold blocked intermediate scrollTo (scrollTop stays 700).
  page.keyboard({detail:{height:0,duration:0.22}});
  assert.equal(page.data.keyboardOpen,false);
  scrollTop=700;
  // Once keyboard transition settles, clamp the stream to its new bottom.
  page.keyboardSettled({target:{id:'chat-foot'},currentTarget:{id:'chat-foot'}});
  assert.equal(page.data.keyboardSpace,0);
  assert.equal(scrollTop,400);
  // Fallback recovery if blur happens without keyboardheightchange(0).
  page.onInputFocus();
  page.keyboard({detail:{height:336,duration:0.25}});
  page.onInputBlur();
  const [blurRecover]=[...timers].find(([,ms])=>ms===320);
  blurRecover();
  assert.equal(page.data.keyboardOpen,false);
});

test('查找聊天记录复用液态玻璃与连续曲率圆角，支持关键词高亮、图片网格、分页、定位及切号隔离',async()=>{
  const fs=require('node:fs');
  const wxml=fs.readFileSync('miniprogram/pages/chat/index.wxml','utf8');
  const wxss=fs.readFileSync('miniprogram/pages/chat/index.wxss','utf8');
  assert.match(wxml,/class="chat-search-bar nav-glass"[\s\S]*?<regular-glass fixed pill/);
  assert.match(wxml,/class="chat-search-tabs nav-glass"[\s\S]*?<regular-glass fixed pill/);
  assert.match(wxml,/class="chat-search-sheet"[\s\S]*?<template is="dock-glass-surface" data="\{\{sheet: true/);
  assert.match(wxml,/class="chat-search-back"[^>]*bind:back="closeSearch"/);
  assert.match(wxss,/\.chat-search-card\{[\s\S]*clip-path:var\(--search-card-clip/);
  assert.match(wxss,/\.chat-search-photo\{[\s\S]*clip-path:var\(--search-photo-clip/);
  assert.match(wxss,/\.chat-search-card-snippet \.is-hit\{color:var\(--theme-blue, #0088FF\)/);

  const f=fixture();
  const {page,timers,switchAccount}=f;
  page.data.ready=true;
  page.data.meta={conversationId:'dm_1',peer:{accountId:'23456789',nickname:'林同学',avatarFileID:'peer-avatar'}};
  const searchCalls=[];
  let pendingResolve,pendingReject;
  page.call=async(action,params)=>{
    searchCalls.push([action,params]);
    if(action!=='searchChatMessages') return {};
    return new Promise((resolve,reject)=>{pendingResolve=resolve;pendingReject=reject;});
  };
  const located=[];
  page.locate=e=>{located.push(e.currentTarget.dataset.seq);};

  // 从三点菜单打开查找，自动收起菜单并激活玻璃面板
  page.settings();
  assert.equal(page.data.settings,true);
  page.openSearch();
  assert.equal(page.data.settingsClosing,true);
  assert.equal(page.data.searchOpen,true);
  assert.equal(page.data.searchReady,true);
  assert.equal(page.data.searchFocused,true);

  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  // 输入关键词防抖后请求云端，命中高亮并保存历史
  page.onSearchInput({detail:{value:'图书馆'}});
  const [debounce]=[...timers].find(([,ms])=>ms===220);
  debounce();
  assert.equal(searchCalls[0][0],'searchChatMessages');
  assert.equal(searchCalls[0][1].query,'图书馆');
  pendingResolve({
    items:[{seq:12,type:'text',content:'晚上七点图书馆三楼见',createdAt:Date.now(),mine:false}],
    hasMore:true,nextBeforeSeq:12,version:1
  });
  await flush();
  assert.equal(page.data.searchResults.length,1);
  assert.deepEqual(page.data.searchResults[0].segments,[
    {text:'晚上七点',hit:false},{text:'图书馆',hit:true},{text:'三楼见',hit:false}
  ]);
  assert.equal(page.data.searchHasMore,true);
  assert.deepEqual(page.data.searchHistory,['图书馆']);

  // 分页加载更早匹配并去重
  page.loadMoreSearch();
  assert.equal(searchCalls[1][1].beforeSeq,12);
  pendingResolve({
    items:[{seq:12,type:'text',content:'重复项',createdAt:Date.now(),mine:false},{seq:5,type:'text',content:'上周去过图书馆',createdAt:Date.now()-86400000,mine:true}],
    hasMore:false,nextBeforeSeq:0,version:1
  });
  await flush();
  assert.deepEqual(Array.from(page.data.searchResults,r=>r.seq),[12,5]);
  assert.equal(page.data.searchHasMore,false);

  // 切换图片标签无需关键词即可检索可见图片
  page.setSearchFilter({currentTarget:{dataset:{filter:'image'}}});
  assert.equal(page.data.searchTabIndex,2);
  assert.equal(searchCalls[2][1].filter,'image');
  assert.equal(searchCalls[2][1].query,'');
  pendingResolve({items:[{seq:9,type:'image',content:'',createdAt:Date.now(),mine:true,url:'signed-img'}],hasMore:false,nextBeforeSeq:0,version:1});
  await flush();
  assert.equal(page.data.searchResults[0].url,'signed-img');

  // 点击搜索结果关闭面板并定位到对应消息
  page.tapSearchResult({currentTarget:{dataset:{seq:9}}});
  assert.equal(page.data.searchOpen,false);
  assert.equal(page.data.searchClosing,true);
  assert.deepEqual(located,[9]);

  // 重新打开并验证旧云函数 INVALID_ACTION 降级提示与切账号迟到回包隔离
  page.openSearch();
  page.onSearchInput({detail:{value:'原文'}});
  const [debounce2]=[...timers].find(([,ms])=>ms===220);
  debounce2();
  pendingReject(Object.assign(new Error('不支持此操作'),{code:'INVALID_ACTION'}));
  await flush();
  assert.match(page.data.searchNotice,/云端搜索服务待更新/);
  assert.deepEqual(Array.from(page.data.searchResults,r=>r.seq),[1]);

  page.onSearchInput({detail:{value:'切号测试'}});
  const [debounce3]=[...timers].find(([,ms])=>ms===220);
  debounce3();
  switchAccount();
  pendingResolve({items:[{seq:99,type:'text',content:'切号测试',createdAt:Date.now(),mine:false}],hasMore:false,nextBeforeSeq:0,version:1});
  await flush();
  assert.ok(!page.data.searchResults.some(r=>r.seq===99));
});
