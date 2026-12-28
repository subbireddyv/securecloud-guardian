FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS client
WORKDIR /srv
COPY --from=frontend package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY --from=frontend . .
COPY client.ts e2e-client.ts
COPY speed-page.ts e2e-speed.ts
COPY client.vite.config.ts e2e.vite.config.ts
RUN npx vite build --config e2e.vite.config.ts

FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts && install -d -o pwuser /state
COPY . .
COPY --from=client /client /client
COPY speed.html /client/
USER pwuser
CMD ["npm", "test"]
