import { BunHttpAdapter } from "@bunnery/common";

const app = new BunHttpAdapter();

app.get("/videos/:name", async (req, res) => {
  await res.sendFile(req.params.name, {
    root: "videos",
    // Answer Range requests with 206 (the default).
    acceptRanges: true,
    // A video file never changes under its name: let
    // browsers and CDNs keep it for a year.
    maxAge: "365d",
    immutable: true,
  });
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
