FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS base
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM base AS check
RUN npm ci --ignore-scripts
COPY . .
USER node
CMD ["npm", "run", "check"]

FROM base AS run
COPY src ./src
USER node
CMD ["node", "src/server.ts"]
