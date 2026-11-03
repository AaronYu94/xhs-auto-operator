import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../../..');
const names = ['xiaohongshu-mcp', 'xhs-dm-read', 'xhs-dm-send', 'xhs-visible-login'];
const sources = [
  ...['connector-runtime', 'rednote-compat', 'xhs-dm-common', 'xhs-dm-read', 'xhs-dm-send', 'xhs-visible-login'].map(name => 'tools/' + name),
  ...['prepare-connector-runtime.py', 'build-connector-runtime.sh', 'build-dm-helpers.sh'].map(name => 'scripts/' + name),
];
const hash = (value: Buffer) => createHash('sha256').update(value).digest('hex');
function files(repo: string, path: string): string[] {
  return readdirSync(join(repo, path), { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(repo, path + '/' + entry.name) : [path + '/' + entry.name]);
}
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'xhs-release-test-'));
  const repo = join(dir, 'repo');
  const runtime = join(dir, 'runtime');
  mkdirSync(join(repo, 'tools'), { recursive: true });
  mkdirSync(join(repo, 'scripts'));
  mkdirSync(runtime);
  for (const path of [...sources, 'scripts/verify-connector-runtime.mjs', 'scripts/deploy.sh']) cpSync(join(root, path), join(repo, path), { recursive: true });
  const sourceFiles = sources.flatMap(path => path.startsWith('tools/') ? files(repo, path) : [path]);
  const manifest = {
    overlay: Object.fromEntries(sourceFiles.map(path => [path, hash(readFileSync(join(repo, path)))])),
    artifacts: {} as Record<string, string>,
  };
  for (const [index, name] of names.entries()) {
    // A binary header fixture validates the checksum and target gates without executing an artifact.
    const data = Buffer.alloc(64);
    data.set([0x7f, 0x45, 0x4c, 0x46, 2, 1]);
    data.writeUInt16LE(62, 18);
    data[63] = index;
    writeFileSync(join(runtime, name), data);
    manifest.artifacts[name] = hash(data);
  }
  writeFileSync(join(runtime, 'source-manifest.json'), JSON.stringify(manifest));
  return { dir, repo, runtime };
}

test('both release readiness requests allow the server capability probe to finish', () => {
  const server = readFileSync(join(root, 'src/server/app.ts'), 'utf8');
  const probe = server.match(/^const READY_PROBE_TIMEOUT_MS = ([0-9_]+);$/m);
  assert.ok(probe, 'find the server readiness deadline');
  const probeMs = Number(probe[1].replaceAll('_', ''));
  const release = readFileSync(join(root, 'deploy/server/release.sh'), 'utf8');
  const checks = release.split('\n').filter(line => /\bcurl\b.*http:\/\/127\.0\.0\.1:8080\/readyz\b/.test(line));
  assert.equal(checks.length, 2, 'check the retry probe and the final report');
  for (const check of checks) {
    const maxTime = check.match(/\s(?:-m|--max-time)\s+(\d+(?:\.\d+)?)\b/);
    assert.ok(maxTime, 'each request has a bounded curl deadline');
    assert.ok(Number(maxTime[1]) * 1_000 > probeMs, 'curl must outlast the server readiness deadline');
  }
});

