const DAY = 86400000;
const fields = ['likeCount', 'replyCount', 'bookmarkCount', 'quoteCount'];
const labels = ['点赞', '评论', '收藏', '引用'];
const metrics = ['发布', '互动', '获赞'];
const timestamp = post => new Date(post.createdAt?.$date ?? post.createdAt).getTime();
// Use calendar dates so daylight-saving changes don't move posts between days.
function day(time) {
  const d = new Date(time);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
}
function dateLabel(n) {
  const d = new Date(n * DAY);
  return (d.getUTCMonth()+1) + '/' + d.getUTCDate();
}
function timeline(first, now, custom) {
  const month = time => new Date(time).getFullYear()*12 + new Date(time).getMonth();
  const year = time => new Date(time).getFullYear();
  const unit = day(now)-day(first)<31 ? '日' : month(now)-month(first)<24 ? '月' : '年';
  const index = unit==='日' ? day : unit==='月' ? month : year;
  const start = index(first), end = index(now);
  const bins = Array.from({length:end-start+1}, (_, i) => {
    const n = start+i;
    const date = unit==='日' ? dateLabel(n) : unit==='月' ? Math.floor(n/12)+'年'+(n%12+1)+'月' : n+'年';
    const tick = unit==='月' ? String(Math.floor(n/12)).slice(-2)+'/'+(n%12+1) : date;
    return { date, tick:!custom && n===end ? (unit==='月'?'本月':'今'+unit) : tick, values:[0,0,0] };
  });
  return { bins, unit, bucket:time=>bins[index(time)-start] };
}
function title(p) {
  return p.content?.trim().replace(/\s+/g, ' ') || (p.repostPostId ? '转发动态' : p.quotePostId ? '引用动态'
    : p.videos?.length || p.media?.some(m => m.type === 'video') ? '视频动态' : p.images?.length ? '图片动态' : p.scope==='campus' ? '校园圈动态' : '广场动态');
}
function localDate(value) {
  const [year,month,date] = value.split('-').map(Number);
  return new Date(year,month-1,date).getTime();
}
function summarize(feed, metric, now, scope = 'square', startDate='', endDate='') {
  const start = startDate ? localDate(startDate) : -Infinity;
  const end = endDate ? localDate(endDate) : now;
  const items = feed.items.filter(p=>{
    if (!p._id || p.isOwn===false || (p.scope || 'square')!==scope) return false;
    const time = timestamp(p);
    return (!startDate || time>=start) && (!endDate || day(time)<=day(end));
  });
  const first = startDate ? start : items.reduce((min,p)=>Math.min(min,timestamp(p) || end),end);
  const { bins, unit, bucket } = timeline(first,end,!!endDate);
  const range = bins.length;
  const totals = [0,0,0,0], posts = [], seen = new Set();
  for (const p of items) {
    if (seen.has(p._id)) continue;
    seen.add(p._id);
    const counts = fields.map(key => Number.isSafeInteger(p[key]) && p[key]>0 ? p[key] : 0);
    counts.forEach((value,i) => { totals[i]+=value; });
    const score = counts.reduce((a,b) => a+b,0);
    const time = timestamp(p), bin = bucket(time);
    if (bin) {
      bin.values[0]++;
      bin.values[1]+=score;
      bin.values[2]+=counts[0];
    }
    posts.push({ id:p._id, title:title(p), score, time });
  }
  const interactions = totals.reduce((a,b) => a+b,0);
  const peak = Math.max(...bins.map(d => d.values[metric]));
  const scale = peak < 3 ? 3 : Math.ceil(peak/3)*3;
  const bars = bins.map((d,i) => ({
    date:d.date, value:d.values[metric], height:100*d.values[metric]/scale,
    tick:i === range-1 || (i % Math.ceil((range-1)/4) === 0 && range-1-i >= range/6) ? d.tick : '',
  }));
  const ranked = posts.filter(p=>p.score).sort((a,b)=>b.score-a.score || b.time-a.time).slice(0,5);
  const summary = metrics.map((label,i)=>({label,value:[posts.length,interactions,totals[0]][i]}));
  return {
    limited:!!feed.hasMore, unit, count:posts.length, interactions, bars, scale,
    selected:peak ? bars.findIndex(b=>b.value===peak) : range-1,
    metrics:summary,
    metricTabs:summary.map(({label,value})=>({key:label,label:label+' '+value,dynamic:true})),
    parts:totals.map((value,i)=>({label:labels[i],value,percent:interactions ? Math.round(value*1000/interactions)/10 : 0})),
    ranked:ranked.map(p=>({...p,width:100*p.score/ranked[0].score})),
  };
}
module.exports = { summarize };
