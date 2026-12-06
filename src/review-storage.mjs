import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, withDatabase } from './database.mjs';

export const reviewStore = 'private-household-review';
const key = 'market.sqlite';

export class SnapshotConflict extends Error {}

export async function withReviewSnapshot(store, callback, { initialize = false } = {}) {
  const snapshot = await store.getWithMetadata(key, { type: 'arrayBuffer', consistency: 'strong' });
  if (!snapshot && !initialize) throw new Error('Review database has not been initialized.');
  if (snapshot && (!snapshot.etag || !snapshot.data)) throw new Error('Review database snapshot is incomplete.');
  const directory = await mkdtemp(join(tmpdir(), 'market-review-'));
  const path = join(directory, key);
  try {
    if (snapshot) await writeFile(path, Buffer.from(snapshot.data), { mode: 0o600 });
    const connection = openDatabase(path);
    let result;
    let changed;
    try {
      result = await withDatabase(connection, callback);
      changed = connection.prepare('SELECT total_changes() AS count').get().count > 0;
    } finally {
      connection.close();
    }
    if (changed || !snapshot) {
      const guard = snapshot ? { onlyIfMatch: snapshot.etag } : { onlyIfNew: true };
      const { modified } = await store.set(key, await readFile(path), guard);
      if (!modified) throw new SnapshotConflict('The review database changed. Try again.');
    }
    return result;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
