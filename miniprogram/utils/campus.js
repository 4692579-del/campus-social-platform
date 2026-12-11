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

module.exports = { campusSections, campusSchool, campusMediaPath };
