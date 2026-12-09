import { BunRouter } from "@bunnery/common";

export const paths = new BunRouter();

// req.params is { owner: string; path: string[] }
paths.get("/files/:owner/*path", (req, res) => {
  res.json({ owner: req.params.owner, parts: req.params.path });
});

// req.params is { lang?: string }
paths.get("/help{/:lang}", (req, res) => {
  res.send(`Help in ${req.params.lang ?? "en"}`);
});
