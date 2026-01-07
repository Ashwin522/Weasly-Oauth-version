FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --production

COPY server.mjs ./

EXPOSE 4100
CMD ["node", "server.mjs"]
