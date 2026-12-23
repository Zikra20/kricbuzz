FROM node:22-slim AS web
WORKDIR /app
COPY client/package*.json client/
RUN npm ci --prefix client
COPY client client
COPY shared shared
COPY package.json .
RUN npm run build --prefix client

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY server/package*.json server/
RUN npm ci --omit=dev --prefix server
COPY server/src server/src
COPY shared shared
COPY package.json .
COPY --from=web /app/client/dist client/dist
EXPOSE 4000
CMD ["node", "server/src/index.js"]
