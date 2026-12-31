const site = "http://localhost:3000";

// Reads an answer as it arrives: when its first bytes came, and the whole.
async function get(path: string) {
  const started = performance.now();
  const answer = await fetch(`${site}${path}`);
  const pieces = answer.body?.pipeThrough(new TextDecoderStream()).getReader();
  let first = 0;
  let text = "";
  for (
    let piece = await pieces?.read();
    piece?.done === false;
    piece = await pieces?.read()
  ) {
    if (first === 0) first = performance.now() - started;
    text += piece.value;
  }
  const total = performance.now() - started;
  const arrived = first < total / 2 ? "first bytes early" : "all at once";
  const head = text.slice(0, 20).split("\n")[0];
  const cache = answer.headers.get("x-cache");
  console.log(
    `${path}: ${cache}, ${text.length} bytes, ${arrived}, starts "${head}"`,
  );
}

await get("/report");
await get("/report");
await get("/export");
await get("/export");
await get("/live");
await get("/live");
