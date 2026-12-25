const base = require('../../utils/secondary-tab-page')(1);
const {accountMenuRoutes,menuItems,utilityMenuItems} = require('../../utils/account-menu');
const square = require('../../services/square');
const chat = require('../../services/chat');
const users = require('../../services/user');
const {showGlassModal} = require('../../utils/glass-dialog');
function hidden(x,q){
  return ![x.peer.nickname,x.peer.accountId,x.preview].some(y=>y?.toLowerCase().includes(q));
}
function stamp(ms) {
  const d=new Date(ms), today=new Date(), days=(today.setHours(0,0,0,0)-new Date(ms).setHours(0,0,0,0))/86400000;
  if (Date.now()-ms<60000) return '刚刚';
  if (!days) return [d.getHours(),d.getMinutes()].map(x=>String(x).padStart(2,'0')).join(':');
  return days===1?'昨天':days<7?'周'+'日一二三四五六'[d.getDay()]:d.getMonth()+1+'/'+d.getDate();
}
require('../../shell/panel')(1,{
  ...base,
  ...accountMenuRoutes(wx,users),
  data:{...base.data,menuItems,utilityMenuItems,menuOpen:false,menuInstant:false,membershipOpen:false,
    menuLikeCount:'—',followerCount:'—',followingCount:'—',searching:false,searchClosing:false,swipeReset:0,tabs:[{key:'dm',label:'私信'},{key:'market',label:'集市'},{key:'errand',label:'跑腿'}],
    index:0,key:'dm',rows:[],counts:{},query:'',skeletons:[0,1,2,3,4]},
  clearTimers(){
    if(typeof clearTimeout==='function'){
      if(this._searchTimer){clearTimeout(this._searchTimer);this._searchTimer=null;}
      for(const item of this._folding?.values()||[]) if(item.timer) clearTimeout(item.timer);
    }
    this._folding?.clear();
  },
  onShow(){
    this._visible=true;
    this.stopInbox?.();
    this.stopInbox=chat.observeInbox?.(refresh=>{
      if(!this._visible) return;
      this.render();
      if(refresh) this.load(0,true);
    });
    const u=users.getCachedUser(), key=chat.session();
    const switched=this.owner!==key;
    if(switched) this.clearTimers();
    const nextMenuOpen=this.canRestoreMenu(u);
    const nextLogged=!!u;
    const nextVerified=u?.role==='student' && u.certificationStatus==='approved' && !!u.schoolId;
    const patch=switched?{rows:[],counts:{},query:'',index:0,key:'dm',searching:false,searchClosing:false,
      menuLikeCount:'—',followerCount:'—',followingCount:'—',membershipOpen:false}:{};
    if(switched || this.data.menuOpen!==nextMenuOpen) patch.menuOpen=nextMenuOpen;
    if(switched || !this.data.menuInstant) patch.menuInstant=true;
    if(switched || this.data.logged!==nextLogged) {
      patch.logged=nextLogged;
      patch.busy=nextLogged && !chat.cached();
      patch.error='';
    }
    if(switched || this.data.verified!==nextVerified) patch.verified=nextVerified;
    const nextUser=u||null;
    if(switched || this.data.user!==nextUser) patch.user=nextUser;
    if(Object.keys(patch).length) this.setData(patch);
    this._menuNavigating=null;
    this.owner=key;
    this.syncNavigation();
    if(!u) {
      this.getShellDock()?.setData({chatUnread:0});
      users.restore({force:false}).then(user=>{
        if(user && this._visible && !this.data.logged && users.getCachedUser()) this.onShow();
      }).catch(()=>{});
    }
    this.render();
    this.refresh();
  },
  render(){
    const r=chat.cached();
    if(!this.data.logged || this.owner!==chat.session()) return;
    const q=this.data.query.toLowerCase();
    const entries=r?.items || [];
    const seen=new Set(entries.map(x=>x.conversationId));
    // Only conversations in the local draft index can have unsent text.
    const indexed=chat.draftRows();
    const text=new Map(indexed.map(x=>[x.conversationId,wx.getStorageSync(chat.draft(x.conversationId))||'']));
    const drafts=indexed.filter(x=>!seen.has(x.conversationId) && (x.preview || text.get(x.conversationId)));
    const combined=[...drafts.filter(x=>x.pinned),...entries,...drafts.filter(x=>!x.pinned)];
    if(this._folding?.size){
      const present=new Set(combined.map(x=>x.conversationId));
      const inserts=[];
      for(const [id,entry] of this._folding){
        if(present.has(id)) continue;
        inserts.push({at:entry.index,row:{...entry.row,folding:true}});
      }
      inserts.sort((a,b)=>a.at-b.at);
      for(const {at,row} of inserts){
        combined.splice(Math.min(at,combined.length),0,row);
      }
    }
    const rows=combined.map(x=>({...x,time:x.folding?x.time:stamp(x.updatedAt),draft:x.folding?'':(text.get(x.conversationId)||''),
      hide:x.folding?false:hidden(x,q)}));
    const patch={},prev=this.data.rows,counts=r?.unreadByChannel||{},empty=!rows.some(x=>!x.hide && !x.folding);
    if(empty!==this.data.empty) patch.empty=empty;
    if(JSON.stringify(counts)!==JSON.stringify(this.data.counts)) patch.counts=counts;
    if(rows.length<prev.length || rows.some((row,i)=>i<prev.length && row.conversationId!==prev[i].conversationId)){
      patch.rows=rows;
    }else{
      rows.forEach((row,i)=>{
        const old=prev[i];
        if(!old || !!old.folding!==!!row.folding || old.etag!==row.etag || !row.etag && JSON.stringify(old)!==JSON.stringify(row)){
          patch['rows['+i+']']=row;
        }else{
          for(const field of ['time','draft','hide']){
            if(old[field]!==row[field]) patch['rows['+i+'].'+field]=row[field];
          }
        }
      });
    }
    if(Object.keys(patch).length) this.setData(patch);
    const dock=this.getShellDock();
    if(r && dock && dock.data?.chatUnread!==r.totalUnread) dock.setData({chatUnread:r.totalUnread});
  },
  async load(offset,force,pulling=false){
    const key=this.owner;
    if(!this.data.logged || !this._visible || key!==chat.session()) return;
    const start={};
    if(pulling && !this.data.refreshing) start.refreshing=true;
    if(!pulling && !this.data.rows.length && !this.data.busy && !chat.cached()) start.busy=true;
    if(this.data.error) start.error='';
    if(Object.keys(start).length) this.setData(start);
    try {
      const list=await chat.list(offset,force);
      if(list && this._visible && key===chat.session()){
        this.render();
        if(!offset){
          const prefetch=()=>{
            if(this._visible && key===chat.session() && this.data.index===0 && !this.data.searching) chat.prefetch(chat.cached()?.items[0]?.peer.accountId);
          };
          if(!this.deferPanelTask?.('prefetch',prefetch)) prefetch();
        }
      }
    }
    catch(e){ if(this._visible && key!==chat.session() && key===this.owner) this.onShow();
      else if(this._visible && key===chat.session()) this.setData({error:e.message||'加载失败，点击重试'}); }
    finally {
      if(this._visible && key===this.owner && (this.data.busy || this.data.refreshing)){
        this.setData({busy:false,refreshing:false});
      }
    }
  },
  refresh(){return this.load(0,false);},
  pull(){this.load(0,true,true);},
  more(){
    const offset=chat.cached()?.next;
    if(!offset || this._loadingMore) return;
    this._loadingMore=true;
    Promise.resolve(this.load(offset,false)).finally(()=>{this._loadingMore=false;});
  },
  search(e){
    const q=e.detail.value.toLowerCase(), patch={query:e.detail.value,empty:true};
    this.data.rows.forEach((x,i)=>{
      const hide=hidden(x,q);
      if(!hide) patch.empty=false;
      if(hide!==x.hide) patch['rows['+i+'].hide']=hide;
    });
    this.setData(patch);
  },
  clearSearch(){
    if(!this.data.query) return;
    this.search({detail:{value:''}});
  },
  select(e){
    if(this.data.menuOpen) return;
    this.cancelSearch();
    this.setData({...e.detail,swipeReset:(this.data.swipeReset||0)+1});
  },
  startSearch(){
    if(!this.data.logged) return this.login();
    if(this.data.menuOpen || this.interactionBlocked()) return;
    if(typeof clearTimeout==='function' && this._searchTimer){clearTimeout(this._searchTimer);this._searchTimer=null;}
    this.setData({searching:true,searchClosing:false,index:0,key:'dm',swipeReset:(this.data.swipeReset||0)+1});
  },
  cancelSearch(){
    if(!this.data.searching) return;
    const patch={query:'',searching:false,empty:true};
    this.data.rows.forEach((x,i)=>{
      const hide=hidden(x,'');
      if(!hide) patch.empty=false;
      if(hide!==x.hide) patch['rows['+i+'].hide']=hide;
    });
    if(typeof setTimeout==='function'){
      if(this._searchTimer) clearTimeout(this._searchTimer);
      patch.searchClosing=true;
      this.setData(patch);
      this._searchTimer=setTimeout(()=>{
        this._searchTimer=null;
        if(this.data.searchClosing && !this.data.searching) this.setData({searchClosing:false});
      },240);
    }else{
      patch.searchClosing=false;
      this.setData(patch);
    }
  },
  login(){wx.navigateTo({url:'/pages/login/index'});},
  enter({id}){
    if(this.data.menuOpen || this.interactionBlocked() || !id) return;
    if(this.data.searching) wx.hideKeyboard?.({fail:()=>{}});
    wx.navigateTo({url:'/pages/chat/index?accountId='+id});
    chat.prefetch(id);
  },
  onHomeAvatarLoad(e){if(e.currentTarget.dataset.source===this.data.user?.avatarFileID) this.setData({avatarReady:true});},
  onAvatarError(e){if(e.currentTarget.dataset.source===this.data.user?.avatarFileID) this.setData({avatarReady:false});},
  interactionBlocked(){return this.data.membershipOpen || this.owner!==chat.session();},
  stopMenuEvent(){},
  openMenu(){
    if(!this._visible || this.data.menuOpen || this.interactionBlocked()) return;
    const user=users.getCachedUser();
    if(!user) return this.login();
    this.cancelSearch();
    this.setData({menuOpen:true,menuInstant:false});
    this.syncNavigation();
    this.refreshAccountStats(user,square);
  },
  closeMenu(){
    if(!this.data.menuOpen || this._menuNavigating) return;
    this.setData({menuOpen:false,menuInstant:false});
    this.syncNavigation();
  },
  prepareMenuReturn(){
    if(!this._menuNavigating || this._unloaded) return;
    const user=users.getCachedUser();
    this.setData({user:user||null,menuOpen:this.canRestoreMenu(user),menuInstant:true});
    this.syncNavigation(true);
  },
  syncNavigation(preparing){this.syncMenuDock(1,preparing);},
  onHide(){
    this.stopInbox?.();
    this.stopInbox=null;
    this.clearTimers();
    base.onHide.call(this);
    const patch={swipeReset:(this.data.swipeReset||0)+1,searchClosing:false};
    if(!this._menuNavigating) Object.assign(patch,{menuOpen:false,membershipOpen:false});
    this.setData(patch);
  },
  onUnload(){this.stopInbox?.();this.clearTimers();base.onUnload.call(this);},
  certify(){wx.navigateTo({url:'/pages/certification/index'});},
  foldConversation(row,index){
    if(typeof setTimeout!=='function') return;
    this._folding ||= new Map();
    const id=row.conversationId;
    const prev=this._folding.get(id);
    if(prev?.timer) clearTimeout(prev.timer);
    const entry={index,row,timer:null};
    entry.timer=setTimeout(()=>{
      if(this._folding?.get(id)!==entry) return;
      this._folding.delete(id);
      if(this._visible) this.render();
    },230);
    this._folding.set(id,entry);
  },
  async update(e){
    const {i,field}=e.currentTarget.dataset, row=this.data.rows[i], key=this.owner;
    if(!row || !['clear','pinned','muted'].includes(field) || this.interactionBlocked()) return;
    const op=key+':'+row.conversationId+':'+field;
    this.updating ||= new Set();
    if(this.updating.has(op)) return;
    this.updating.add(op);
    this.setData({swipeReset:(this.data.swipeReset||0)+1});
    try{
      if(field==='clear' && !(await showGlassModal(this,{title:'删除会话',content:'只删除你这边的聊天记录。',confirmText:'删除',confirmTone:'danger'})).confirm) return;
      if(!this._visible || key!==chat.session()) return;
      if(field==='clear') this.foldConversation(row,Number(i)||0);
      const result=field==='clear'?await chat.clearConversation(row.peer.accountId,row.conversationId):
        await chat.call('updateChatConversationState',{accountId:row.peer.accountId,[field]:!row[field]});
      if(key!==chat.session()) return;
      if(result.draftError && this._visible) getApp().showGlassToast({title:'本地草稿清除失败',icon:'none'});
      if(this._visible) this.load(0,true);
    } catch(err){
      if(field==='clear' && this._folding?.has(row.conversationId)){
        const entry=this._folding.get(row.conversationId);
        if(entry?.timer && typeof clearTimeout==='function') clearTimeout(entry.timer);
        this._folding.delete(row.conversationId);
        if(this._visible) this.render();
      }
      if(this._visible && key===chat.session()) getApp().showGlassToast({title:err.message,icon:'none'});
    }
    finally{this.updating.delete(op);}
  }
});
