const IMAGE_NAME = /^[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/;
const VIDEO_NAME = /^[A-Za-z0-9_-]+\.(?:mp4|video)$/;
const DRAFT_NAME = /^[A-Za-z0-9_-]{1,100}\.[A-Za-z0-9]{1,8}$/;

function ownedUpload(file, userId, env, filename) {
  if (typeof file !== 'string' || file.length > 512 || !env || !userId) return false;
  const prefix = `cloud://${env}.`;
  if (!file.startsWith(prefix)) return false;
  const slash = file.indexOf('/', prefix.length);
  if (slash < 0 || !/^[A-Za-z0-9-]+$/.test(file.slice(prefix.length, slash))) return false;
  const directory = `/square-uploads/${userId}/`;
  return file.startsWith(directory, slash) && filename.test(file.slice(slash + directory.length));
}

module.exports = { ownedUpload, IMAGE_NAME, VIDEO_NAME, DRAFT_NAME };
