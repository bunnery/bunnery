FROM oven/bun:1
WORKDIR /app

# The processor's packages, @bunnery/jobs among them.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY processors.ts ./
