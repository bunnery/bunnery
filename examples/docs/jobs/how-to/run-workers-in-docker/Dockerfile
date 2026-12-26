FROM oven/bun:1
WORKDIR /app

# Install first, so a code change reuses this layer.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY worker.ts ./

# Where the SQLite file lives: mount a volume here.
RUN mkdir -p /data && chown bun:bun /data
USER bun

# The exec form: Bun itself gets docker stop's SIGTERM.
CMD ["bun", "worker.ts"]
