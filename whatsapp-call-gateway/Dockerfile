FROM node:22-bookworm-slim

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json server.ts ./
RUN npm run build

ENV NODE_ENV=production
EXPOSE 8080/tcp
EXPOSE 10000-20000/udp
CMD ["npm", "start"]
