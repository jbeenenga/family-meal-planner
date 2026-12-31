# syntax=docker/dockerfile:1
# Per Digest festgelegt; Dependabot hebt ihn an
# Web und TypeScript werden auf der Architektur des Baurechners gebaut: das Ergebnis ist überall gleich,
# und unter Emulation (ARM auf x86) wäre es sehr langsam
FROM --platform=$BUILDPLATFORM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# Ohne Installationsskripte: zum Bauen wird das native better-sqlite3 nicht gebraucht
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY schema ./schema
COPY web ./web
RUN npm run build

# Laufzeit-Abhängigkeiten für die Zielarchitektur; Compiler, falls better-sqlite3 selbst gebaut werden muss
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev

FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
ENV NODE_ENV=production PORT=3000 DATABASE_PATH=/data/wochenplaner.db TZ=Europe/Berlin
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/dist ./dist/web/dist
COPY schema ./dist/schema
COPY beispielplan.json ./dist/beispielplan.json
COPY package.json ./
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/src/server/index.js"]
