// Keep the exact compressed file for retries. The server signs its bytes with
// clientMsgId, so a lost acknowledgement must never trigger a new encoding.
const prepared=new WeakMap();
// Base64 adds about a third to the binary size. Leave room for the rest of
// the cloud request on mobile, including the session and reply metadata.
const budgets=[350*1024,150*1024,64*1024,28*1024];
function initialLevel(){
  try{
    const device=wx.getDeviceInfo?.() || wx.getSystemInfoSync?.();
    return /^(ios|android|ohos|harmony(?:os)?)$/i.test(device?.platform)?2:0;
  }catch{return 0;}
}
const native=(name,options)=>new Promise((resolve,reject)=>{
  wx[name]({...options,success:resolve,fail:reject});
});
async function prepare(src,level,progress){
  const limit=budgets[level];
  const info=await native('getImageInfo',{src});
  const {size}=await native('getFileInfo',{filePath:src});
  if(!size || !info.width || !info.height) throw new Error('无法读取图片，请重新选择');
  progress(25,info);
  if(size<=limit && /^(jpe?g|png)$/i.test(info.type)) return src;
  const edge=Math.max(info.width,info.height);
  let scale=Math.min(1,(level>=2?1440:1920)/edge);
  for(const quality of [80,72,62,50,42]){
    const compressedWidth=Math.max(1,Math.round(info.width*scale));
    const {tempFilePath}=await native('compressImage',{src,quality,compressedWidth});
    const file=await native('getFileInfo',{filePath:tempFilePath});
    if(!file.size) throw new Error('图片压缩失败，请重新选择');
    if(file.size<=limit) return tempFilePath;
    scale*=Math.max(0.45,Math.min(0.85,Math.sqrt(limit/file.size)*0.95));
  }
  throw new Error('图片压缩后仍过大，请选择较小的图片');
}
async function sendImage(row,send,progress=()=>{}){
  let state=prepared.get(row);
  let retried=false;
  for(;;){
    let image;
    try{
      if(!state?.path){
        const level=state?.level??initialLevel();
        const path=await prepare(row.url,level,progress);
        state={level,path};
        prepared.set(row,state);
      }
      progress(50);
      image=await new Promise((resolve,reject)=>wx.getFileSystemManager().readFile({
        filePath:state.path,encoding:'base64',success:r=>resolve(r.data),fail:reject
      }));
    }catch(err){
      throw new Error(err?.message || '无法处理图片，请重新选择');
    }
    if(!image || image.length>4*Math.ceil(budgets[state.level]/3)) throw new Error('图片读取异常，请重新选择');
    // The cloud call has no byte counter. Only completed stages advance the UI.
    progress(75);
    try{
      const result=await send(image);
      prepared.delete(row);
      progress(100);
      return result;
    }catch(err){
      if(err.code==='IMAGE_PAYLOAD_LIMIT' && !state.uncertain && state.level+1<budgets.length){
        let level=state.level+1;
        while(level<budgets.length && 4*Math.ceil(budgets[level]/3)>=image.length) level++;
        if(level===budgets.length) throw err;
        state={level};
        prepared.set(row,state);
        continue;
      }
      state.uncertain=true;
      if(!err.retryable || retried) throw err;
      retried=true;
      await new Promise(resolve=>setTimeout(resolve,500));
    }
  }
}
module.exports=sendImage;
