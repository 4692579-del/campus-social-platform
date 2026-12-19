const test=require('node:test');
const assert=require('node:assert/strict');
const {loadWxModule}=require('./helpers/vm-source');

function fixture(sizes,responses,platform='devtools'){
  const calls=[],compressions=[],reads=[];
  const wx={
    getDeviceInfo:()=>({platform}),
    getImageInfo:({success})=>success({width:3000,height:4000,type:'jpeg'}),
    getFileInfo:({filePath,success})=>success({size:sizes[filePath]}),
    compressImage:({compressedWidth,quality,success})=>{
      compressions.push({compressedWidth,quality});
      success({tempFilePath:String(compressions.length)});
    },
    getFileSystemManager:()=>({readFile({filePath,success}){
      reads.push(filePath);
      success({data:Buffer.alloc(sizes[filePath],Number(filePath)).toString('base64')});
    }}),
    cloud:{async callFunction({data}){
      calls.push(data);
      const next=responses.shift();
      if(next?.errMsg) throw next;
      return {result:next||{success:true,seq:7}};
    }}
  };
  const users={searchSessionKey:()=>1,getCachedUser:()=>({accountId:'12345678'}),cloudSession:()=>({})};
  const chat=loadWxModule('services/chat.js',wx,{require:()=>users});
  const sendImage=loadWxModule('pages/chat/image-send.js',wx,{setTimeout:fn=>fn()});
  const row={url:'0',clientMsgId:'test-image'};
  const run=progress=>sendImage(row,image=>chat.call('sendChatMessage',{
    accountId:'23456789',type:'image',content:'',clientMsgId:row.clientMsgId,image
  }),progress);
  return {run,calls,compressions,reads};
}

test('小图直接发送，避免再次有损压缩',async()=>{
  const {run,calls,compressions}=fixture([50000],[]);
  assert.equal((await run()).seq,7);
  assert.equal(compressions.length,0);
  assert.equal(Buffer.from(calls[0].image,'base64').length,50000);
});

test('图片进度按处理阶段推进，发送失败不报告完成，重试成功才到 100%',async()=>{
  const steps=[];
  const {run}=fixture([300000,42000],[{success:false,message:'未确认'}],'ios');
  await assert.rejects(run(n=>steps.push(n)),/未确认/);
  assert.deepEqual(steps,[25,50,75]);
  steps.length=0;
  await run(n=>steps.push(n));
  assert.deepEqual(steps,[50,75,100]);
});

test('高分辨率图片先降尺寸，明确超出请求限制后继续压缩',async()=>{
  const {run,calls,compressions,reads}=fixture([5000000,700000,300000,120000],[{errMsg:'request entity too large 413'}]);
  assert.equal((await run()).seq,7);
  assert.deepEqual(reads,['2','3']);
  assert.ok(compressions[1].compressedWidth<compressions[0].compressedWidth);
  assert.ok(calls[1].image.length<calls[0].image.length);
  assert.equal(calls[0].clientMsgId,calls[1].clientMsgId);
});

test('超时只自动重试一次，手动重发复用同一文件和消息编号',async()=>{
  const {run,calls,compressions}=fixture([2000000,320000],[{errMsg:'timed out'},{errMsg:'timeout'}]);
  await assert.rejects(run(),/图片发送超时/);
  assert.equal(calls.length,2);
  assert.equal((await run()).seq,7);
  assert.equal(compressions.length,1);
  assert.deepEqual(calls[0],calls[1]);
  assert.deepEqual(calls[0],calls[2]);
});

test('权限拒绝不自动重试，未知异常只显示错误码',async()=>{
  const {run,calls}=fixture([28000],[{success:false,code:'DM_TEXT_ONLY',message:'对方回复前仅可发送文字'},
    {errMsg:'errCode: -500123 secret-data'}]);
  await assert.rejects(run(),/仅可发送文字/);
  await assert.rejects(run(),e=>e.message.includes('-500123')&&!e.message.includes('secret-data'));
  assert.equal(calls.length,2);
});

test('压缩后仍过大时不读取 Base64 或调用云函数',async()=>{
  const {run,reads,calls}=fixture(Array(6).fill(2000000),[]);
  await assert.rejects(run(),/压缩后仍过大/);
  assert.equal(reads.length,0);
  assert.equal(calls.length,0);
});

test('真机照片在首次调用前限制编码大小，模拟器保留原图',async()=>{
  for(const platform of ['ios','android','ohos','devtools']){
    const {run,calls,reads}=fixture([260000,130000,64000],[],platform);
    await run();
    if(platform==='devtools') assert.deepEqual(reads,['0']);
    else{
      assert.deepEqual(reads,['2']);
      assert.ok(Buffer.byteLength(JSON.stringify(calls[0]))<90*1024);
    }
  }
});

test('真机 data exceed max size 和嵌套错误均触发降档，同一编号不会重复发送',async()=>{
  for(const err of [{errMsg:'cloud.callFunction:fail data exceed max size'},
    {errMsg:'fail',cause:{message:'DATA_EXCEED_MAX_SIZE'}},{errMsg:'data too large'}]){
    const {run,calls}=fixture([62000,24000],[err],'ios');
    assert.equal((await run()).seq,7);
    assert.equal(calls.length,2);
    assert.equal(calls[1].clientMsgId,calls[0].clientMsgId);
    assert.equal(Buffer.from(calls[1].image,'base64').length,24000);
  }
});

test('未识别的真机错误保留安全的大小提示，不泄漏异常内容或更改图片重发',async()=>{
  const {run,calls}=fixture([45000],[{errMsg:'fail secret-data'}],'ios');
  await assert.rejects(run(),e=>e.message.includes('59KB')&&!e.message.includes('secret-data'));
  assert.equal(calls.length,1);
});
