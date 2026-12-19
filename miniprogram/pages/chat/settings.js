const chat=require('../../services/chat');
const {readTabLayout}=require('../../utils/tab-page-layout');
Page({
  back(){wx.navigateBack();},
  onHide(){this.visible=false;},
  onUnload(){this.visible=false;},
  onShow(){
    this.visible=true;
    if(this.owner!==chat.session()) return this.back();
    this.load();
  },
  onLoad({accountId}){
    this.owner=chat.session();
    this.id=accountId;
    this.saving=new Set();
    this.setData({...readTabLayout(wx),meta:chat.snapshot(this.id)?.meta||null});
  },
  async load(){
    const ticket=this.loading={};
    try{
      const meta=await chat.call('getOrCreateDmConversation',{accountId:this.id});
      if(this.visible && ticket===this.loading && this.owner===chat.session()){
        for(const field of this.saving) meta[field]=this.data.meta[field];
        this.setData({meta});
      }
    }catch(e){if(this.visible && ticket===this.loading && this.owner===chat.session()) getApp().showGlassToast({title:e.message,icon:'none'});}
  },
  async toggle(e){
    const field=e.currentTarget.dataset.field;
    if(!this.visible || !this.data.meta || this.owner!==chat.session() ||
      !['pinned','muted'].includes(field) || this.saving.has(field)) return;
    const previous=!!this.data.meta[field];
    this.saving.add(field);
    this.setData({meta:{...this.data.meta,[field]:!previous}});
    try{
      await chat.call('updateChatConversationState',{accountId:this.id,[field]:!previous});
    }catch(err){
      if(this.visible && this.owner===chat.session()){
        this.setData({meta:{...this.data.meta,[field]:previous}});
        getApp().showGlassToast({title:err.message,icon:'none'});
      }
    }finally{this.loading=null;this.saving.delete(field);}
  }
});
