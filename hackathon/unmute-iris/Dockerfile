# Container for hosting the reception tool. Not built or run in the sandbox (no Docker there).
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080
COPY package.json ./
COPY src ./src
COPY public ./public
EXPOSE 8080
USER node
CMD ["node", "src/server.js"]
