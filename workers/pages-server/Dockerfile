# The pages server: Node and this folder, with no added packages.
FROM node:24-trixie-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY src ./src
USER node
CMD ["node", "src/index.mjs"]
