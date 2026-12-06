export { market as default } from '../market-handler.mjs';

export const config = {
  path: '/api/*',
  rateLimit: { windowLimit: 100, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
