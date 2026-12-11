const cardStyles = {
  help: { theme: 'help', heading: 'CAMPUS Q&A', caption: '等待一个有帮助的答案' },
  lost: { theme: 'lost', heading: 'LOST & FOUND', caption: '寻物启事 · 等待失物找回' },
  found: { theme: 'lost', heading: 'LOST & FOUND', caption: '招领启事 · 等待失主认领' },
  events: { theme: 'events', heading: 'CAMPUS EVENT' },
  partners: { theme: 'partners', heading: 'BETTER TOGETHER', caption: '寻找同频的校园伙伴' },
  looking: { theme: 'connection', heading: 'A LITTLE CONNECTION', caption: '期待下一次不期而遇' },
  confession: { theme: 'connection', heading: 'A LITTLE CONNECTION', caption: '等待对方的回应' },
};

const activeMotion = {
  help: ['待解决', 'helix'],
  lost: ['寻找中', 'grid'],
  events: ['进行中', 'waveform'],
  partners: ['招募中', 'infinity'],
  looking: ['寻人中', 'cardio'],
};

function currentStatus(business, now = Date.now()) {
  if (!business) return null;
  if (business.kind === 'events' && typeof business.automatic === 'boolean') {
    if (business.automatic && now >= business.endsAt) return business.choices.find(item => item.key === 'ended');
    if (business.current.key === 'ongoing') return { ...business.current, label: now < business.startsAt ? '即将开始' : '进行中' };
    return business.current;
  }
  if (business.kind === 'events' && !Number.isFinite(business.startsAt)) return business.current;
  if (business.kind !== 'events' || business.current.key === 'cancelled') return business.current;
  const key = now < business.startsAt ? 'upcoming' : now < business.endsAt ? 'ongoing' : 'ended';
  return business.choices.find(item => item.key === key);
}

function statusChoices(business) {
  if (!currentStatus(business)) return [];
  if (business.choices.length === 2) return business.choices;
  // 旧云函数的非活动分区也可在前两项间切换，第三项是旧版关闭状态。
  return business.kind !== 'events' && business.choices.length === 3 ? business.choices.slice(0, 2) : [];
}

function nextStatusChange(business, now) {
  if (business?.kind !== 'events' || currentStatus(business, now)?.tone === 'gray') return Infinity;
  if (now < business.startsAt) return business.startsAt;
  return business.automatic !== false && now < business.endsAt ? business.endsAt : Infinity;
}

function eventDate(timestamp) {
  const date = new Date(timestamp + 8 * 3600000);
  const monthIndex = date.getUTCMonth(), day = date.getUTCDate();
  const month = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][monthIndex];
  const weekday = '星期' + '日一二三四五六'[date.getUTCDay()];
  const time = [date.getUTCHours(), date.getUTCMinutes()].map(value => String(value).padStart(2, '0')).join(':');
  return { month, day, weekday, time, dateText: `${date.getUTCFullYear()}/${monthIndex + 1}/${day}` };
}

function businessCard(business, now = Date.now()) {
  const style = business && cardStyles[business.kind];
  const status = style && currentStatus(business, now);
  if (!status) return null;
  const completed = status.tone === 'gray' || (style.theme !== 'events' && status.tone === 'green');
  const card = { ...style, label: status.label, completed, caption: completed ? '' : style.caption || '' };
  const motion = activeMotion[business.kind];
  if (!completed && motion?.[0] === status.label) card.motion = motion[1];
  if (style.theme === 'help' && !completed) return card;
  if (style.theme === 'partners') {
    return completed ? { ...card, art: '/images/campus-business/partners-gray.png' } : card;
  }
  if (style.theme === 'connection') return card;
  if (style.theme === 'lost') {
    return { ...card, art: `/images/campus-business/lost-wifi${completed ? '-gray' : ''}.svg` };
  }
  if (style.theme !== 'events' || !business.startsAt || !business.endsAt) {
    const extension = style.theme === 'help' ? 'svg' : 'png';
    return { ...card, art: `/images/campus-business/${style.theme}${completed ? '-gray' : ''}.${extension}` };
  }
  const start = eventDate(business.startsAt), end = eventDate(business.endsAt);
  return { ...card, month: start.month, day: String(start.day).padStart(2, '0'), weekday: start.weekday,
    dateArt: `/images/campus-business/event-date${completed ? '-gray' : ''}.svg`,
    caption: start.dateText === end.dateText ? `${start.time} — ${end.time}` : `${start.dateText} ${start.time}`,
    endText: start.dateText === end.dateText ? '' : `至 ${end.dateText} ${end.time}` };
}

function publicationBusiness(section, values = {}) {
  if (section !== 'events') return undefined;
  const startsAt = Date.parse(`${values.startDate}T${values.startTime}:00+08:00`);
  const endsAt = Date.parse(`${values.endDate}T${values.endTime}:00+08:00`);
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || startsAt >= endsAt) throw new Error('请选择有效的活动起止时间');
  return { startsAt, endsAt };
}

module.exports = { currentStatus, statusChoices, nextStatusChange, businessCard, publicationBusiness };
