import assert from 'node:assert/strict';
import test from 'node:test';
import { createInvite, authenticate } from '../src/accounts.mjs';
import { SnapshotConflict, withReviewSnapshot } from '../src/review-storage.mjs';

test('review snapshots persist invites and accept only one concurrent redemption', async () => {
  let data;
  let version = 0;
  const store = {
    getWithMetadata: async () => data ? { data, etag: String(version) } : null,
    set: async (key, next, condition) => {
      assert.equal(key, 'market.sqlite');
      const modified = data ? condition.onlyIfMatch === String(version) : condition.onlyIfNew === true;
      if (modified) {
        data = next;
        version++;
      }
      return { modified };
    },
  };
  await assert.rejects(withReviewSnapshot(store, createInvite), /not been initialized/);
  const invite = await withReviewSnapshot(store, createInvite, { initialize: true });
  const register = email => withReviewSnapshot(store, () => authenticate(
    { headers: {} }, { setHeader() {} }, { email, password: 'synthetic-review-password', invite }, true,
  ));
  const results = await Promise.allSettled([register('first@example.test'), register('second@example.test')]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.ok(results.find(result => result.status === 'rejected').reason instanceof SnapshotConflict);
  await assert.rejects(register('third@example.test'), /invitation cannot be used/);
});
