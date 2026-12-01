FROM node:24.22.3-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY src/ src/
COPY js/finishes.js js/finishes.d.ts js/
RUN npm run build
COPY tools/mariadb-import/package.json tools/mariadb-import/package-lock.json tools/mariadb-import/
RUN npm ci --prefix tools/mariadb-import --omit=dev --no-audit --no-fund
COPY tools/mariadb-import/*.cjs tools/mariadb-import/

FROM node:24.22.3-slim
WORKDIR /app
COPY --from=build /app/dist/core/ dist/core/
COPY --from=build /app/tools/mariadb-import/ tools/mariadb-import/
USER node
ENTRYPOINT ["node", "tools/mariadb-import/cli.cjs"]
