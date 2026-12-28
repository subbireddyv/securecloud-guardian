FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS check
WORKDIR /srv
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
CMD ["npm", "run", "check"]

# The same crypto tests in real Chromium. The image must match the playwright version.
FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199 AS browser-check
WORKDIR /srv
COPY --from=check --chown=pwuser /srv ./
# Vitest writes a temporary file next to its config.
RUN chown pwuser /srv
USER pwuser
CMD ["npm", "run", "check:browser"]

FROM check AS build
RUN npm run build

# The demo for GitHub Pages. It is never part of the real website.
FROM check AS demo-build
# GitHub Pages shows 404.html for every address without a file, such as /files.
RUN npm run build:demo && cp dist-demo/index.html dist-demo/404.html
COPY --from=project LICENSE THIRD_PARTY_LICENSES dist-demo/
RUN cp src/fonts/geist-LICENSE.txt dist-demo/

FROM scratch AS demo-files
COPY --from=demo-build /srv/dist-demo /

FROM nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS demo
COPY nginx.demo.conf /etc/nginx/nginx.conf
COPY --from=demo-files / /usr/share/nginx/html/securecloud-guardian
USER nginx

FROM nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS run
COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=build /srv/dist /usr/share/nginx/html
USER nginx
