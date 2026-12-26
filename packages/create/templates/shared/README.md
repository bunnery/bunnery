# {{name}}

A Bun app built on bunnery {{version}}. It started as `bun create bunnery`'s
hello-world API: every route is validated and declares its answers, the
typed client is generated from the app itself, and the tests run every
route without opening a port.

## Requirements

Bun 1.5.0 or later (`bun upgrade`).

## Getting started

```bash
cp .env.example .env    # then fill in what your machine needs; every key is described there
bun run dev             # restarts on every save
```

Then open http://127.0.0.1:3000/hello/you, or:

```bash
curl http://127.0.0.1:3000/health
```

## Stopping

{{stopping}}

## Scripts

| Script | What it does |
| --- | --- |
{{scripts}}

## What is in it

{{packages}}

## Where things are

{{layout}}

## Settings

The app reads its settings once, at start, in `src/env.ts`, and refuses to
start when one is wrong, naming the key. `.env.example` describes every key:
what reads it, whether it is required, its values and an example. Bun loads
`.env` by itself; never commit it.

## The typed client

`src/client/api.gen.ts` is generated from the app's routes by
`bun run gen:client`. Run it after changing a route, and commit the result;
`bun run check:client` fails while it is stale, so put it in CI beside the
tests. `src/client/index.ts` makes a client from it:

```ts
import { createApi } from "./src/client";

const api = createApi("http://127.0.0.1:3000");
const hello = await api.get("/hello/:name", { params: { name: "Ada" } });
if (hello.ok) console.log(hello.data.message);
```

## Adding a package later

Each bunnery package has its guide at https://bunnery.kingsleyweb.net/. To
see how `bun create bunnery` wires one in, make a second app with it in a
scratch folder and compare: `{{create}} scratch-app --with jobs`.
