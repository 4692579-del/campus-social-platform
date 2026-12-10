const fs = require('node:fs');
const path = require('node:path');
const { inspect } = require('node:util');
const { createHash } = require('node:crypto');
const { outsideProject, outputRoot } = require('./quality-output.cjs');

const repository = path.resolve(__dirname, '..');
const source = path.resolve(process.argv[2] || repository);
const root = outsideProject(outputRoot(), source);
const output = outsideProject(outsideProject(process.argv[3] || path.join(root, 'wechat')), source);
const configPath = path.join(source, 'project.config.json');
const config = require(configPath);
const manifest = require(path.join(source, config.miniprogramRoot, 'app.json'));

// The compiler also writes scratch files relative to its project and working directory.
fs.mkdirSync(root, { recursive: true });
const projectPath = fs.mkdtempSync(path.join(root, 'wechat-build-'));
fs.copyFileSync(configPath, path.join(projectPath, 'project.config.json'));
fs.cpSync(path.join(source, config.miniprogramRoot), path.join(projectPath, config.miniprogramRoot), { recursive: true });
process.chdir(projectPath);

const ci = require('miniprogram-ci');
const { formatCISetting } = require('miniprogram-ci/dist/ci/utils/tools');
const project = new ci.Project({
  appid: config.appid, type: 'miniProgram', projectPath,
  // The SDK constructor requires a value. Use fixed local app metadata for compilation.
  privateKey: 'offline-compile',
  attr: async () => ({
    platform: true, appType: 0, isSandbox: false, released: false,
    setting: {
      MaxCodeSize: 2 * 1024 * 1024, MaxSubpackageSubCodeSize: 2 * 1024 * 1024,
      MaxSubpackageFullCodeSize: 20 * 1024 * 1024, MaxSubPackageLimit: 100,
      NavigateMiniprogramLimit: 10, MinTabbarCount: 2, MaxTabbarCount: 5,
      MaxCustomTabbarCount: 5, MaxTabbarIconSize: 40960,
    },
  }),
  ignores: ['node_modules/**/*'],
});

async function verify() {
  // Match getCompiledResult's production mode and release the SDK compiler after this run.
  const setting = formatCISetting(project, { useProjectConfig: true });
  project.setting = setting;
  const builder = new ci.Builder(project, {});
  let compiled;
  try {
    await builder.ready();
    const compiler = await builder.getCompiler();
    compiled = await compiler.compile({ setting, resultType: 'prod', disableSpreadingUsingComponents: true });
  } finally {
    builder.destroy();
  }
  const roots = manifest.subpackages.map(pack => pack.root).sort((a, b) => b.length - a.length);
  const packages = Object.fromEntries(['main', ...roots].map(root => [root, { files: 0, bytes: 0 }]));
  const files = {};
  for (const [name, data] of Object.entries(compiled).sort(([a], [b]) => a.localeCompare(b))) {
    const file = name.replaceAll('\\', '/').replace(/^\/+/, '');
    if (file.endsWith('.js.map')) continue;
    if (/^(tests|scripts|node_modules|cloudfunctions)\//.test(file)) {
      throw new Error('Unexpected release artifact: ' + file);
    }
    const group = packages[roots.find(root => file.startsWith(root + '/')) || 'main'];
    group.files++;
    group.bytes += Buffer.byteLength(data);
    files[file] = { bytes: Buffer.byteLength(data), sha256: createHash('sha256').update(data).digest('hex') };
  }
  if (Object.values(packages).some(pack => !pack.files)) throw new Error('Missing compiled package');
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'wechat-packages.json'), JSON.stringify(packages, null, 2) + '\n');
  fs.writeFileSync(path.join(output, 'wechat-files.json'), JSON.stringify(files, null, 2) + '\n');
  const quality = await ci.checkCodeQuality(project);
  fs.writeFileSync(path.join(output, 'wechat-quality.json'), JSON.stringify(quality, null, 2) + '\n');
  fs.writeSync(1, inspect(packages) + '\n');
  fs.writeSync(1, inspect(quality.map(({ name, success }) => ({ name, success }))) + '\n');
  fs.writeSync(1, 'Reports: ' + output + '\n');
}

// The SDK quality analyzer retains a file watcher and exposes no shutdown handle.
verify().then(() => finish(0), error => {
  fs.writeSync(2, (error.stack || String(error)) + '\n');
  finish(1);
});

function finish(code) {
  process.chdir(root);
  // The native compiler may still hold files open on Windows.
  try { fs.rmSync(projectPath, { recursive: true, force: true }); }
  catch { fs.writeSync(2, 'Compiler working directory: ' + projectPath + '\n'); }
  process.exit(code);
}
