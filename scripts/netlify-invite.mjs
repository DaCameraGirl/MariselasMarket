import { getStore } from '@netlify/blobs';
import { createInvite } from '../src/accounts.mjs';
import { reviewStore, withReviewSnapshot } from '../src/review-storage.mjs';

const siteID = process.argv[2];
const token = process.env.NETLIFY_AUTH_TOKEN;
if (!siteID || !token) throw new Error('Provide the review site ID and set NETLIFY_AUTH_TOKEN in the environment.');

const store = getStore({ name: reviewStore, siteID, token });
console.log(await withReviewSnapshot(store, createInvite, { initialize: true }));
