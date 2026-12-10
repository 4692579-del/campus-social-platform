const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { outputRoot } = require('./quality-output.cjs');

const root = outputRoot();
const result = spawnSync(process.execPath, [
  require.resolve('c8/bin/c8.js'),
  '--reports-dir', path.join(root, 'coverage'),
  '--temp-directory', path.join(root, 'v8'),
  process.execPath, process.env.npm_execpath, 'test',
], { stdio: 'inherit' });

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
