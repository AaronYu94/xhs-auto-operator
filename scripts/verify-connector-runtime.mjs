// Verify the four deployable binaries and their compatibility with this app's runtime sources.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const binaries = ['xiaohongshu-mcp', 'xhs-dm-read', 'xhs-dm-send', 'xhs-visible-login'];
const dirs = ['connector-runtime', 'rednote-compat', 'xhs-dm-common', 'xhs-dm-read', 'xhs-dm-send', 'xhs-visible-login'];
const scripts = ['prepare-connector-runtime.py', 'build-connector-runtime.sh', 'build-dm-helpers.sh'];
const sha = data => createHash('sha256').update(data).digest('hex');
function files(path) {
  return readdirSync(join(root, path), { withFileTypes: true }).flatMap(entry => {
    const name = path + '/' + entry.name;
    if (entry.isDirectory()) return files(name);
    if (entry.isFile()) return [name];
    throw new Error('Unexpected runtime source file: ' + name);
  });
}

try {
  if (process.argv.length !== 3) throw new Error('usage: verify-connector-runtime.mjs <artifact-directory>');
  const dir = resolve(process.argv[2]);
  const manifestBytes = readFileSync(join(dir, 'source-manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  const overlay = [...dirs.flatMap(d => files('tools/' + d)), ...scripts.map(name => 'scripts/' + name)].sort();
  if (Object.keys(manifest.overlay ?? {}).sort().join('\n') !== overlay.join('\n')) throw new Error('Runtime source manifest does not match the app source set');
  for (const name of overlay) {
    if (sha(readFileSync(join(root, name))) !== manifest.overlay[name]) throw new Error('Runtime must be rebuilt for changed source: ' + name);
  }
  if (Object.keys(manifest.artifacts ?? {}).sort().join('\n') !== binaries.sort().join('\n')) throw new Error('Runtime manifest must contain all four binaries');
  for (const name of binaries) {
    const path = join(dir, name);
    if (!lstatSync(path).isFile()) throw new Error('Runtime artifact must be a regular file: ' + name);
    const binary = readFileSync(path);
    if (sha(binary) !== manifest.artifacts[name]) throw new Error('Runtime checksum mismatch: ' + name);
    // The target is Ubuntu x86-64. Fail before downtime for a macOS or arm64 build.
    if (binary.length < 64 || binary.subarray(0, 4).toString('hex') !== '7f454c46' ||
        binary[4] !== 2 || binary[5] !== 1 || binary.readUInt16LE(18) !== 62) throw new Error('Expected a Linux amd64 executable: ' + name);
  }
  console.log(sha(manifestBytes));
} catch (error) {
  console.error('connector runtime:', error.message);
  process.exitCode = 1;
}
