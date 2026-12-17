import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from './functions/api/collab-turns.js';

test('a missing D1 binding or rejected D1 read is not a successful empty turn feed', async () => {
  for (const DB of [
    undefined,
    { prepare() { throw new Error('D1_ERROR: daily rows read limit exceeded'); } },
  ]) {
    const request = new Request('https://aanah.fyi/api/collab-turns?for=ttat&since=1234');
    const response = await onRequest({ request, env: { COLLAB_ENABLED: '1', DB } });
    const data = await response.json();
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(data.error, /차례를 확인하지 못했어요/);
    assert.equal(data.turns, undefined);
    assert.equal(data.unchanged, undefined);
  }
});
