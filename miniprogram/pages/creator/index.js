const users = require('../../services/user');
const square = require('../../services/square');
const { openTab } = require('../../shell/navigation');
const { summarize } = require('./stats');

const { campusSchool } = require('../../utils/campus');
const vectors = require('./vectors');
const scopes = ['square','campus'].map((key,i)=>({
  key, label:i?'校园圈创作':'动态广场创作', icon:'/pages/creator/'+key+'.svg',
  activeIcon:'/pages/creator/'+key+'-active.svg', vector:vectors[i],
}));
function today() {
  const d = new Date();
  return [d.getFullYear(),d.getMonth()+1,d.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
}
const identity = () => users.searchSessionKey() + ':' + campusSchool(users.getCachedUser());
Page({
  data: { scopes, scope:'square', previous:null, today:'', startDate:'', endDate:'', dateIndex:2, refreshing:false, metric:0, stats:null, loading:false, error:'', active:false },
  onLoad() {
    const pages = getCurrentPages();
    const source = pages[pages.length-2];
    this.source = source?.activePanel?.() || source;
    this.request = 0;
  },
  onShow() {
    this.setData({ active:true, today:today() });
    this.load();
  },
  onHide() {
    this.request++;
    this.setData({ active:false, refreshing:false, loading:false });
  },
  onUnload() {
    this.request++;
    this._unloaded = true;
    this.prepareReturn();
  },
  prepareReturn() {
    if (this.prepared || !this.source?.prepareMenuReturn) return;
    this.prepared = true;
    this.source.prepareMenuReturn();
  },
  back() {
    if (this.leaving) return;
    this.leaving = true;
    this.prepareReturn();
    wx.nextTick(() => wx.navigateBack({fail:()=>openTab({url:'/pages/home/index',fail:()=>{ this.leaving=false; }})}));
  },
  onPullDownRefresh() {
    if (this.data.refreshing) return;
    this.setData({refreshing:true});
    const scope=this.data.scope;
    this.load(true).finally(()=>{
      if (this.data.active && this.data.scope===scope) this.setData({refreshing:false});
    });
  },
  render(patch={}) {
    const { scope, metric, startDate, endDate } = { ...this.data, ...patch };
    const stats = this.feed ? summarize(this.feed,metric,Date.now(),scope,startDate,endDate) : null;
    this.setData({ ...patch, stats, pageLimit:!!stats?.limited && this.feed.nextOffset>10000 });
  },
  async load(force=false, append=false) {
    const id = ++this.request;
    const session = identity(), scope = this.data.scope, campus = scope === 'campus';
    if (session !== this.session) this.setData({previous:null});
    if (session !== this.session || scope !== this.feedScope) {
      this.feed = null;
      this.session = session;
      this.feedScope = scope;
      append = false;
    }
    if (!users.getCachedUser()) {
      this.feed = null;
      this.render({loading:false,error:'请先登录后查看创作数据'});
      return;
    }
    if (campus && !campusSchool(users.getCachedUser())) {
      this.feed = null;
      this.render({loading:false,error:'完成学校认证后可查看校园圈创作数据'});
      return;
    }
    const current = () => id===this.request && this.data.active && identity()===session;
    const read = options => campus ? square.listPublicContent('', 'all', {scope,...options}) : square.list({mine:true,...options});
    let feed;
    try {
      const cached = campus ? square.cachedPublicContent('', 'all',scope) : square.cachedOwnFeed();
      if (!force && !append && cached?.mine) this.feed = cached;
      this.render({loading:true,error:''});
      feed = append ? this.feed : await read({force:force || !cached?.mine});
      if (!current()) return;
      // The shared service returns the cumulative list, including prior pages.
      while (feed.hasMore) {
        const offset = feed.nextOffset;
        if (!Number.isSafeInteger(offset) || offset<=0 || offset>10000) break;
        if (!this.feed || (this.feed.hasMore && feed.items.length >= this.feed.items.length+100)) {
          this.feed = feed;
          this.render();
        }
        const next = await read({offset});
        if (!current()) return;
        feed = next;
        if (next.nextOffset<=offset) break;
      }
      this.feed = feed;
      this.render({loading:false});
    } catch (error) {
      if (current()) {
        if (campus && ['CAMPUS_SCHOOL_REQUIRED','CAMPUS_SCHOOL_CHANGED','UNAUTHENTICATED','SECURITY_REAUTH_REQUIRED'].includes(error.code)) {
          this.feed = null;
          this.render({loading:false,error:'请重新确认登录和学校认证状态'});
          return;
        }
        if (feed && (!this.feed || this.feed.hasMore)) this.feed = feed;
        this.render({loading:false,error:this.feed ? '未能更新全部数据' : '暂时无法加载创作数据'});
      }
    } finally {
      if (id===this.request && identity()!==session) {
        this.feed = null;
        this.render({previous:null,loading:false,error:'登录状态已变化，请重新加载'});
      }
    }
  },
  retry() { this.load(true); },
  more() { if (!this.data.loading && this.data.stats?.limited) this.load(false,true); },
  chooseScope({detail:{index}}) {
    const scope=scopes[index]?.key;
    if (!scope || scope===this.data.scope || !this.data.active) return;
    const {stats,metric,error,scope:from}=this.data;
    const previous=this.session===identity() ? {stats,metric,error,scope:from} : null;
    this.setData({scope,previous,stats:null,error:'',refreshing:false});
    return this.load();
  },
  changeDate({currentTarget:{dataset:{field}},detail:{value}}) {
    if (!['startDate','endDate'].includes(field) || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value>this.data.today) return;
    const startDate=field==='startDate' ? value : this.data.startDate;
    const endDate=field==='endDate' ? value : this.data.endDate;
    if (startDate && endDate && startDate>endDate) return;
    this.render({startDate,endDate,dateIndex:field==='startDate'?0:1});
  },
  allTime() { this.render({startDate:'',endDate:'',dateIndex:2}); },
  changeMetric({detail:{index}}) {
    if (this.data.stats?.metrics[index] && index!==this.data.metric) this.render({metric:index});
  },
  selectDay({currentTarget:{dataset:{index}}}) {
    if (this.data.stats?.bars[index]) this.setData({'stats.selected':index});
  },
  openPost({currentTarget:{dataset:{id}}}) {
    if (this.session!==identity() || !this.data.stats?.ranked.some(row=>row.id===id)) return;
    wx.navigateTo({url:'/pages/square-detail/index?id='+encodeURIComponent(id)+(this.data.scope==='campus'?'&scope=campus':''),
      fail:()=>getApp().showGlassToast({title:'动态打开失败，请重试'})});
  },
});
