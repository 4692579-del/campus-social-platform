const { describeUser } = require('./user-role');

const campusSections = [
  { key: 'daily', label: '校园日常' },
  { key: 'help', label: '求助问答' },
  { key: 'lost-found', label: '失物招领' },
  { key: 'events', label: '校园活动' },
  { key: 'partners', label: '校园搭子' },
  { key: 'gossip', label: '吃瓜吐槽' },
  { key: 'missed-connections', label: '表白寻人' },
];

function campusSchool(user) { return describeUser(user).isStudent ? user.schoolId : ''; }

function campusMediaPath(url) {
  return typeof url === 'string' ? /^https:\/\/[^/?#]+(\/campus-media\/[\w-]+\/[prc]_[a-f0-9]{40}\/[\w-]+\.(?:jpg|png|webp|mp4))\?[^#]+$/.exec(url)?.[1] || '' : '';
}

function campusCategoryCenters(sections, viewport, strip, buttons, edgeCount = 0) {
  if (!viewport?.width || !strip?.width || buttons?.length !== sections.length || buttons.some(b => !b.width)) return null;
  const max = Math.max(0, strip.width - viewport.width);
  return new Map(sections.map(({ key }, i) => {
    // Both rectangles move together, so an in-progress translation cancels out.
    const left = buttons[i].left - strip.left;
    const target = i < edgeCount ? left + buttons[i].width - viewport.width :
      i >= buttons.length - edgeCount ? left : left + (buttons[i].width - viewport.width) / 2;
    return [key, Math.max(0, Math.min(max, target))];
  }));
}

module.exports = { campusSections, campusSchool, campusMediaPath, campusCategoryCenters };
