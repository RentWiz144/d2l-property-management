'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const env = { ...process.env }; delete env.KIE_API_KEY;
const run = (...a) => spawnSync(process.execPath, ['brand/textures/generate.js', ...a], { cwd: ROOT, encoding: 'utf8', env });

test('default config unchanged', () => {
  const r = run();
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /liquid-chrome: 6s @ 720p 16:9 ~ \$1\.23/);
});

test('Shorts config dry run is 9:16', () => {
  const r = run('--config', 'youtube/shorts/prompts.json');
  assert.strictEqual(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n').filter(l => /@ 720p/.test(l));
  assert.ok(lines.length >= 1);
  for (const l of lines) assert.match(l, /9:16/);
  assert.match(r.stdout, /Dry run only/);
});

test('missing config exits 1', () => assert.strictEqual(run('--config', '/nonexistent.json').status, 1));

test('--confirm without a key exits 1 before any network call', () => {
  const r = run('--config', 'youtube/shorts/prompts.json', '--confirm');
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /KIE_API_KEY is not set/);
});
