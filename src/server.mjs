import { createServer } from 'node:http';
import { handleRequest, requirePrivateHosting } from './request.mjs';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const expectedOrigin = process.env.MARKET_ORIGIN;
const loopback = ['127.0.0.1', 'localhost', '::1'].includes(host);
if (!loopback || process.env.MARKET_SECURE_COOKIES === 'true') requirePrivateHosting(expectedOrigin);

const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) =>
  handleRequest(req, res, { expectedOrigin, port: server.address().port }));
server.listen(port, host, () => console.log("Marisela's Market is running at http://" + host + ':' + server.address().port));
for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => server.close());
