FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
COPY data/geonames ./data/geonames
RUN install -d -o node -g node -m 0700 /var/lib/mariselas-market
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    MARKET_DB=/var/lib/mariselas-market/market.sqlite \
    WALMART_CATALOG_PATH=/var/lib/mariselas-market/walmart-catalog.sqlite \
    MARKET_REQUIRE_ACCOUNT=true \
    MARKET_SECURE_COOKIES=true
USER node
EXPOSE 3000
HEALTHCHECK --interval=20s --timeout=4s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/account').then(r=>{if(!r.ok)process.exitCode=1}).catch(()=>{process.exitCode=1})"]
CMD ["node", "src/server.mjs"]
