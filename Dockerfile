FROM node:22-bookworm

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

RUN npx playwright install --with-deps chromium

COPY . .

RUN npm run build

ENV NODE_ENV=production
ENV PORT=4317

EXPOSE 4317

CMD ["node", "server/index.js"]
