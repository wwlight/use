import assert from 'node:assert/strict';
import test from 'node:test';
import { stripDashArgs } from './args.js';
test('stripDashArgs drops bare -- anywhere', () => {
  assert.deepEqual(stripDashArgs(['init', '--', 'lite']), ['init', 'lite']);
  assert.deepEqual(stripDashArgs(['--', 'init', 'lite']), ['init', 'lite']);
  assert.deepEqual(stripDashArgs(['--', 'init', '--', 'lite', '--']), ['init', 'lite']);
  assert.deepEqual(stripDashArgs(['init', 'lite']), ['init', 'lite']);
});
