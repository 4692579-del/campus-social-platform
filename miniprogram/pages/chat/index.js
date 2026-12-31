const chat = require('../../services/chat');
const users = require('../../services/user');
const { readTabLayout } = require('../../utils/tab-page-layout');
const { readGlassMaterial } = require('../../utils/dock-transparency');
const { CLOSE_DURATION, popoverLayout } = require('../../utils/post-popover');
const navMenu = require('../../utils/nav-menu-motion');
const { listCardClip = '', photoCardClip = '' } = require('../../utils/continuous-card') || {};
const chatSearch = require('./chat-search') || {};
const { showGlassModal } = require('../../utils/glass-dialog');
const CHAT_MENU_HEIGHT = 6 * 44 + 2 * 16 + 2 * 8;
const SEARCH_TABS = [
  { key: 'all', label: '全部' },
  { key: 'text', label: '文字' },
  { key: 'image', label: '图片' },
];
const SEARCH_SENDERS = [
  { key: 'all', label: '全部' },
  { key: 'mine', label: '我' },
  { key: 'peer', label: '对方' },
];
const messageActions=[
  {key:'copy',label:'复制',icon:'copy'},
  {key:'reply',label:'回复',icon:'reply'},
  {key:'selectText',label:'选取',icon:'select'},
  {key:'recallChatMessage',label:'撤回',icon:'recall'},
  {key:'deleteChatMessage',label:'删除',icon:'delete'}
];
function canRecall(message){
  return message.mine && Date.now()-message.createdAt<=120000;
}
function messageMenu(rect,foot,navHeight,mine,recallable,type){
  const {windowWidth}=wx.getWindowInfo();
  const unit=windowWidth/750, gap=16*unit, height=90*unit;
  // The shared glass surface has 9rpx padding on both sides.
  const actions=messageActions.filter(a=>(a.icon!=='recall'||recallable) && (a.icon!=='select'||type==='text'));
  const width=(18+(420-18)/4*actions.length)*unit;
  const above=rect.top-navHeight, below=foot.top-rect.bottom;
  const needed=height+gap;
  const up=above>=needed || (below<needed && above>=below);
  const edge=up?rect.top:rect.bottom;
  const ideal=up?edge-gap-height:edge+gap;
  const top=Math.max(navHeight,Math.min(ideal,foot.top-height));
  // A very tall message may need to move as well to bring its nearest edge into view.
  const shift=top-ideal, space=height+2*gap;
  const x=mine?rect.right-36*unit:rect.left+36*unit;
  const y=edge+shift;
  const anchor={left:x-32*unit,width:64*unit,top:y-32*unit,bottom:y+32*unit};
  const layout=popoverLayout(wx,anchor,1,{origin:'message',placement:{
    width,center:mine?rect.right-width/2:rect.left+width/2,
    bottom:top-6,centerX:x,originY:y
  }});
  return {...layout,actions,shift,prior:shift-(up?space:0),next:shift+(up?0:space)};
}
function clock(ms) {
  const d=new Date(ms);
  return [d.getHours(),d.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':');
}
function readSafeBottom(info){
  const bottom=Number(info?.safeArea?.bottom), height=Number(info?.windowHeight);
  return Number.isFinite(bottom) && Number.isFinite(height) && bottom>0 && height>=bottom ? Math.max(0,Math.round(height-bottom)) : 0;
}
function keyboardDurationMs(raw,opening){
  const value=Number(raw);
  const ms=value>0 && value<=1?Math.round(value*1000):Math.round(value);
  return ms>=80 && ms<=600?ms:(opening?250:220);
}
function messageKey(m){
  return m.mine && m.clientMsgId ? 'mine_'+m.clientMsgId : 'seq_'+m.seq;
}
function photoBounds({width,height}){
  const scale=Math.min(440/width,640/height);
  return {photoWidth:Math.max(1,Math.round(width*scale)),photoHeight:Math.max(1,Math.round(height*scale))};
}
function mergePhotos(items,messages,pending){
  if(!items.some(m=>m.type==='image' && !m.recalled)) return items;
  const photos=new Map();
  for(const row of [...messages,...pending]){
    if(row.type==='image' && !row.recalled) photos.set(messageKey(row),row);
  }
  return items.map(m=>{
    if(m.type!=='image' || m.recalled) return m;
    const prior=photos.get(messageKey(m));
    const next={...m,photoError:!m.url};
    if(prior?.photoWidth) Object.assign(next,{photoWidth:prior.photoWidth,photoHeight:prior.photoHeight});
    // Keep the decoded image on this page only. Preview still requests fresh authorization.
    if(m.url && prior?.url && !prior.photoError && (prior.loaded || prior.status)){
      next.displayUrl=prior.displayUrl||prior.url;
      next.loaded=!!prior.loaded;
    }
    return next;
  });
}
function grouped(rows, entering) {
  const near=(a,b)=>a && b && !a.recalled && !b.recalled && a.mine===b.mine &&
    b.createdAt-a.createdAt<120000 && new Date(a.createdAt).toDateString()===new Date(b.createdAt).toDateString();
  return rows.map((m,i)=>{
    const prev=rows[i-1], d=new Date(m.createdAt), time=clock(m.createdAt);
    const day=!prev || new Date(prev.createdAt).toDateString()!==d.toDateString();
    // Keep the same bubble when the server replaces a local message with its assigned sequence.
    const rowKey=messageKey(m);
    const isEntering=!!entering && (m.mine?entering.has(m.clientMsgId):entering.has(rowKey));
    return {...m,rowKey,entering:isEntering,close:!!near(prev,m),
      stamp:day ? (d.getMonth()+1)+'月'+d.getDate()+'日 '+time : m.createdAt-prev.createdAt>300000 ? time : ''};
  });
}
function toast(title){getApp().showGlassToast({title:title||'网络异常，请重试',icon:'none'});}
Page({
  data:{rows:[],anchor:'',sendScroll:false,stackFloor:0,stackScroll:'',glassStyle:'',canSend:false,native:'',inputLines:1,keyboard:0,keyboardSpace:0,keyboardOpen:false,keyboardDuration:250,safeBottom:0,focusRequested:false,ready:false,reply:null,closingReply:null,meta:{},saving:{},selected:null,textSelection:null,closingTextSelection:null,flashVersion:0,newBelow:false,newBelowCount:0,lastBanner:'正在加载消息',loadingOlder:false,searchOpen:false,searchClosing:false,searchReady:false,searchFocused:false,searchQuery:'',searchQueryTrimmed:'',searchFilter:'all',searchTabIndex:0,searchSender:'all',searchTabs:SEARCH_TABS,searchSenders:SEARCH_SENDERS,searchResults:[],searchHistory:[],searchLoading:false,searchLoadingMore:false,searchHasMore:false,searchError:'',searchNotice:'',searchSummary:'',searchSheetKey:'',searchCardClip:listCardClip,searchPhotoClip:photoCardClip},
  onLoad({accountId}){
    this.id=accountId;
    this.owner=chat.session();
    this.editVersion=chat.editVersion?.();
    this.messages=[];
    this.pending=[];
    this.entering=new Set();
    // Signed media URLs expire after 120s. Fresh ones can open the viewer without another read.
    this.mediaAt=new Map();
    const saved=chat.snapshot(accountId);
    const summary=!saved && (chat.cached()?.items.find(row=>row.peer.accountId===accountId) ||
      (chat.peerHint?.(accountId) && {peer:chat.peerHint(accountId)}));
    const windowInfo=wx.getWindowInfo();
    this.height=windowInfo.windowHeight;
    this.safeBottom=readSafeBottom(windowInfo);
    const initial={...readTabLayout(wx),glassStyle:readGlassMaterial(wx),safeBottom:this.safeBottom};
    Object.assign(initial,this.ensureMenuGeometry(initial,windowInfo));
    try{
      const device=wx.getDeviceInfo?.() || wx.getSystemInfoSync?.();
      initial.nativeTextareaMetrics=['ios','android','ohos','harmony'].includes(String(device?.platform).toLowerCase());
    }catch{initial.nativeTextareaMetrics=false;}
    if(saved){
      this.messages=saved.items.map(row=>({...row}));
      // Media must be re-authorized on entry. Text-only snapshots can resume at the last cursor.
      if(!this.messages.some(row=>row.type==='image')) this.after=saved.after;
      this.version=saved.meta.version;
      this.before=saved.before;
      this.more=saved.more;
      Object.assign(initial,this.restoreDraft(saved.meta),{meta:saved.meta,ready:true,
        rows:grouped(this.messages),...this.deliveryState(),hasOlder:saved.more,anchor:'bottom'});
    }else if(summary){
      initial.meta={peer:summary.peer};
    }
    // A name that arrives with the first read fades in instead of popping into the bar.
    if(!initial.meta?.peer?.nickname) initial.titleLate=true;
    this.setData(initial);
  },
  restoreDraft(meta){
    this.key=chat.draft(meta.conversationId);
    this.value=wx.getStorageSync(this.key)||'';
    this.savedDraft=this.value;
    return {native:this.value,canSend:!!this.value.trim()};
  },
  current(){return this.visible && this.owner===chat.session();},
  onReady(){
    this.scheduleAnchorRelease();
    if(!wx.createIntersectionObserver) return;
    // Observe the end sentinel instead of sending every scroll event to JS.
    this.endObserver=wx.createIntersectionObserver(this,{initialRatio:1});
    this.endObserver.relativeTo('.stream',{bottom:48}).observe('#bottom',entry=>{
      if(!this.current() || this.unloaded) return;
      this.readingHistory=entry.intersectionRatio<=0;
      if(this.readingHistory) return;
      if(this.data.newBelow || this.data.newBelowCount) this.setData({newBelow:false,newBelowCount:0});
      if(this.deferredRead){
        this.markVisibleRead(this.deferredRead);
        this.deferredRead=0;
      }
    });
  },
  showLatest(){
    if(this.current()) this.renderRows({},'send');
  },
  onShow(){
    this.visible=true;
    this.activeUntil=Date.now()+30000;
    if(this.repaintOnShow && this.current()){
      this.repaintOnShow=false;
      this.paint();
    }
    const glassStyle=readGlassMaterial(wx);
    if(glassStyle!==this.data.glassStyle) this.setData({glassStyle});
    if(this.current() && this.data.meta.unreadCount && this.after && this.messages[this.messages.length-1]?.seq===this.after){
      this.markVisibleRead(this.after);
    }
    this.sync();
  },
  markVisibleRead(seq){
    if(this.readingHistory){this.deferredRead=seq;return;}
    if(this.reading===seq || this.readThrough>=seq) return;
    this.reading=seq;
    this.call('markChatRead',{seq}).then(result=>{
      if(!result.stale && this.owner===chat.session()) this.readThrough=Math.max(this.readThrough||0,seq);
    }).catch(()=>{
      // The shared badge rolls back. The next foreground poll retries the real cursor.
    }).finally(()=>{if(this.reading===seq) this.reading=null;});
  },
  onHide(){
    this.flushDraft();
    this.visible=false;
    this.bubbleTouchUntil=0;
    this.inputFocused=false;
    this.dismissingKeyboard=false;
    this.scrollTicket=null;
    this.lastKeyboardHeight=0;
    this.pendingKeyboardSpace=null;
    this.loadingTicket=null;
    this.confirmingOption=null;
    for(const removal of this.removals?.values() || []) this.finishExit(removal);
    this.stackTicket=null;
    if(this.deletePrompt){
      this.deletePrompt=null;
      this.selectComponent('#glass-dialog')?.finish(false);
    }
    this.cancelMenu();
    this.entering.clear();
    this.request=null;
    clearTimeout(this.timer);
    clearTimeout(this.flash);
    clearTimeout(this.replyTimer);
    clearTimeout(this.settingsTimer);
    this.settingsLayout=null;
    clearTimeout(this.searchDebounceTimer);
    clearTimeout(this.searchCloseTimer);
    this.searchTicket=null;
    clearTimeout(this.textSelectionTimer);
    clearTimeout(this.keyboardSpaceTimer);
    clearTimeout(this.keyboardRetryTimer);
    clearTimeout(this.keyboardJitterTimer);
    clearTimeout(this.blurResetTimer);
    clearTimeout(this.anchorTimer);
    this.setData({keyboard:0,keyboardSpace:0,keyboardOpen:false,focusRequested:false,sendScroll:false,anchor:'',selected:null,textSelection:null,closingTextSelection:null,settings:false,settingsClosing:false,settingsInterrupted:false,...(this.menuGeometry?{settingsMotion:this.menuGeometry.idle}:{}),searchOpen:false,searchClosing:false,searchReady:false,searchFocused:false,searchLoading:false,searchLoadingMore:false,highlight:0,closingReply:null,loadingAction:'',loadingOlder:false,stackFloor:0,stackScroll:''});
  },
  onResize(){
    if(this.data.settings) this.finishSettings(true);
    const patch=this.ensureMenuGeometry();
    if(Object.keys(patch).length) this.setData(patch);
  },
  onUnload(){this.unloaded=true;this.endObserver?.disconnect();this.onHide();},
  back(){wx.navigateBack();},
  call(action,params={}){
    if(this.owner!==chat.session()) return Promise.reject(new Error('登录状态已变更'));
    return chat.call(action,{accountId:this.id,...params});
  },
  deliveryState(){
    // Move the space immediately. Earlier acknowledgements cannot restore an old receipt.
    for(let i=this.pending.length-1;i>=0;i--){
      const row=this.pending[i];
      if(row.status!=='failed' && !row.accepted) return {deliveredKey:'',deliverySlot:messageKey(row)};
    }
    // Only server sequences count. Local IDs exist before the send is accepted.
    let latest;
    for(let i=this.messages.length-1;i>=0;i--){
      const row=this.messages[i];
      if(row.mine && !row.recalled && !this.removals?.has(row.seq)){
        latest=row;
        break;
      }
    }
    let seq=latest?.seq||0;
    for(const row of this.pending){
      if(row.status!=='failed' && row.accepted>seq){
        latest=row;
        seq=row.accepted;
      }
    }
    const deliveredKey=latest?messageKey(latest):'';
    return {deliveredKey,deliverySlot:deliveredKey};
  },
  paint(scroll,patch={},rendered){
    if(this.data.selected || this.measuringMenu){
      this.cancelMenu();
      patch.selected=null;
    }
    const visible=[];
    for(const row of [...this.messages,...this.pending]){
      const removal=this.removals?.get(row.seq);
      if(removal?.exited && removal.notice) visible.push(removal.notice);
      else if(!removal?.exited) visible.push(row);
    }
    const rows=grouped(visible,this.entering);
    if(this.removals?.size) for(const row of rows){
      const removal=this.removals.get(row.seq);
      if(!row.recalled && removal){
        row.removing=true;
        row.folding=!!removal.folding;
        row.recalling=!!removal.notice;
      }
      if(this.removals.has(row.quote?.seq)) row.quote=null;
    }
    if(rows.some(row=>row.folding)){
      // Recompute the next row's timestamp and spacing during the fold, not after it.
      const final=grouped(visible.flatMap(row=>{
        const removal=this.removals.get(row.seq);
        if(!removal?.folding || removal.exited) return [row];
        return removal.notice?[removal.notice]:[];
      }));
      const byKey=new Map(final.map(row=>[row.rowKey,row]));
      for(const row of rows){
        const next=byKey.get(row.rowKey);
        row.hideStamp=!!row.stamp && !next?.stamp;
        if(next?.stamp) row.stamp=next.stamp;
        if(next && !row.folding) row.close=next.close;
      }
    }
    if(!this.removals?.size && scroll==='bottom' && rows.length && this.data.rows.length===rows.length &&
      rows.every((row,i)=>row.rowKey===this.data.rows[i].rowKey)){
      // Reauthorizing images on re-entry must not replace the cached text rows or re-anchor.
      rows.forEach((row,i)=>{
        if(JSON.stringify(row)!==JSON.stringify(this.data.rows[i])) patch['rows['+i+']']=row;
      });
      scroll='';
    }else patch.rows=rows;
    const delivery=this.deliveryState();
    const deliveryChanged=delivery.deliveredKey!==this.data.deliveredKey || delivery.deliverySlot!==this.data.deliverySlot;
    if(!scroll && !rendered && !Object.keys(patch).length && !deliveryChanged) return;
    this.renderRows({...patch,...delivery},scroll,rendered);
  },
  scheduleAnchorRelease(){
    if(this.anchorTimer) clearTimeout(this.anchorTimer);
    if(!this.data.anchor || typeof setTimeout!=='function') return;
    this.anchorTimer=setTimeout(()=>{
      this.anchorTimer=null;
      if(this.current() && this.data.anchor) this.setData({anchor:''});
    },60);
  },
  renderRows(patch,scroll,rendered){
    if(this.anchorTimer){clearTimeout(this.anchorTimer);this.anchorTimer=null;}
    const ticket=this.scrollTicket={};
    const sendScroll=scroll==='send' || (scroll==='bottom' && this.data.keyboardOpen);
    if((sendScroll || scroll==='bottom') && (this.data.newBelow || this.data.newBelowCount)){
      patch.newBelow=false;
      patch.newBelowCount=0;
    }
    // Anchor prepended history or the first bottom position in the same commit to avoid a 1-frame top flash.
    const directAnchor=!sendScroll && scroll && (scroll==='bottom' || scroll.startsWith('m')) && this.data.anchor!==scroll;
    // Let the native scroll view use the rendered height, including replies and
    // multiline text. Only the latest append may move the viewport.
    this.setData({...patch,sendScroll,anchor:directAnchor?scroll:''},()=>{
      if(!this.current()) return;
      if(scroll && this.scrollTicket===ticket){
        if(directAnchor) this.scheduleAnchorRelease();
        else if(sendScroll) this.scrollToLatest(ticket);
        else{this.setData({anchor:scroll});this.scheduleAnchorRelease();}
      }
      rendered?.();
    });
  },
  scrollToLatest(ticket,duration=220){
    const fallback=()=>{
      if(!ticket.closing && !ticket.composerFit){
        this.setData({sendScroll:true,anchor:'bottom'});
        this.scheduleAnchorRelease();
      }
    };
    const query=this.createSelectorQuery?.();
    const stream=query?.select('.stream');
    if(!stream?.node) return fallback();
    stream.node();
    query.select('.stream').fields({rect:true,scrollOffset:true,size:true});
    query.select('#bottom').boundingClientRect();
    if(ticket.keyboard && !ticket.closing && !ticket.shrink) query.select('.keyboard-space').boundingClientRect();
    query.exec(([context,view,end,space])=>{
      if(!this.current() || this.scrollTicket!==ticket) return;
      if(!context?.node?.scrollTo || !view || !end) return fallback();
      // Never pass an out-of-bounds target before keyboard-space finishes expanding.
      if(ticket.keyboard && !ticket.closing && !ticket.shrink &&
        Number.isFinite(space?.height) && ticket.height>0 && space.height+1<ticket.height){
        if(!ticket.retried){
          ticket.retried=true;
          clearTimeout(this.keyboardRetryTimer);
          this.keyboardRetryTimer=setTimeout(()=>{
            if(this.current() && this.scrollTicket===ticket) this.scrollToLatest(ticket,Math.max(120,duration-24));
          },24);
        }
        return;
      }
      const rawBottom=view.scrollTop+end.bottom-view.bottom;
      if(!Number.isFinite(rawBottom)) return fallback();
      const maxTop=Number.isFinite(view.scrollHeight) && Number.isFinite(view.height)
        ? Math.max(0,view.scrollHeight-view.height)
        : Math.max(0,rawBottom);
      if(ticket.closing){
        const target=Math.max(0,maxTop-ticket.shrink);
        if(view.scrollTop>target+1) context.node.scrollTo({top:target,animated:true,duration});
        return;
      }
      const target=ticket.shrink
        ? Math.max(0,maxTop-ticket.shrink)
        : Math.min(rawBottom,maxTop);
      if((ticket.keyboard || ticket.composerFit) && !ticket.shrink && target<=view.scrollTop+1) return;
      if(ticket.shrink && Math.abs(target-view.scrollTop)<=1) return;
      if(target>0 || (ticket.shrink && view.scrollTop>0)){
        context.node.scrollTo({top:Math.max(0,target),animated:true,duration});
      }
    });
  },
  nudgeForComposer(duration=180){
    if(!this.current() || this.readingHistory || this.scrollTicket?.keyboard) return;
    const ticket=this.scrollTicket={composerFit:true};
    this.scrollToLatest(ticket,duration);
  },
  appendOutgoing(row){
    const rows=this.data.rows, index=rows.length;
    if(!index || this.data.selected || this.measuringMenu || this.removals?.size ||
      index!==this.messages.length+this.pending.length-1){
      return this.paint('send');
    }
    const next=grouped([rows[index-1],row],this.entering)[1];
    this.renderRows({['rows['+index+']']:next,...this.deliveryState()},'send');
  },
  async sync(history=false){
    if(!this.current()){
      if(this.visible){this.setData({rows:[],ready:false,meta:{},canSend:false,native:'',textSelection:null});this.back();}
      return;
    }
    if(history && this.request) await this.request.finished;
    if(!this.current() || this.changingConversation || this.removals?.size || (history && (!this.more || this.request))) return;
    clearTimeout(this.timer);
    const ticket=this.request={preserveFlags:{}};
    ticket.finished=new Promise(resolve=>{ticket.finish=resolve;});
    const now=Date.now();
    let delay=now<(this.activeUntil||0)?2500:now<(this.activeUntil||0)+60000?5000:8000;
    try {
      const paging=history ? {beforeSeq:this.before} : this.after===undefined ? {} : {afterSeq:this.after,version:this.version};
      const {items,reset,more,before,after,...meta}=await this.call('listChatMessages',paging);
      if(!this.current() || this.request!==ticket) return;
      const fetchedAt=Date.now();
      for(const m of items) if(m.type==='image' && m.url) (this.mediaAt ||= new Map()).set(m.seq,fetchedAt);
      if(history && this.version!==meta.version){delay=1;return;}
      for(const field of ['pinned','muted']){
        if(this.data.saving[field] || ticket.preserveFlags[field]) meta[field]=this.data.meta[field];
      }
      const patch={};
      const selection=this.data.textSelection;
      if(reset && selection && !items.some(m=>m.seq===selection.seq && !m.recalled && m.content===selection.content)){
        patch.textSelection=null;
      }
      // The first network read fades the history in rather than replacing the spinner in one frame.
      if(!this.data.ready) Object.assign(patch,this.restoreDraft(meta),{ready:true,reveal:true});
      if(reset && this.version!==meta.version){
        if(!items.some(row=>row.seq===this.data.reply?.seq && !row.recalled)) patch.reply=null;
        Object.assign(patch,{settings:false,settingsClosing:false,settingsInterrupted:false,...(this.menuGeometry?{settingsMotion:this.menuGeometry.idle}:{}),selected:null});
      }
      if(this.data.error || JSON.stringify(this.data.meta)!==JSON.stringify(meta)) Object.assign(patch,{meta,error:''});
      const anchor=this.messages[0]?.seq;
      if(history || reset){this.before=before;this.more=more;patch.hasOlder=more;}
      if(!history){this.after=after;this.version=meta.version;}
      if(reset || items.length || this.pending.some(p=>p.accepted && p.accepted<=after)){
        const incoming=mergePhotos(items,this.messages,this.pending);
        const start=this.messages.length;
        const appendOnly=!history && !reset && incoming.length>0 &&
          this.data.rows.length===start+this.pending.length &&
          incoming.every((m,i)=>m.seq>(i?incoming[i-1].seq:this.messages[start-1]?.seq||0));
        const ackOnly=appendOnly && incoming.every((m,i)=>m.mine && m.clientMsgId && !m.recalled &&
            m.clientMsgId===this.pending[i]?.clientMsgId && this.data.rows[start+i]?.rowKey===messageKey(m)) &&
          !this.pending.slice(incoming.length).some(p=>p.accepted && p.accepted<=after);
        for(const m of incoming){
          if(m.type==='image' && m.photoWidth && !m.recalled) chat.rememberPhotoSize?.(this.id,m.seq,m);
        }
        const keepPosition=reset && this.afterDelete;
        if(!history) this.afterDelete=false;
        if(appendOnly && !this.pending.length){
          if(this.current() && this.data.ready && incoming.length<=3){
            for(const m of incoming) if(!m.mine && !m.recalled) this.entering.add(messageKey(m));
          }
          const tail=grouped(start?[this.messages[start-1],...incoming]:incoming,this.entering);
          this.messages.push(...incoming);
          for(let i=0;i<incoming.length;i++) patch['rows['+(start+i)+']']=tail[i+(start?1:0)];
          if(incoming.some(m=>m.mine)) Object.assign(patch,this.deliveryState());
          if(this.readingHistory || this.data.selected || this.measuringMenu || this.data.textSelection || this.data.searchOpen){
            this.setData({...patch,newBelow:true,newBelowCount:(this.data.newBelowCount||0)+incoming.length});
          }else this.renderRows(patch,'send');
        }else if(ackOnly){
          // Acknowledging local rows must not restart the scroll or rebind older media.
          this.messages.push(...incoming);
          this.pending.splice(0,incoming.length);
          const from=Math.max(0,start-1);
          const tail=this.messages.slice(from);
          if(this.pending.length) tail.push(this.pending[0]);
          const rows=grouped(tail,this.entering);
          for(let i=start-from;i<rows.length;i++) patch['rows['+(from+i)+']']=rows[i];
          Object.assign(patch,this.deliveryState());
          this.setData(patch);
        }else{
          const all=reset?incoming:[...this.messages,...incoming];
          this.messages=[...new Map(all.map(m=>[m.seq,m])).values()].sort((a,b)=>a.seq-b.seq);
          this.pending=this.pending.filter(p=>!items.some(m=>m.mine && m.clientMsgId===p.clientMsgId) && !(p.accepted && p.accepted<=after));
          this.paint(keepPosition?'':history && anchor?'m'+anchor:'bottom',patch);
        }
        this.activeUntil=Date.now()+30000;
        delay=2500;
      }else if(Object.keys(patch).length) this.setData(patch);
      if(!history && !reset && more) delay=1;
      if(!history && meta.unreadCount && !(more && !reset)) this.markVisibleRead(after);
    } catch(e){
      if(this.visible && ticket===this.request && !this.current()){
        this.setData({rows:[],ready:false,meta:{},canSend:false,native:'',textSelection:null});
        this.back();
      }else if(this.current() && ticket===this.request){
        if(e.code==='DM_UNAVAILABLE'){
          this.messages=[];
          this.after=undefined;
          clearTimeout(this.searchDebounceTimer);
          clearTimeout(this.searchCloseTimer);
          this.searchTicket=null;
          this.setData({rows:[],ready:false,meta:{},native:'',canSend:false,reply:null,selected:null,textSelection:null,settings:false,settingsClosing:false,settingsInterrupted:false,...(this.menuGeometry?{settingsMotion:this.menuGeometry.idle}:{}),searchOpen:false,searchClosing:false,searchReady:false,searchFocused:false,searchLoading:false,searchLoadingMore:false});
        }
        const message=e.message||'连接失败，点击重试';
        this.setData({error:message,lastBanner:message});
      }
    } finally {
      ticket.finish();
      if(this.current() && ticket===this.request){
        this.request=null;
        this.timer=setTimeout(()=>this.sync(),delay);
      }
    }
  },
  refresh(){this.sync();},
  async older(){
    if(!this.more || this.loadingTicket || !this.current()) return;
    const ticket=this.loadingTicket={};
    this.setData({loadingAction:'正在加载更早的消息',lastBanner:'正在加载更早的消息',loadingOlder:true});
    try{await this.sync(true);}finally{this.finishLoading(ticket);}
  },
  finishLoading(ticket){
    if(this.loadingTicket!==ticket) return;
    this.loadingTicket=null;
    if(this.current()) this.setData({loadingAction:'',loadingOlder:false});
  },
  profile(){
    if(this.data.settings && this.data.settingsClosing) return;
    wx.navigateTo({url:'/pages/profile/index?accountId='+this.id});
  },
  ensureMenuGeometry(layoutData=this.data,info){
    if(typeof navMenu?.layout!=='function') return {};
    const win=info || wx.getWindowInfo();
    const key=[win.windowWidth,win.windowHeight,layoutData.navTop,layoutData.navButtonHeight].join('x');
    if(this.menuGeometry && this.menuLayoutKey===key) return {};
    const box=navMenu.layout(wx,layoutData,CHAT_MENU_HEIGHT,250);
    this.menuBox=box;
    this.menuGeometry=navMenu.build(box);
    this.menuLayoutKey=key;
    return {
      settingsBox:box,
      settingsPaint:navMenu.paint(wx,box),
      settingsMenuPaint:navMenu.menuPaint(wx,box),
      settingsMotion:this.menuGeometry.idle,
    };
  },
  settings(){
    if(!this.current() || !this.data.ready || this.data.settings || this.data.selected || this.changingConversation) return;
    clearTimeout(this.settingsTimer);
    const patch=this.ensureMenuGeometry();
    const layout=this.settingsLayout=this.menuBox;
    this.settingsStart=Date.now();
    this.setData({...patch,settings:true,settingsClosing:false,settingsInterrupted:false,focusRequested:false,
      settingsBox:layout,settingsMotion:this.menuGeometry.open});
    wx.hideKeyboard({fail:()=>{}});
  },
  settingsAnimation(event){
    if(event.target.id!=='chat-menu-motion') return;
    if(event.type==='animationstart'){
      if(event.detail.animationName==='ob-unfold' && !this.data.settingsClosing) this.settingsStart=Date.now();
      return;
    }
    if(event.detail.animationName==='ob-merge' && this.data.settingsClosing) return this.finishSettings();
    if(event.detail.animationName!=='ob-unfold') return;
    if(!this.data.settings || this.data.settingsClosing) return;
    for(const control of this.selectAllComponents('.chat-switch')) control.measure();
  },
  dismiss(){
    if(!this.data.settings || this.data.settingsClosing || !this.menuGeometry) return;
    const layout=this.settingsLayout;
    const elapsed=Date.now()-this.settingsStart;
    this.setData({settingsClosing:true,settingsInterrupted:elapsed<300,settingsMotion:this.menuGeometry.close(elapsed)});
    this.settingsTimer=setTimeout(()=>{
      if(this.settingsLayout===layout) this.finishSettings();
    },navMenu.DURATION+80);
  },
  finishSettings(force=false){
    if(!force && !this.data.settingsClosing) return;
    clearTimeout(this.settingsTimer);
    this.settingsLayout=null;
    this.setData({settings:false,settingsClosing:false,settingsInterrupted:false,
      settingsMotion:this.menuGeometry?this.menuGeometry.idle:''});
  },
  searchHistoryKey(){
    const cid=this.data.meta?.conversationId || this.id;
    return cid && typeof chat.draft==='function' ? chat.draft('search:'+cid) : '';
  },
  openSearch(){
    if(!this.current() || !this.data.ready || this.changingConversation || this.data.searchOpen) return;
    if(this.data.settings && !this.data.settingsClosing) this.dismiss();
    if(this.data.selected || this.measuringMenu) this.closeMenu();
    if(this.data.textSelection) this.closeTextSelection(true);
    clearTimeout(this.searchDebounceTimer);
    clearTimeout(this.searchCloseTimer);
    this.searchTicket=null;
    this.searchCursor=0;
    const history=chatSearch.readSearchHistory ? chatSearch.readSearchHistory(this.searchHistoryKey(),wx) : [];
    const sheetKey=String((this.searchSheetRev=(this.searchSheetRev||0)+1));
    wx.hideKeyboard?.({fail:()=>{}});
    this.setData({
      searchOpen:true,searchClosing:false,searchReady:false,searchFocused:false,focusRequested:false,
      searchQuery:'',searchQueryTrimmed:'',searchFilter:'all',searchTabIndex:0,searchSender:'all',
      searchResults:[],searchHistory:history,searchLoading:false,searchLoadingMore:false,
      searchHasMore:false,searchError:'',searchNotice:'',searchSummary:'',searchSheetKey:sheetKey,
    },()=>{
      if(this.current() && this.data.searchOpen) this.setData({searchReady:true,searchFocused:true});
    });
  },
  closeSearch(instant=false){
    clearTimeout(this.searchDebounceTimer);
    clearTimeout(this.searchCloseTimer);
    this.searchTicket=null;
    if(!this.data.searchOpen && !this.data.searchClosing) return;
    if(instant===true || !this.current()){
      this.setData({searchOpen:false,searchClosing:false,searchReady:false,searchFocused:false,searchLoading:false,searchLoadingMore:false});
      return;
    }
    wx.hideKeyboard?.({fail:()=>{}});
    this.setData({searchOpen:false,searchClosing:true,searchReady:false,searchFocused:false,searchLoading:false,searchLoadingMore:false});
    const timer=this.searchCloseTimer=setTimeout(()=>{
      if(this.searchCloseTimer===timer && this.data.searchClosing) this.setData({searchClosing:false});
    },230);
  },
  onSearchFocus(){
    if(this.data.searchOpen && !this.data.searchFocused) this.setData({searchFocused:true});
  },
  onSearchBlur(){
    if(this.data.searchFocused) this.setData({searchFocused:false});
  },
  onSearchInput(e){
    if(!this.data.searchOpen) return;
    const raw=typeof e?.detail?.value==='string'?e.detail.value:'';
    const limited=Array.from(raw).slice(0,chatSearch.MAX_QUERY_LENGTH||50).join('');
    const trimmed=chatSearch.trimQuery?chatSearch.trimQuery(limited):limited.trim();
    clearTimeout(this.searchDebounceTimer);
    const patch={searchQuery:limited,searchQueryTrimmed:trimmed,searchError:'',searchNotice:''};
    if(!trimmed && this.data.searchFilter!=='image'){
      this.searchTicket=null;
      this.searchCursor=0;
      Object.assign(patch,{searchResults:[],searchLoading:false,searchLoadingMore:false,searchHasMore:false,searchSummary:''});
      this.setData(patch);
      return limited;
    }
    this.setData(patch);
    this.searchDebounceTimer=setTimeout(()=>{
      if(this.current() && this.data.searchOpen) this.runChatSearch();
    },220);
    return limited;
  },
  onSearchConfirm(){
    if(!this.data.searchOpen) return;
    clearTimeout(this.searchDebounceTimer);
    const trimmed=this.data.searchQueryTrimmed;
    if(trimmed && chatSearch.saveSearchHistory){
      this.setData({searchHistory:chatSearch.saveSearchHistory(this.searchHistoryKey(),trimmed,wx)});
    }
    if(trimmed || this.data.searchFilter==='image') this.runChatSearch();
  },
  clearSearchInput(){
    if(!this.data.searchOpen) return;
    clearTimeout(this.searchDebounceTimer);
    if(this.data.searchFilter==='image'){
      this.setData({searchQuery:'',searchQueryTrimmed:''});
      return;
    }
    this.searchTicket=null;
    this.searchCursor=0;
    this.setData({
      searchQuery:'',searchQueryTrimmed:'',searchResults:[],searchLoading:false,searchLoadingMore:false,
      searchHasMore:false,searchError:'',searchNotice:'',searchSummary:'',searchFocused:true,
    });
  },
  setSearchFilter(e){
    const filter=e?.currentTarget?.dataset?.filter;
    const tabIndex=SEARCH_TABS.findIndex(item=>item.key===filter);
    if(tabIndex<0 || !this.data.searchOpen || filter===this.data.searchFilter) return;
    clearTimeout(this.searchDebounceTimer);
    this.searchTicket=null;
    this.searchCursor=0;
    const patch={
      searchFilter:filter,searchTabIndex:tabIndex,searchResults:[],searchHasMore:false,
      searchError:'',searchNotice:'',searchLoading:false,searchLoadingMore:false,searchSummary:'',
    };
    if(filter==='image'){
      patch.searchFocused=false;
      wx.hideKeyboard?.({fail:()=>{}});
    }
    this.setData(patch,()=>{
      if(!this.current() || !this.data.searchOpen) return;
      if(filter==='image' || this.data.searchQueryTrimmed) this.runChatSearch();
    });
  },
  setSearchSender(e){
    const sender=e?.currentTarget?.dataset?.sender;
    if(!['all','mine','peer'].includes(sender) || !this.data.searchOpen || sender===this.data.searchSender) return;
    clearTimeout(this.searchDebounceTimer);
    this.searchTicket=null;
    this.searchCursor=0;
    this.setData({searchSender:sender,searchResults:[],searchHasMore:false,searchError:'',searchNotice:'',searchSummary:''},()=>{
      if(!this.current() || !this.data.searchOpen) return;
      if(this.data.searchFilter==='image' || this.data.searchQueryTrimmed) this.runChatSearch();
    });
  },
  pickSearchHistory(e){
    const keyword=e?.currentTarget?.dataset?.keyword;
    const trimmed=chatSearch.trimQuery?chatSearch.trimQuery(keyword):String(keyword||'').trim();
    if(!trimmed || !this.data.searchOpen) return;
    clearTimeout(this.searchDebounceTimer);
    const history=chatSearch.saveSearchHistory?chatSearch.saveSearchHistory(this.searchHistoryKey(),trimmed,wx):this.data.searchHistory;
    const patch={searchQuery:trimmed,searchQueryTrimmed:trimmed,searchHistory:history,searchFocused:false};
    if(this.data.searchFilter==='image'){patch.searchFilter='all';patch.searchTabIndex=0;}
    wx.hideKeyboard?.({fail:()=>{}});
    this.setData(patch,()=>{if(this.current() && this.data.searchOpen) this.runChatSearch();});
  },
  clearSearchHistory(){
    if(!this.data.searchOpen) return;
    const history=chatSearch.clearSearchHistory?chatSearch.clearSearchHistory(this.searchHistoryKey(),wx):[];
    this.setData({searchHistory:history});
  },
  quickSearchAction(e){
    if(!this.data.searchOpen) return;
    const {filter,sender}=e?.currentTarget?.dataset || {};
    if(filter==='image'){
      this.setSearchFilter({currentTarget:{dataset:{filter:'image'}}});
      return;
    }
    if(['mine','peer'].includes(sender)){
      this.setData({searchSender:sender,searchFocused:true});
    }
  },
  retrySearch(){
    if(this.data.searchOpen) this.runChatSearch();
  },
  loadMoreSearch(){
    if(!this.data.searchOpen || !this.data.searchHasMore || this.data.searchLoading || this.data.searchLoadingMore || !this.searchCursor) return;
    this.runChatSearch({append:true});
  },
  formatSearchSummary(count,hasMore,filter){
    const unit=filter==='image'?'张图片':'条记录';
    if(!count) return filter==='image'?'暂无图片':'未找到匹配记录';
    return (hasMore?'已找到 ':'找到 ')+count+(hasMore?'+ ':' ')+unit;
  },
  async runChatSearch({append=false}={}){
    if(!this.current() || !this.data.searchOpen) return;
    const filter=this.data.searchFilter;
    const sender=this.data.searchSender;
    const query=this.data.searchQueryTrimmed;
    if(filter!=='image' && !query) return;
    const limit=filter==='image'?24:20;
    const beforeSeq=append?this.searchCursor:undefined;
    const owner=this.owner;
    const ticket=this.searchTicket={};
    const active=()=>this.current() && !this.unloaded && this.owner===owner && this.data.searchOpen && this.searchTicket===ticket;
    const myAvatar=users.getCachedUser?.()?.avatarFileID || '';
    const format=list=>list.map(item=>chatSearch.formatResultRow(item,{query,peer:this.data.meta.peer,myAvatar}));
    if(append){
      this.setData({searchLoadingMore:true,searchError:''});
    }else{
      this.searchCursor=0;
      const localPreview=filter!=='image' && chatSearch.searchLocalMessages
        ? chatSearch.searchLocalMessages(this.messages,{query,filter,sender,removals:this.removals}) : [];
      this.setData({
        searchLoading:true,searchLoadingMore:false,searchError:'',searchNotice:'',
        ...(localPreview.length?{searchResults:format(localPreview),searchSummary:'正在查找全部记录…'}:{searchResults:[],searchSummary:'正在查找…'}),
      });
    }
    try{
      const result=await this.call('searchChatMessages',{
        query:filter==='image'?'':query,filter,sender,limit,
        ...(beforeSeq!==undefined?{beforeSeq}:{}),
      });
      if(!active()) return;
      const incoming=format(Array.isArray(result?.items)?result.items:[]);
      const merged=append
        ? [...this.data.searchResults,...incoming.filter(row=>!this.data.searchResults.some(x=>x.seq===row.seq))]
        : incoming;
      const hasMore=!!result?.hasMore && Number.isSafeInteger(result?.nextBeforeSeq) && result.nextBeforeSeq>0;
      this.searchCursor=hasMore?result.nextBeforeSeq:0;
      const patch={
        searchResults:merged,searchHasMore:hasMore,searchLoading:false,searchLoadingMore:false,
        searchError:'',searchNotice:'',searchSummary:this.formatSearchSummary(merged.length,hasMore,filter),
      };
      if(!append && query && merged.length && chatSearch.saveSearchHistory){
        patch.searchHistory=chatSearch.saveSearchHistory(this.searchHistoryKey(),query,wx);
      }
      this.setData(patch);
    }catch(err){
      if(!active()) return;
      if(!append && err?.code==='INVALID_ACTION' && chatSearch.searchLocalMessages){
        const fallback=format(chatSearch.searchLocalMessages(this.messages,{query,filter,sender,removals:this.removals}));
        this.searchCursor=0;
        this.setData({
          searchResults:fallback,searchHasMore:false,searchLoading:false,searchLoadingMore:false,
          searchError:'',searchNotice:'云端搜索服务待更新，当前仅展示已加载记录',
          searchSummary:this.formatSearchSummary(fallback.length,false,filter),
        });
        return;
      }
      this.setData({
        searchLoading:false,searchLoadingMore:false,
        searchError:err?.message || '查找失败，请重试',
        ...(!append && !this.data.searchResults.length?{searchSummary:'查找失败'}:{}),
      });
    }
  },
  tapSearchResult(e){
    const seq=Number(e?.currentTarget?.dataset?.seq);
    if(!Number.isSafeInteger(seq) || seq<=0 || !this.current()) return;
    if(this.data.searchQueryTrimmed && chatSearch.saveSearchHistory){
      this.setData({searchHistory:chatSearch.saveSearchHistory(this.searchHistoryKey(),this.data.searchQueryTrimmed,wx)});
    }
    this.closeSearch();
    return this.locate({currentTarget:{dataset:{seq}}});
  },
  noop(){},
  async toggleOption(e){
    const field=e.currentTarget.dataset.field, value=e.detail.value;
    if(!this.current() || !this.data.ready || !this.data.settings || this.data.settingsClosing ||
      !['pinned','muted'].includes(field) || typeof value!=='boolean' || this.data.saving[field]) return;
    const previous=!!this.data.meta[field];
    if(value===previous) return;
    this.setData({meta:{...this.data.meta,[field]:value},saving:{...this.data.saving,[field]:true}});
    let confirmed=previous;
    try{
      const result=await this.call('updateChatConversationState',{[field]:value});
      if(typeof result[field]!=='boolean') throw new Error('会话设置未确认，请重试');
      confirmed=result[field];
    }catch(err){
      if(this.current()) toast(err.message||'保存失败，请重试');
    }finally{
      if(this.owner===chat.session() && !this.unloaded){
        if(this.request) this.request.preserveFlags[field]=true;
        this.setData({saving:{...this.data.saving,[field]:false},
          ...(this.data.ready?{meta:{...this.data.meta,[field]:confirmed}}:{})});
      }
    }
  },
  async option(e){
    const field=e.currentTarget.dataset.field, meta=this.data.meta;
    if(!this.current() || !this.data.settings || this.data.settingsClosing ||
      !['clear','block'].includes(field)) return;
    this.dismiss();
    const prompt=this.confirmingOption={};
    const block=meta.blocked!=='DM_BLOCKED_BY_SELF';
    const {confirm}=await showGlassModal(this,{title:field==='clear'?'清空我的聊天记录？':block?'拉黑对方？':'解除拉黑？',confirmText:'确定'});
    if(!confirm || prompt!==this.confirmingOption || !this.current() || !this.data.ready || this.changingConversation) return;
    this.changingConversation=true;
    clearTimeout(this.timer);
    this.request=null;
    try {
      if(field==='clear') await this.clearHistory();
      else {
        this.setData({meta:{...this.data.meta,blocked:block?'DM_BLOCKED_BY_SELF':''}});
        await chat.setBlock(this.id,block);
      }
    } catch(err){
      if(field==='block' && !this.unloaded && this.owner===chat.session()){
        this.setData({meta:{...this.data.meta,blocked:meta.blocked}});
      }
      if(this.current()) toast(err.message);
    } finally{
      this.changingConversation=false;
      if(this.current()) this.sync();
    }
  },
  async clearHistory(){
    this.flushDraft();
    this.deferredRead=0;
    this.readingHistory=false;
    const old={messages:this.messages,pending:this.pending,more:this.more,value:this.value,
      reply:this.data.reply,inputLines:this.data.inputLines};
    this.messages=[];
    this.pending=[];
    this.value='';
    this.more=false;
    this.editedAfterClear=false;
    this.stackTicket=null;
    this.paint('',{native:'',canSend:false,inputLines:1,reply:null,closingReply:null,hasOlder:false,stackFloor:0,newBelow:false,newBelowCount:0});
    try{
      const task=chat.clearConversation(this.id,this.data.meta.conversationId,this.queue);
      // Newly composed messages may appear immediately but must be written after the clear.
      this.queue=task.catch(()=>{});
      const result=await task;
      if(!this.editedAfterClear && !result.draftError) this.savedDraft='';
      this.after=undefined;
      this.before=undefined;
      if(result.draftError && this.current()) toast('本地草稿清除失败');
    }catch(err){
      if(this.unloaded || this.owner!==chat.session()) return;
      this.messages=old.messages;
      this.pending=[...old.pending,...this.pending];
      this.more=old.more;
      const patch={hasOlder:!!old.more};
      if(!this.editedAfterClear){
        this.value=old.value;
        Object.assign(patch,{native:old.value,canSend:!!old.value?.trim(),reply:old.reply,inputLines:old.inputLines});
      }
      this.paint('',patch);
      throw err;
    }finally{this.editedAfterClear=undefined;}
  },
  flushDraft(){
    clearTimeout(this.draftTimer);
    this.draftTimer=null;
    const draft=this.dirtyDraft;
    this.dirtyDraft=null;
    if(!draft || this.owner!==chat.session() || draft.key!==this.key || draft.value===this.savedDraft) return;
    try{
      if(draft.value) wx.setStorageSync(draft.key,draft.value);
      else wx.removeStorageSync(draft.key);
      if(!!this.savedDraft!==!!draft.value) chat.trackDraft(draft.meta,!!draft.value);
      this.savedDraft=draft.value;
    }catch{
      this.savedDraft=undefined;
      this.dirtyDraft=draft;
      if(this.visible && !this.unloaded) toast('草稿保存失败');
    }
  },
  change(value,write=true){
    if(!this.visible || !this.key) return;
    // Keystrokes only update the local editor. Persisting or sending still checks the full session.
    if(!write && chat.editVersion){
      if(this.editVersion!==chat.editVersion()) return;
    }else if(!this.current()) return;
    if(this.editedAfterClear!==undefined) this.editedAfterClear=true;
    this.value=value;
    const canSend=!!value.trim();
    if(write) this.setData({native:value,canSend,...(!value?{inputLines:1}:{})});
    else if(canSend!==this.data.canSend) this.setData({canSend});
    clearTimeout(this.draftTimer);
    const draft=this.dirtyDraft={key:this.key,value,meta:this.data.meta};
    if(write || !value || this.editedAfterClear!==undefined) this.flushDraft();
    else this.draftTimer=setTimeout(()=>{if(this.dirtyDraft===draft) this.flushDraft();},200);
  },
  input(e){
    const value=Array.from(e.detail.value).slice(0,500).join('');
    this.change(value,false);
    if(value!==e.detail.value) return value;
  },
  lineChange(e){
    const prev=this.data.inputLines;
    const inputLines=this.value?Math.max(1,Math.min(5,e.detail.lineCount||1)):1;
    if(inputLines!==prev){
      this.setData({inputLines},()=>{
        if(inputLines>prev) this.nudgeForComposer(160);
      });
    }
  },
  prepareComposer(){
    // Release the previous scroll target before the keyboard spacer changes size.
    // Focus can report a predicted height before the keyboard actually starts moving.
    this.touchedTextareaAt=Date.now();
    if(!this.visible || this.data.keyboardOpen) return;
    this.scrollTicket=null;
    clearTimeout(this.anchorTimer);
    if(this.data.anchor) this.setData({anchor:''});
  },
  focusComposer(e){
    if(e?.target?.id==='chat-input') return;
    if(!this.current() || !this.data.ready || this.data.meta.blocked || this.data.settings || this.data.textSelection || this.data.searchOpen || this.data.searchClosing) return;
    if(Date.now()-(this.touchedTextareaAt||0)<400 || this.inputFocused || this.data.keyboardOpen || this.data.focusRequested) return;
    this.scrollTicket=null;
    clearTimeout(this.anchorTimer);
    this.setData({focusRequested:true,...(this.data.anchor?{anchor:''}:{})});
  },
  onInputFocus(){
    this.bubbleTouchUntil=0;
    this.inputFocused=true;
    this.dismissingKeyboard=false;
    clearTimeout(this.blurResetTimer);
  },
  onInputBlur(){
    this.inputFocused=false;
    clearTimeout(this.blurResetTimer);
    if(!this.data.keyboardOpen && !this.data.keyboardSpace){
      if(this.data.focusRequested) this.setData({focusRequested:false});
      return;
    }
    // A bubble can temporarily blur the native textarea while the keyboard stays up.
    if(this.keepBubbleKeyboard()) return;
    this.scheduleBlurReset();
  },
  scheduleBlurReset(){
    clearTimeout(this.blurResetTimer);
    this.blurResetTimer=setTimeout(()=>{
      this.blurResetTimer=null;
      if(this.current() && !this.inputFocused && !this.keepBubbleKeyboard() && (this.data.keyboardOpen || this.data.keyboardSpace)){
        this.applyKeyboard(0,220,true);
      }
    },320);
  },
  dismissKeyboard(){
    if(!this.current() || (!this.data.keyboardOpen && !this.data.keyboardSpace && !this.inputFocused && !this.data.focusRequested)) return;
    this.dismissingKeyboard=true;
    this.bubbleTouchUntil=0;
    if(!this.inputFocused && this.data.keyboardOpen) this.scheduleBlurReset();
    clearTimeout(this.keyboardJitterTimer);
    this.keyboardJitterTimer=null;
    if(this.data.focusRequested) this.setData({focusRequested:false});
    wx.hideKeyboard?.({fail:()=>{}});
  },
  keepBubbleKeyboard(){
    return !this.dismissingKeyboard && (Date.now()<this.bubbleTouchUntil || !!this.data.selected || !!this.measuringMenu);
  },
  onBubbleTouch(){
    if(!this.data.keyboardOpen || this.dismissingKeyboard) return;
    this.bubbleTouchUntil=Date.now()+700;
    clearTimeout(this.blurResetTimer);
  },
  onStreamTap(e){
    if(e?.mark?.bubble || this.data.selected || this.measuringMenu) return;
    this.dismissKeyboard();
  },
  onStreamDrag(){
    if(this.data.keyboardOpen && !this.data.selected && !this.measuringMenu) this.dismissKeyboard();
  },
  scheduleKeyboardSpaceCommit(targetSpace,duration){
    clearTimeout(this.keyboardSpaceTimer);
    this.pendingKeyboardSpace=targetSpace;
    this.keyboardSpaceTimer=setTimeout(()=>this.commitKeyboardSpace(),duration+40);
  },
  settleStreamBounds(){
    const query=this.createSelectorQuery?.();
    const stream=query?.select('.stream');
    if(!stream?.node) return;
    stream.node();
    query.select('.stream').fields({rect:true,scrollOffset:true,size:true});
    query.exec(([context,view])=>{
      if(!this.current()) return;
      if(context?.node?.scrollTo && view && Number.isFinite(view.scrollTop) &&
        Number.isFinite(view.scrollHeight) && Number.isFinite(view.height)){
        const maxTop=Math.max(0,view.scrollHeight-view.height);
        if(view.scrollTop>maxTop+1){
          context.node.scrollTo({top:maxTop,animated:true,duration:160});
        }
      }
    });
  },
  commitKeyboardSpace(){
    clearTimeout(this.keyboardSpaceTimer);
    this.keyboardSpaceTimer=null;
    const target=this.pendingKeyboardSpace;
    if(target==null) return;
    this.pendingKeyboardSpace=null;
    if(!this.current()) return;
    const after=()=>{if(target===0 && this.current()) this.settleStreamBounds();};
    if(this.data.keyboardSpace!==target) this.setData({keyboardSpace:target},after);
    else after();
  },
  keyboard(e){
    if(!this.current()) return;
    const h=Number(e.detail.height);
    if(!Number.isFinite(h) || h<0 || (!h && !this.data.keyboardOpen && !this.data.keyboardSpace)) return;
    const keyboard=Math.max(0,h-Math.max(0,this.height-wx.getWindowInfo().windowHeight));
    // Guard against iOS cold first-focus transient height dips (e.g. 336 -> 0/44 -> 336).
    const isTransientDip=this.data.keyboardOpen && this.inputFocused && !this.dismissingKeyboard &&
      Date.now()-(this.keyboardOpenedAt||0)<240 &&
      (h===0 || (this.data.keyboard>=180 && keyboard<120));
    if(isTransientDip){
      clearTimeout(this.keyboardJitterTimer);
      this.keyboardJitterTimer=setTimeout(()=>{
        this.keyboardJitterTimer=null;
        if(this.current()) this.applyKeyboard(h,e.detail.duration,true);
      },120);
      return;
    }
    clearTimeout(this.keyboardJitterTimer);
    this.keyboardJitterTimer=null;
    this.applyKeyboard(h,e.detail.duration,false);
  },
  applyKeyboard(h,rawDuration,forced){
    if(!this.current()) return;
    const keyboard=Math.max(0,h-Math.max(0,this.height-wx.getWindowInfo().windowHeight));
    if(!forced && keyboard===this.data.keyboard && this.lastKeyboardHeight===h && !!h===this.data.keyboardOpen) return;
    if(this.data.selected || this.measuringMenu) this.closeMenu();
    this.lastKeyboardHeight=h;
    if(!h) this.bubbleTouchUntil=0;
    clearTimeout(this.keyboardSpaceTimer);
    clearTimeout(this.keyboardRetryTimer);
    clearTimeout(this.blurResetTimer);
    clearTimeout(this.anchorTimer);
    this.keyboardSpaceTimer=null;
    this.pendingKeyboardSpace=null;
    const duration=keyboardDurationMs(rawDuration,!!h);
    const prevSpace=this.data.keyboardSpace || 0;
    const targetSpace=h?keyboard:0;
    const safe=this.safeBottom || 0;
    const prevEffective=prevSpace>0?prevSpace:safe;
    const nextEffective=targetSpace>0?targetSpace:safe;
    if(h){
      if(!this.data.keyboardOpen) this.keyboardOpenedAt=Date.now();
      this.dismissingKeyboard=false;
      const shrinking=prevEffective>nextEffective;
      const ticket=this.scrollTicket={keyboard:true,height:keyboard,shrink:shrinking?prevEffective-nextEffective:0};
      const patch={keyboard,keyboardOpen:true,keyboardDuration:duration,newBelow:false,newBelowCount:0,
        ...(this.data.anchor?{anchor:''}:{})};
      if(!shrinking) patch.keyboardSpace=targetSpace;
      this.setData(patch,()=>{
        if(!this.current() || this.scrollTicket!==ticket) return;
        const run=()=>{
          if(this.current() && this.scrollTicket===ticket) this.scrollToLatest(ticket,duration);
        };
        if(!shrinking && targetSpace>prevSpace && wx.nextTick) wx.nextTick(run);
        else run();
      });
      if(shrinking) this.scheduleKeyboardSpaceCommit(targetSpace,duration);
      return;
    }
    this.dismissingKeyboard=false;
    const shrink=Math.max(0,prevEffective-nextEffective);
    const ticket=shrink>0?(this.scrollTicket={keyboard:true,closing:true,shrink}):null;
    if(!ticket && this.scrollTicket?.keyboard) this.scrollTicket=null;
    const patch={keyboard:0,keyboardOpen:false,keyboardDuration:duration,
      ...(this.data.focusRequested?{focusRequested:false}:{})};
    if(!shrink) patch.keyboardSpace=0;
    this.setData(patch,()=>{
      if(ticket && this.current() && this.scrollTicket===ticket) this.scrollToLatest(ticket,duration);
    });
    if(shrink){
      this.scheduleKeyboardSpaceCommit(0,duration);
    }
  },
  keyboardSettled(e){
    if(e?.target && e?.currentTarget && e.target.id!==e.currentTarget.id) return;
    this.commitKeyboardSpace();
  },
  cancelKeyboardScroll(){
    if(this.scrollTicket?.keyboard) this.scrollTicket=null;
  },
  cancelReply(){
    const reply=this.data.reply;
    if(!reply) return;
    clearTimeout(this.replyTimer);
    // Stop quoting immediately, retaining only the visible excerpt for the exit transition.
    this.setData({reply:null,closingReply:reply});
    const timer=this.replyTimer=setTimeout(()=>{
      if(this.replyTimer===timer && this.data.closingReply) this.setData({closingReply:null});
    },260);
  },
  send(){
    if(!this.data.ready || this.data.meta.blocked || !this.value?.trim() || !this.current()) return;
    if(this.data.meta.remaining===0) return toast('请等待对方回复');
    const text=this.value;
    this.change('');
    this.enqueue('text',text);
  },
  choose(){
    if(!this.data.ready || this.data.meta.blocked || !this.current()) return;
    if(this.data.meta.remaining!==null) return toast('对方回复前仅可发送文字');
    wx.chooseMedia({count:4,mediaType:['image'],sourceType:['album','camera'],sizeType:['compressed'],
      success:r=>{if(!this.unloaded && this.owner===chat.session()) for(const f of r.tempFiles) this.enqueue('image','',f.tempFilePath,f);}});
  },
  enqueue(type,content,url='',file){
    const clientMsgId=Date.now()+'_'+Math.random().toString(36).slice(2);
    const quote=this.data.reply;
    const row={clientMsgId,type,content,url,createdAt:Date.now(),mine:true,quote,seq:clientMsgId,status:'sending'};
    if(file?.width && file.height) Object.assign(row,photoBounds(file));
    this.pending.push(row);
    if(this.current()) this.entering.add(clientMsgId);
    this.cancelReply();
    this.submit(row,true);
  },
  finishEntry(e){
    const {clientId,entryKey}=e.currentTarget.dataset;
    if(clientId) this.entering.delete(clientId);
    if(entryKey) this.entering.delete(entryKey);
  },
  retry(e){
    const row=this.pending.find(m=>m.seq===e.currentTarget.dataset.seq);
    if(row?.status==='failed') this.submit(row);
  },
  submit(row,append=false){
    this.activeUntil=Date.now()+30000;
    row.status='sending';
    if(row.type==='image') row.progress=0;
    if(append) this.appendOutgoing(row);
    else this.paint();
    const finish=chat.trackOutgoing?.(this.id,row,this.data.meta);
    this.queue=(this.queue||Promise.resolve()).then(async()=>{
      if(this.owner!==chat.session()) return;
      try {
        const {type,clientMsgId,content,quote}=row;
        const send=image=>this.call('sendChatMessage',{type,clientMsgId,content,replyTo:quote?.seq||0,...(image?{image}:{})});
        const progress=(value,info)=>{
          if(this.unloaded || this.owner!==chat.session() || value<=row.progress) return;
          const patch={progress:value};
          if(info && !row.photoWidth) Object.assign(patch,photoBounds(info));
          if(value===100) patch.status='accepted';
          this.updatePhoto(row,patch);
        };
        const result=type==='image'?await require('./image-send')(row,send,progress):await send();
        row.accepted=result.seq;
        if(type==='text') row.status='accepted';
        if(!this.unloaded && this.owner===chat.session() && this.pending.includes(row)){
          const patch=this.deliveryState();
          if(type==='text'){
            const i=this.data.rows.findIndex(x=>x.rowKey===messageKey(row));
            if(i>=0 && this.data.rows[i].status!=='accepted') patch['rows['+i+'].status']='accepted';
          }
          if(this.current()) this.setData(patch);
          else this.repaintOnShow=true;
        }
      } catch(e){
        row.status='failed';
        if(this.current()){toast(e.message);this.paint();}
      }finally{finish?.(row.accepted);}
      if(this.current()) this.sync();
    });
  },
  menu(e){
    if(this.data.selected || this.measuringMenu) return this.closeMenu();
    const seq=e.currentTarget.dataset.seq;
    const m=this.messages.find(x=>x.seq===seq);
    if(!this.current() || !m || m.recalled || this.removals?.has(seq) || this.data.settings || this.data.textSelection || this.data.searchOpen || this.data.searchClosing) return;
    const ticket=this.measuringMenu={};
    const query=this.createSelectorQuery();
    query.select('#bubble'+seq).boundingClientRect();
    query.select('.foot').boundingClientRect();
    query.exec(([rect,foot])=>{
      if(this.measuringMenu!==ticket) return;
      this.measuringMenu=null;
      if(!this.current() || !rect || !foot || this.data.settings || this.data.textSelection || !this.messages.includes(m)) return;
      const layout=recallable=>messageMenu(rect,foot,this.data.navHeight,m.mine,recallable,m.type);
      const recallable=canRecall(m);
      const selection={seq,index:this.data.rows.findIndex(row=>row.seq===seq),type:m.type};
      wx.vibrateShort({type:'light'});
      this.setData({selected:{...selection,...layout(recallable)},canRecall:recallable});
      this.menuStartedAt=Date.now();
      if(recallable) this.recallTimer=setTimeout(()=>{
        if(this.current() && this.data.selected?.seq===seq && !this.data.selected.closing){
          this.setData({selected:{...selection,...layout(false)},canRecall:false});
        }
      },Math.max(0,m.createdAt+120001-Date.now()));
    });
  },
  cancelMenu(){
    this.measuringMenu=null;
    clearTimeout(this.recallTimer);
    clearTimeout(this.closeTimer);
  },
  closeMenu(){
    if(this.data.selected?.closing) return;
    this.cancelMenu();
    if(!this.data.selected) return;
    this.setData({'selected.closing':true,'selected.interrupted':Date.now()-this.menuStartedAt<240});
    this.closeTimer=setTimeout(()=>this.setData({selected:null}),CLOSE_DURATION);
  },
  closeTextSelection(instant=false){
    const selection=this.data.textSelection;
    if(!selection) return;
    clearTimeout(this.textSelectionTimer);
    if(instant===true || !this.current()){
      this.setData({textSelection:null,closingTextSelection:null});
      return;
    }
    this.setData({textSelection:null,closingTextSelection:selection});
    const timer=this.textSelectionTimer=setTimeout(()=>{
      if(this.textSelectionTimer===timer && this.data.closingTextSelection) this.setData({closingTextSelection:null});
    },220);
  },
  copySelectionAll(){
    const selection=this.data.textSelection;
    if(!selection) return;
    const m=this.messages.find(row=>row.seq===selection.seq);
    if(!this.current() || !m || m.recalled || this.removals?.has(m.seq) || m.content!==selection.content){
      return this.closeTextSelection(true);
    }
    wx.setClipboardData({data:m.content,
      success:()=>{if(this.current() && this.data.textSelection===selection) this.closeTextSelection();},
      fail:()=>{if(this.current() && this.data.textSelection===selection) toast('复制失败');}
    });
  },
  async act(e){
    const selected=this.data.selected, action=e.currentTarget.dataset.action;
    if(!selected || selected.closing) return;
    const m=this.messages.find(x=>x.seq===selected.seq && !x.recalled);
    this.closeMenu();
    if(!m || !this.current() || !selected.actions.some(item=>item.key===action)) return;
    if(action==='selectText'){
      if(m.type!=='text' || !m.content || this.removals?.has(m.seq)) return;
      clearTimeout(this.textSelectionTimer);
      wx.hideKeyboard({fail:()=>{}});
      return this.setData({textSelection:{seq:m.seq,content:m.content},closingTextSelection:null,focusRequested:false,selectionReady:false},()=>{
        if(this.data.textSelection) this.setData({selectionReady:true});
      });
    }
    if(action==='copy'){
      if(m.type==='text' && m.content) wx.setClipboardData({data:m.content,fail:()=>{if(this.current()) toast('复制失败');}});
      return;
    }
    if(action==='reply'){
      clearTimeout(this.replyTimer);
      const shouldFocus=!this.inputFocused && !this.data.keyboardOpen && !this.data.focusRequested;
      const wasOpen=this.data.keyboardOpen;
      return this.setData({
        closingReply:null,
        reply:{seq:m.seq,mine:m.mine,preview:(m.content||'[图片]').replace(/[\r\n]+/g,' ')},
        ...(shouldFocus?{focusRequested:true}:{})
      },()=>{
        if(wasOpen) this.nudgeForComposer(220);
      });
    }
    if(action==='recallChatMessage' && !canRecall(m)) return;
    try{
      if(action==='deleteChatMessage'){
        if(this.deletePrompt) return;
        const ticket=this.deletePrompt={};
        try{
          const {confirm}=await showGlassModal(this,{
            title:'删除这条消息？',content:'仅从你的聊天记录中删除，对方仍可看到这条消息。',
            confirmText:'删除',confirmTone:'danger'
          });
          if(!confirm || this.deletePrompt!==ticket || !this.current() ||
            !this.messages.some(row=>row.seq===m.seq && !row.recalled)) return;
        }finally{
          if(this.deletePrompt===ticket) this.deletePrompt=null;
        }
      }
      return this.removeMessage(m,action);
    }
    catch(err){if(this.current()) toast(err.message);}
  },
  async removeMessage(m,action){
    if(!this.removals) this.removals=new Map();
    if(this.removals.has(m.seq)) return;
    // Both operations slide out first, regardless of how fast the write resolves.
    const recall=action==='recallChatMessage';
    const notice=recall?{seq:m.seq,clientMsgId:m.clientMsgId,mine:true,createdAt:m.createdAt,recalled:true}:null;
    const removal={seq:m.seq,notice,exited:false};
    this.removals.set(m.seq,removal);
    this.request=null;
    clearTimeout(this.timer);
    this.paint('',this.data.reply?.seq===m.seq?{reply:null}:{});
    // The native animation end event normally removes the row, including reduced-motion mode.
    removal.timer=setTimeout(()=>this.foldExit(removal),380);
    this.pinStack(removal);
    try{
      await this.call(action,{seq:m.seq});
      removal.confirmed=true;
      if(removal.exited) this.commitRemoval(removal);
    }catch(err){
      clearTimeout(removal.timer);
      this.removals.delete(m.seq);
      if(!this.current()){this.repaintOnShow=true;return;}
      this.paint('',{},()=>this.releaseStack());
      toast(err.message||(recall?'撤回失败，请重试':'删除失败，请重试'));
      this.sync();
    }
  },
  exitEnded(e){
    const removal=this.removals?.get(e.currentTarget.dataset.seq);
    if(!removal) return;
    if(e.detail.animationName==='message-exit') this.foldExit(removal);
    if(e.detail.animationName==='message-fold' && removal.folding) this.finishExit(removal);
  },
  pinStack(removal){
    // Anchor the lower messages while the gap closes, even mid-history.
    this.stackTicket=null;
    if(this.data.rows[0]?.seq===removal.seq) return;
    const query=this.createSelectorQuery();
    query.select('.message-stack').boundingClientRect();
    query.exec(([stack])=>{
      if(!stack || !this.current() || this.removals.get(removal.seq)!==removal || removal.folding || removal.exited) return;
      this.setData({stackFloor:stack.height});
    });
  },
  releaseStack(){
    if(!this.current() || !this.data.stackFloor || [...this.removals.values()].some(r=>!r.exited)) return;
    if(!this.data.rows.length){
      this.stackTicket=null;
      this.setData({stackFloor:0,stackScroll:''});
      return;
    }
    const ticket=this.stackTicket={};
    const query=this.createSelectorQuery();
    query.select('.message-flow').boundingClientRect();
    query.select('.stream').scrollOffset();
    query.exec(([flow,scroll])=>{
      if(!this.current() || this.stackTicket!==ticket || !flow || !scroll) return;
      // Convert the temporary space into scroll offset without moving visible rows.
      const gap=Math.max(0,this.data.stackFloor-flow.height);
      const top=Math.max(0,scroll.scrollTop);
      this.setData({stackFloor:gap>top?flow.height+gap-top:0,stackScroll:Math.max(0,top-gap)});
    });
  },
  foldExit(removal){
    if(removal.exited || removal.folding || this.removals.get(removal.seq)!==removal) return;
    clearTimeout(removal.timer);
    removal.folding=true;
    if(!this.current()) return this.finishExit(removal);
    this.paint();
    removal.timer=setTimeout(()=>this.finishExit(removal),340);
  },
  finishExit(removal){
    clearTimeout(removal.timer);
    if(removal.exited || this.removals.get(removal.seq)!==removal) return;
    removal.exited=true;
    if(this.current()) this.paint('',{},()=>this.releaseStack());
    else this.repaintOnShow=true;
    if(removal.confirmed) this.commitRemoval(removal);
  },
  commitRemoval({seq,notice}){
    this.removals.delete(seq);
    this.messages=notice?this.messages.map(m=>m.seq===seq?notice:m):this.messages.filter(m=>m.seq!==seq);
    for(const row of this.messages) if(row.quote?.seq===seq) row.quote=null;
    this.afterDelete=true;
    if(this.current() && !this.removals.size) this.sync();
  },
  async locate(e){
    const seq=Number(e.currentTarget.dataset.seq);
    if(!this.current() || this.loadingTicket) return;
    if(this.more && this.before>seq){
      const ticket=this.loadingTicket={};
      this.setData({loadingAction:'正在定位原消息',lastBanner:'正在定位原消息'});
      try{
        while(this.current() && this.loadingTicket===ticket && this.more && this.before>seq){
          const before=this.before;
          await this.sync(true);
          if(this.before===before) break;
        }
        if(this.loadingTicket!==ticket) return;
      }finally{this.finishLoading(ticket);}
    }
    if(!this.current()) return;
    if(!this.messages.some(m=>m.seq===seq)) return toast('原消息暂不可用');
    clearTimeout(this.flash);
    const flashVersion=(this.data.flashVersion||0)+1;
    const query=this.createSelectorQuery?.();
    const stream=query?.select('.stream');
    if(stream?.node){
      const ticket=this.scrollTicket={locate:true};
      stream.node();
      query.select('.stream').fields({rect:true,scrollOffset:true,size:true});
      query.select('#m'+seq).boundingClientRect();
      query.exec(([context,view,target])=>{
        if(!this.current() || this.scrollTicket!==ticket) return;
        if(context?.node?.scrollTo && view && target && Number.isFinite(view.scrollTop) && Number.isFinite(target.top)){
          const maxTop=Number.isFinite(view.scrollHeight) && Number.isFinite(view.height)
            ? Math.max(0,view.scrollHeight-view.height) : Infinity;
          const top=Math.max(0,Math.min(maxTop,view.scrollTop+target.top-view.top));
          context.node.scrollTo({top,animated:true,duration:280});
          this.setData({highlight:seq,flashVersion});
          return;
        }
        this.setData({anchor:'',sendScroll:true,highlight:seq,flashVersion},()=>{
          if(this.current() && this.scrollTicket===ticket) this.setData({anchor:'m'+seq});
        });
      });
    }else{
      this.scrollTicket=null;
      this.setData({anchor:'',sendScroll:true,highlight:seq,flashVersion},()=>{
        if(this.current()) this.setData({anchor:'m'+seq});
      });
    }
    this.flash=setTimeout(()=>{if(this.current()) this.setData({highlight:0});},1200);
  },
  updatePhoto(row,patch){
    Object.assign(row,patch);
    if(!this.current()){this.repaintOnShow=true;return;}
    const i=this.data.rows.findIndex(x=>x.rowKey===messageKey(row) && !x.recalled);
    if(i<0 || (!this.messages.includes(row) && !this.pending.includes(row))) return;
    const changes={};
    for(const field of Object.keys(patch)){
      if(this.data.rows[i][field]!==patch[field]) changes['rows['+i+'].'+field]=patch[field];
    }
    if(Object.keys(changes).length) this.setData(changes);
  },
  photoTarget(e){
    if(this.unloaded || this.owner!==chat.session()) return;
    const {key,source}=e.currentTarget.dataset;
    return [...this.messages,...this.pending].find(m=>m.type==='image' && !m.recalled &&
      messageKey(m)===key && (m.displayUrl||m.url)===source);
  },
  size(e){
    const row=this.photoTarget(e);
    if(!row || !e.detail.width || !e.detail.height) return;
    const bounds=photoBounds(e.detail);
    this.updatePhoto(row,{...bounds,loaded:true,photoError:false});
    if(!row.status) chat.rememberPhotoSize?.(this.id,row.seq,bounds);
  },
  photoError(e){
    const row=this.photoTarget(e);
    if(!row) return;
    if(row.displayUrl && row.displayUrl!==row.url) this.updatePhoto(row,{displayUrl:'',loaded:false});
    else this.updatePhoto(row,{loaded:false,photoError:true});
  },
  async preview(e){
    const seq=e.currentTarget.dataset.seq;
    if(!this.current() || this.loadingTicket) return;
    const local=this.pending.find(row=>row.seq===seq && row.url);
    if(local) return wx.previewImage({urls:[local.url],current:local.url});
    const visible=this.messages.filter(x=>x.type==='image' && !x.recalled && !this.removals?.has(x.seq));
    const target=visible.find(x=>x.seq===seq);
    const freshSince=Date.now()-60000;
    if(target?.url && visible.every(x=>x.url && (this.mediaAt?.get(x.seq)||0)>freshSince)){
      return wx.previewImage({urls:visible.map(x=>x.url),current:target.url});
    }
    const ticket=this.loadingTicket={};
    this.setData({loadingAction:'正在加载图片',lastBanner:'正在加载图片'});
    try {
      const pictures=this.messages.filter(x=>x.type==='image' && !x.recalled && !this.removals?.has(x.seq));
      const urls=[];
      let current;
      for(let i=0;i<pictures.length;i+=30){
        const group=pictures.slice(i,i+30);
        const r=await this.call('listChatMessages',{mediaSeq:group.map(x=>x.seq)});
        if(!this.current() || ticket!==this.loadingTicket) return;
        for(const item of r.items) if(item.url){urls.push(item.url);if(item.seq===seq) current=item.url;}
      }
      if(current && this.messages.some(m=>m.seq===seq && !m.recalled) && !this.removals?.has(seq)) wx.previewImage({urls,current});
      else toast('图片已不可用');
    } catch(err){if(this.current() && ticket===this.loadingTicket) toast(err.message);}
    finally{this.finishLoading(ticket);}
  }
});
