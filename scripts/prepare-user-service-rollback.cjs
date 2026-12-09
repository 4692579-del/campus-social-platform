const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const sourcePath = 'cloudfunctions/userServiceNode20';
const source = path.join(root, sourcePath);
const outputParent = fs.realpathSync(process.argv[2] || path.join(root, 'cloudfunctions'));
const destination = path.join(outputParent, 'userService');
const files = execFileSync('git', ['ls-files', '-z', '--', sourcePath + '/'], {
  cwd: root,
  encoding: 'utf8',
}).split('\0').filter(Boolean).map(file => file.slice(sourcePath.length + 1));

for (const required of ['index.js', 'package.json', 'config.json']) {
  if (!files.includes(required)) throw new Error(`Git 未跟踪云函数入口文件 ${required}`);
}
for (const file of files) {
  if (!fs.lstatSync(path.join(source, file)).isFile()) {
    throw new Error(`云函数制品只接受普通文件 ${file}`);
  }
}

fs.mkdirSync(destination);
try {
  for (const file of files) {
    const target = path.join(destination, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(source, file), target, fs.constants.COPYFILE_EXCL);
  }
} catch (error) {
  if (fs.realpathSync(destination) === destination) {
    fs.rmSync(destination, { recursive: true });
  }
  throw error;
}
console.log(`已生成 ${files.length} 个文件的本地云函数目录 ${destination}`);
