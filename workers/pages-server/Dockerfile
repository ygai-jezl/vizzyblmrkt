# The pages server: Node and this folder, with no added packages.
# Node is named exactly, with its digest, because the image is built again only when this folder
# changes (infra/sites-hosting/plan.mjs): moving this line to a newer one is how the server gets
# Node's and Debian's security updates.
FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY src ./src
USER node
CMD ["node", "src/index.mjs"]
