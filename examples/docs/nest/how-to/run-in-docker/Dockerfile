FROM oven/bun:1-slim
WORKDIR /app

# Dependencies first, so Docker reuses this layer
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# Then your code, tsconfig.json included
COPY . .

ENV NODE_ENV=production
USER bun
EXPOSE 3000
CMD ["bun", "main.ts"]
