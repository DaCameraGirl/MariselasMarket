export { market as default } from '../market-handler.mjs';

export const config = {
  path: ['/api/account/login', '/api/account/register', '/api/family/delete-account'],
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
