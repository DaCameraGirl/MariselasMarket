import { Readable } from 'node:stream';
import { getStore } from '@netlify/blobs';
import { handleRequest, requirePrivateHosting } from '../src/request.mjs';
import { reviewStore, SnapshotConflict, withReviewSnapshot } from '../src/review-storage.mjs';

const expectedOrigin = process.env.MARKET_ORIGIN;
requirePrivateHosting(expectedOrigin);

export async function market(request, context) {
  const url = new URL(request.url);
  if (url.origin !== expectedOrigin || !url.pathname.startsWith('/api/')) {
    return new Response(null, { status: 404 });
  }
  const req = Object.assign(request.body ? Readable.fromWeb(request.body) : Readable.from([]), {
    method: request.method,
    url: url.pathname + url.search,
    headers: Object.fromEntries(request.headers),
    socket: { remoteAddress: context.ip },
  });
  const headers = new Headers();
  let response;
  const res = {
    setHeader(name, value) { headers.set(name, value); },
    writeHead(status, fields) {
      this.status = status;
      for (const [name, value] of Object.entries(fields)) headers.set(name, value);
    },
    end(body) { response = new Response(body, { status: this.status, headers }); },
  };
  try {
    await withReviewSnapshot(getStore(reviewStore), () => handleRequest(req, res, { expectedOrigin }));
    return response;
  } catch (error) {
    const conflict = error instanceof SnapshotConflict;
    if (!conflict) console.error('Review API storage failed', error.name, error.code ?? '');
    return Response.json({ error: conflict ? 'The household changed. Reload or try again.' : 'Service unavailable. Try again shortly.' },
      { status: conflict ? 409 : 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
