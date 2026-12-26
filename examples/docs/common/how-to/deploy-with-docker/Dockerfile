FROM oven/bun:1 AS install
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1
WORKDIR /app
COPY --from=install /app/node_modules node_modules
COPY package.json server.ts ./
ENV NODE_ENV=production
USER bun
EXPOSE 3000
CMD ["bun", "server.ts"]
