FROM node:22-alpine

WORKDIR /app
COPY package.json server.mjs ./
COPY public ./public

USER node
EXPOSE 3000

CMD ["node", "server.mjs"]
