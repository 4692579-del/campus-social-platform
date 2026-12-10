const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');

const repository = fs.realpathSync.native(path.resolve(__dirname, '..'));

function canonical(target) {
  const parent = path.dirname(target);
  if (fs.existsSync(target) || parent === target) return fs.realpathSync.native(target);
  return path.join(canonical(parent), path.basename(target));
}

function outsideProject(target, project = repository) {
  const resolved = canonical(path.resolve(target));
  const relative = path.relative(fs.realpathSync.native(project), resolved);
  if (!relative || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) {
    throw new Error('Quality output must be outside the project: ' + resolved);
  }
  return resolved;
}

function outputRoot() {
  const key = createHash('sha256').update(repository).digest('hex').slice(0, 12);
  return outsideProject(path.join(os.tmpdir(), 'cui-quality', key));
}

if (require.main === module) {
  const root = outputRoot();
  fs.mkdirSync(root, { recursive: true });
  console.log(root);
}

module.exports = { outsideProject, outputRoot };
