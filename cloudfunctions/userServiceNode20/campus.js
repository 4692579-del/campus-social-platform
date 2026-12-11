const categories = new Set(['daily', 'help', 'lost-found', 'events', 'partners', 'gossip', 'missed-connections']);

function schoolOf(user) {
  return user?.status === 'active' && user.role === 'student' && user.certificationStatus === 'approved' &&
    typeof user.schoolId === 'string' && user.schoolId.trim() ? user.schoolId : '';
}

function sameScope(row, scope = 'square', schoolId = '') {
  return row?.scope === scope && (scope !== 'campus' || Boolean(schoolId) && row.schoolId === schoolId);
}

function requireSchool(user, expected) {
  const school = schoolOf(user);
  if (!school) throw Object.assign(new Error('校园圈仅对已认证学生开放'), { code: 'CAMPUS_SCHOOL_REQUIRED' });
  if (expected !== undefined && school !== expected) {
    throw Object.assign(new Error('学校认证已变更，请重新进入校园圈'), { code: 'CAMPUS_SCHOOL_CHANGED' });
  }
  return school;
}

async function presentCampusMedia(rows, sign) {
  const files = new Set();
  function visit(row, resolve) {
    if (!row) return row;
    const images = (row.images || []).map(resolve).filter(Boolean);
    const media = row.media?.flatMap(item => {
      const fileID = resolve(item.fileID);
      return fileID ? [{ ...item, fileID, ...(item.poster ? { poster: resolve(item.poster) } : {}) }] : [];
    });
    return { ...row, images, ...(media ? { media } : {}), ...(row.quote ? { quote: visit(row.quote, resolve) } : {}) };
  }
  const privateFile = fileID => typeof fileID === 'string' && /^cloud:\/\/[^/]+\/campus-media\//.test(fileID);
  for (const row of rows) visit(row, fileID => {
    if (privateFile(fileID)) files.add(fileID);
    return fileID;
  });
  if (!files.size) return rows.map(row => visit(row, () => ''));
  const urls = new Map(), pending = [...files];
  try {
    for (let index = 0; index < pending.length; index += 50) {
      for (const { fileID, tempFileURL } of await sign(pending.slice(index, index + 50))) {
        if (privateFile(fileID) && /^https:\/\/[^?#]+\?[^#]+/.test(tempFileURL || '')) urls.set(fileID, tempFileURL);
      }
    }
  } catch (_) { /* 私有媒体无法授权时不回退为公开地址。 */ }
  return rows.map(row => visit(row, fileID => urls.get(fileID) || ''));
}

const scopeFilter = schoolId => schoolId ? { scope: 'campus', schoolId } : { scope: 'square' };
function profilePin(user, schoolId) {
  if (!schoolId) return { id: user.squarePinnedPostId || '', version: user.squarePinVersion || 0 };
  const pin = user.campusProfilePins?.find(item => item.schoolId === schoolId);
  return { id: pin?.id || '', version: pin?.version || 0 };
}
function profilePinPatch(user, schoolId, id, version) {
  if (!schoolId) return { squarePinnedPostId: id, squarePinVersion: version };
  return { campusProfilePins: [...(user.campusProfilePins || []).filter(item => item.schoolId !== schoolId), { schoolId, id, version }] };
}

const reactionKind = (kind, schoolId) => schoolId ? 'campus-' + kind : kind;
const assetPath = /^\/campus-media\/[\w-]+\/([prc]_[a-f0-9]{40})\/[\w-]+\.(?:jpg|png|webp|mp4)$/;
const cloudPath = fileID => /^cloud:\/\/[^/]+(\/.+)$/.exec(fileID || '')?.[1];
module.exports = { categories, schoolOf, sameScope, requireSchool, presentCampusMedia, reactionKind, assetPath, cloudPath, scopeFilter, profilePin, profilePinPatch };
