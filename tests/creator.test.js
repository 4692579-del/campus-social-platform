const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const stats = require('../miniprogram/pages/creator/stats');
const { accountMenuRoutes } = require('../miniprogram/utils/account-menu');

const now = new Date(2027,0,3,12).getTime();
const post = (_id, days=0) => ({_id, createdAt: new Date(2027,0,3-days), isOwn:true, likeCount:1});
test('按本地自然日跨年分组，去重、排除其他来源，互动与排行使用同一口径',()=>{
  const a={...post('a',6),replyCount:3,bookmarkCount:1,quoteCount:2};
  const feed={items:[a,a,post('b'),post('old',7),{...post('c'),scope:'campus'},{...post('d'),isOwn:false}],hasMore:true};
  const view=stats.summarize(feed,1,now);
  assert.equal(view.limited,true);
  assert.deepEqual(view.metrics.map(m=>m.value),[3,9,3]);
  assert.deepEqual(view.parts.map(m=>m.value),[3,3,1,2]);
  assert.deepEqual(view.bars.map(b=>b.value),[1,7,0,0,0,0,0,1]);
  assert.equal(view.bars[0].date,'12/27');
  assert.equal(view.ranked[0].id,'a');
  assert.equal(stats.summarize(feed,0,now).count,3);
  assert.equal(stats.summarize(feed,2,now).limited,true);
});
test('空数据和零互动没有虚构排行或无效百分比',()=>{
  for(const items of [[],[{...post('a'),likeCount:0}]]){
    const view=stats.summarize({items,hasMore:false},1,now);
    assert.deepEqual(view.ranked,[]);
    assert.ok(view.parts.every(p=>p.percent===0));
    assert.ok(view.bars.every(p=>p.height===0));
  }
});
test('侧栏直达创作者空间，防止重复跳转',()=>{
  const routes=[];
  const page={...accountMenuRoutes({navigateTo:opts=>routes.push(opts.url)},{getSessionVersion:()=>1}),
    data:{user:{_id:'me'},menuOpen:true},interactionBlocked:()=>false};
  const event={currentTarget:{dataset:{key:'creator'}}};
  page.selectMenuItem(event);
  page.selectMenuItem(event);
  assert.deepEqual(routes,['/pages/creator/index']);
  assert.equal(page.data.menuOpen,true);
});
function fixture(list,cached) {
  let page;
  const users={key:'me',searchSessionKey:()=>users.key,getCachedUser:()=>({_id:users.key})};
  const services={user:users,square:{list,cachedOwnFeed:()=>cached},stats,navigation:{},
    campus:require('../miniprogram/utils/campus'),vectors:require('../miniprogram/pages/creator/vectors')};
  vm.runInNewContext(fs.readFileSync('miniprogram/pages/creator/index.js','utf8'),{
    require:path=>services[path.split('/').pop()],getCurrentPages:()=>[],
    Page:spec=>{page={...spec,setData(patch){Object.assign(this.data,patch);}};},
  });
  page.onLoad();
  page.data.active=true;
  return {page,users,square:services.square};
}
const recent = {_id:'one',createdAt:Date.now(),likeCount:2};
test('自定义日期包含首尾两天，单日、跨年和恢复全部同步更新图表和排行',async()=>{
  const items=[new Date(2026,11,30,23,59),new Date(2026,11,31),new Date(2027,0,1,23,59,59,999),new Date(2027,0,2)]
    .map((createdAt,i)=>({...recent,_id:String(i),likeCount:i+1,createdAt}));
  const {page}=fixture(()=>({items,hasMore:false}));
  page.data.today='2027-01-03';
  const set=(field,value)=>page.changeDate({currentTarget:{dataset:{field}},detail:{value}});
  await page.load();
  set('startDate','2026-12-31');
  set('endDate','2027-01-01');
  assert.equal(page.data.stats.count,2);
  assert.equal(page.data.stats.interactions,5);
  assert.deepEqual(page.data.stats.bars.map(b=>b.value),[1,1]);
  assert.equal(page.data.stats.bars[1].tick,'1/1');
  set('startDate','2027-01-01');
  set('endDate','2026-01-01');
  assert.equal(page.data.stats.count,1);
  assert.equal(page.data.stats.ranked[0].id,'2');
  page.allTime();
  assert.equal(page.data.stats.count,4);
});
test('切换校园圈只读取本人当前学校的作品，广场迟到响应不覆盖，失去认证时清空',async()=>{
  let resolve;
  const {page,users,square}=fixture(()=>new Promise(done=>{resolve=done;}));
  const student={role:'student',certificationStatus:'approved',schoolId:'s1'};
  users.getCachedUser=()=>student;
  const old=page.load();
  square.cachedPublicContent=()=>null;
  square.listPublicContent=async (account,kind,options)=>{
    assert.equal(account,'');
    assert.equal(kind,'all');
    assert.equal(options.scope,'campus');
    return {items:[recent,{...recent,_id:'school',scope:'campus',likeCount:8}],hasMore:false};
  };
  await page.chooseScope({detail:{index:1}});
  resolve({items:[recent],hasMore:false});
  await old;
  assert.equal(page.data.stats.interactions,8);
  assert.equal(page.data.stats.ranked[0].id,'school');
  student.certificationStatus='unverified';
  await page.load();
  assert.equal(page.data.stats,null);
  assert.match(page.data.error,/学校认证/);
});
test('仅请求本人列表，合并分页不重复计数，刷新失败保留已展示统计',async()=>{
  const calls=[];
  const {page}=fixture(async opts=>{
    calls.push(opts);
    if(calls.length>2) throw Error();
    return opts.offset ? {items:[recent,{...recent,_id:'two'}],nextOffset:2,hasMore:false}
      : {items:[recent],nextOffset:1,hasMore:true};
  });
  await page.load();
  assert.ok(calls.every(c=>c.mine===true));
  assert.equal(calls[1].offset,1);
  assert.equal(page.data.stats.count,2);
  page.changeMetric({detail:{index:2}});
  assert.equal(page.data.stats.bars.at(-1).value,4);
  await page.load(true);
  assert.equal(page.data.stats.count,2);
  assert.ok(page.data.error);
});
test('首次分页中断后标记部分统计，继续加载后解除标记',async()=>{
  let attempts=0;
  const {page}=fixture(async ({offset})=>{
    if(!offset) return {items:[recent],nextOffset:1,hasMore:true};
    if(!attempts++) throw Error();
    return {items:[recent],nextOffset:1,hasMore:false};
  });
  await page.load();
  assert.equal(page.data.stats.limited,true);
  await page.load(false,true);
  assert.equal(page.data.stats.limited,false);
  assert.equal(page.data.error,'');
});
test('显示本人缓存，切换账号后丢弃迟到响应',async()=>{
  let resolve;
  const cached={items:[recent],mine:true,hasMore:false};
  const {page,users}=fixture(()=>new Promise(done=>{resolve=done;}),cached);
  const task=page.load();
  assert.equal(page.data.stats.count,1);
  users.key='other';
  resolve(cached);
  await task;
  assert.equal(page.data.stats,null);
});

test('自动读完五页以后的历史，两个范围均不按时间截断',async()=>{
  for(const scope of ['square','campus']){
    const items=Array.from({length:123},(_,i)=>({...recent,_id:String(i),scope,createdAt:Date.now()-i*86400000}));
    const read=({offset=0})=>({items:items.slice(0,offset+20),hasMore:offset+20<items.length,nextOffset:offset+20});
    const {page,users,square}=fixture(read);
    page.data.scope=scope;
    users.getCachedUser=()=>({role:'student',certificationStatus:'approved',schoolId:'s1'});
    square.cachedPublicContent=()=>null;
    square.listPublicContent=(_,kind,options)=>read(options);
    await page.load();
    assert.equal(page.data.stats.count,123);
    assert.equal(page.data.stats.limited,false);
  }
});
test('全部时间按跨度切换月和年，旧作品计入总数和排行',()=>{
  for(const [age,unit] of [[120,'月'],[1200,'年']]){
    const view=stats.summarize({items:[post('today'),{...post('old',age),likeCount:12}]},2,now);
    assert.equal(view.unit,unit);
    assert.equal(view.bars.reduce((sum,b)=>sum+b.value,0),13);
    assert.equal(view.ranked[0].id,'old');
  }
});
