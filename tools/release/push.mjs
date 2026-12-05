import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';

import { fileURLToPath } from 'node:url';
import { formalSources, releaseFiles } from './formal-sources.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPO = 'repos/aionlumen/auto-homework-engine';
const PUSH = process.argv.includes('--push');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).version;
const MESSAGE = process.argv.find((a) => a.startsWith('--message='))?.slice(10) || ('Release v' + VERSION);

function gh(args, input) {
  const r = spawnSync('gh', args, { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('gh ' + args.join(' ') + ' failed: ' + (r.stderr || r.stdout).slice(0, 400));
  return r.stdout;
}
const api = (p, input, method = 'POST') => JSON.parse(gh(['api', p, ...(input ? ['--method', method, '--input', '-'] : [])], input));

const blobSha = (buf) => crypto.createHash('sha1').update('blob ' + buf.length + '\0').update(buf).digest('hex');

if (PUSH) execFileSync(process.execPath, [fileURLToPath(new URL('browser-regression.mjs', import.meta.url))], { stdio: 'inherit' });
const formal = formalSources(ROOT);
const ref = api(REPO + '/git/ref/heads/master');
const baseSha = ref.object.sha;
const commit = api(REPO + '/git/commits/' + baseSha);
const baseTree = commit.tree.sha;
const remoteTree = api(REPO + '/git/trees/' + baseTree + '?recursive=1');
const remote = new Map(remoteTree.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]));

const files = releaseFiles(ROOT).filter(rel => rel !== '.gitattributes');
const changed = [];
for (const rel of files) {
  const buf = formal.has(rel) ? Buffer.from(formal.get(rel), 'utf8') : fs.readFileSync(path.join(ROOT, rel));
  const sha = blobSha(buf);
  if (remote.get(rel) === sha) continue;
  changed.push({ rel, buf });
}
const localPaths = new Set(files);
const missing = [...remote.keys()].filter(p => !localPaths.has(p));

console.log(JSON.stringify({ baseSha, baseTree, localFiles: files.length, changed: changed.length, remoteOnly: missing.length, remoteOnlySample: missing.slice(0, 10) }, null, 1));
if (process.argv.includes('--verbose')) console.log('changed:', changed.map((f) => f.rel));
if (!PUSH) process.exit(0);
if (!changed.length) { console.log('no changes to push'); process.exit(0); }

const entries = [];
for (const f of changed) {
  const blob = api(REPO + '/git/blobs', JSON.stringify({ content: f.buf.toString('base64'), encoding: 'base64' }));
  entries.push({ path: f.rel, mode: '100644', type: 'blob', sha: blob.sha });
  process.stdout.write('.');
}
console.log('\nblobs uploaded', entries.length);

const tree = api(REPO + '/git/trees', JSON.stringify({ base_tree: baseTree, tree: entries }));
const newCommit = api(REPO + '/git/commits', JSON.stringify({
  message: MESSAGE,
  tree: tree.sha,
  parents: [baseSha],
}));
api(REPO + '/git/refs/heads/master', JSON.stringify({ sha: newCommit.sha, force: false }), 'PATCH');
const verify = api(REPO + '/git/ref/heads/master');
console.log(JSON.stringify({ commit: newCommit.sha, master: verify.object.sha, tree: tree.sha }));