test('the runtime gate rejects incomplete, altered or app-incompatible artifact sets', () => {
  const { dir, repo, runtime } = fixture();
  const verify = () => spawnSync(process.execPath, [join(repo, 'scripts/verify-connector-runtime.mjs'), runtime], { encoding: 'utf8' });
  try {
    assert.equal(verify().status, 0);
    const helper = join(runtime, 'xhs-visible-login');
    const original = readFileSync(helper);
    rmSync(helper);
    assert.equal(verify().status, 1);
    writeFileSync(helper, Buffer.alloc(64));
    assert.match(verify().stderr, /checksum mismatch: xhs-visible-login/);
    writeFileSync(helper, original);
    writeFileSync(join(repo, 'scripts/build-dm-helpers.sh'), 'changed runtime build inputs');
    assert.match(verify().stderr, /Runtime must be rebuilt for changed source/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('SSH release stages committed source and all four runtime files, rejecting mismatches before SSH', {
  skip: spawnSync('git', ['--version']).status !== 0 && 'Git is needed for the local deploy command',
}, () => {
  const { dir, repo, runtime } = fixture();
  const command = (cmd: string, args: string[]) => {
    const result = spawnSync(cmd, args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  const capture = join(dir, 'commands.log');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'ssh'), '#!/bin/sh\nprintf "ssh: %s\\n" "$*" >> "$XHS_TEST_CAPTURE"\ncase "$*" in *mktemp*) echo /opt/xhs-operator/incoming/release.TestFixture;; esac\n', { mode: 0o755 });
  writeFileSync(join(bin, 'rsync'), `#!/bin/sh
printf "rsync: %s\\n" "$*" >> "$XHS_TEST_CAPTURE"
for arg do
  if [ -d "$arg" ]; then
    test -f "$arg/committed.txt" && test ! -e "$arg/untracked.txt" && test ! -e "$arg/.superpowers" && test ! -e "$arg/.impeccable" || exit 8
  fi
done
`, { mode: 0o755 });
  const deploy = () => spawnSync('bash', ['scripts/deploy.sh', 'release', 'stub-host'], {
    cwd: repo, encoding: 'utf8',
    env: { ...process.env, PATH: bin + ':' + process.env.PATH, XHS_TEST_CAPTURE: capture, XHS_RUNTIME_DIR: runtime },
  });
  try {
    for (const folder of ['.impeccable', '.superpowers']) {
      mkdirSync(join(repo, folder));
      writeFileSync(join(repo, folder, 'tracked.txt'), 'exclude even if tracked');
    }
    writeFileSync(join(repo, 'committed.txt'), 'release');
    command('git', ['init', '--quiet']);
    command('git', ['add', '.']);
    command('git', ['-c', 'user.name=Release Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'fixture']);
    writeFileSync(join(repo, 'untracked.txt'), 'keep local');
    const result = deploy();
    assert.equal(result.status, 0, result.stderr);
    const commands = readFileSync(capture, 'utf8');
    const upload = commands.split('\n').find(line => line.includes('source-manifest.json')) ?? '';
    for (const name of names) assert.match(upload, new RegExp(name));
    assert.match(commands, /XHS_RELEASE_STAGE=.*XHS_RUNTIME_DIR=.*release\.sh/);
    rmSync(capture);
    rmSync(join(runtime, 'xhs-dm-read'));
    assert.equal(deploy().status, 1);
    assert.throws(() => readFileSync(capture));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('MCP startup waits for exec, verifies PID stability and rejects wrong hashes or a failed unit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'xhs-release-start-'));
  const counter = join(dir, 'samples');
  const helper = join(root, 'deploy/server/release-runtime.sh');
  const run = (scenario: string) => {
    writeFileSync(counter, '0');
    const result = spawnSync('bash', ['-c', `set -euo pipefail
source "$1"
timeout() { shift 3; "$@"; }
sleep() { :; }
systemctl() {
  local sample state=active pid=41
  sample="$(cat "$XHS_TEST_COUNTER")"
  sample=$((sample + 1))
  printf '%s' "$sample" > "$XHS_TEST_COUNTER"
  case "$XHS_TEST_SCENARIO" in
    failed) state=failed ;;
    pid-changed) if (( sample > 1 )); then pid=42; fi ;;
  esac
  printf 'MainPID=%s\\nActiveState=%s\\n' "$pid" "$state"
}
sha256sum() {
  local sample
  sample="$(cat "$XHS_TEST_COUNTER")"
  case "$XHS_TEST_SCENARIO" in
    exec-transition)
      if (( sample == 1 )); then printf 'systemd-executor  %s\\n' "$1"; return; fi ;;
    wrong-hash) printf 'wrong  %s\\n' "$1"; return ;;
  esac
  printf 'expected  %s\\n' "$1"
}
verify_running_mcp xhs-mcp@rednote1.service expected
`, 'startup-fixture', helper], {
      encoding: 'utf8',
      env: { ...process.env, XHS_TEST_COUNTER: counter, XHS_TEST_SCENARIO: scenario },
    });
    return { ...result, samples: Number(readFileSync(counter, 'utf8')) };
  };
  try {
    const transition = run('exec-transition');
    assert.equal(transition.status, 0, transition.stderr);
    assert.equal(transition.samples, 3);
    const changed = run('pid-changed');
    assert.equal(changed.status, 0, changed.stderr);
    assert.equal(changed.samples, 4);
    const wrong = run('wrong-hash');
    assert.equal(wrong.status, 1, wrong.stderr);
    assert.match(wrong.stderr, /timed out waiting for active MCP unit with matching executable/);
    assert.equal(wrong.samples, 40);
    const failed = run('failed');
    assert.equal(failed.status, 1, failed.stderr);
    assert.match(failed.stderr, /MCP unit failed during startup/);
    assert.equal(failed.samples, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
