FROM node:24.22.3-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src/ src/
COPY js/finishes.js js/finishes.d.ts js/
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24.22.3-slim
WORKDIR /app
ENV NODE_ENV=production DARTSCORATOR_CORE_HOST=0.0.0.0 \
    DARTSCORATOR_DB_PATH=/var/lib/dartscorator/dartscorator.db
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules/ node_modules/
COPY --from=build /app/dist/core/ dist/core/
COPY VERSION ./
RUN install -d -o node -g node -m 0700 /var/lib/dartscorator
USER node
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=2s --start-period=5s CMD ["node", "-e", "fetch('http://127.0.0.1:' + Number(process.env.DARTSCORATOR_CORE_PORT || 3000) + '/api/health').then(r => { if (!r.ok) process.exitCode = 1 }).catch(() => { process.exitCode = 1 })"]
CMD ["node", "dist/core/src/server/main.js"]
