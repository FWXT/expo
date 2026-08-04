const fs = require('node:fs');
const path = require('node:path');

const packageRoot = path.resolve(__dirname, '..');
const repositoryRoot = path.resolve(packageRoot, '../../..');
const sourceRoot = path.join(repositoryRoot, 'tools/harmony');
const targetRoot = path.join(packageRoot, 'harmony');

for (const fileName of ['expo-harmony.mjs', 'expo-modules-harmony-autolinking.mjs']) {
  const source = path.join(sourceRoot, fileName);
  if (!fs.existsSync(source)) {
    throw new Error(`Harmony runtime source was not found: ${source}`);
  }
  fs.mkdirSync(targetRoot, { recursive: true });
  fs.copyFileSync(source, path.join(targetRoot, fileName));
}
