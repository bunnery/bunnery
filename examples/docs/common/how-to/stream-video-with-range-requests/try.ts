const url = "http://localhost:3000/videos/clip.mp4";

type Sent = Record<string, string>;

async function ask(label: string, headers: Sent = {}) {
  const answer = await fetch(url, { headers });
  const size = (await answer.arrayBuffer()).byteLength;
  const range = answer.headers.get("content-range") ?? "-";
  const { status } = answer;
  const text = `${status}, ${size} bytes, ${range}`;
  console.log(`${label}: ${text}`);
  return answer;
}

// The whole file, as a download asks for it.
const whole = await ask("whole");
for (const name of ["accept-ranges", "cache-control"]) {
  console.log(`  ${name}: ${whole.headers.get(name)}`);
}
// The first kilobyte: what a player asks for first.
await ask("start", { range: "bytes=0-1023" });
// A seek near the end.
await ask("seek", { range: "bytes=900000-" });
// Past the end of the file.
await ask("too far", { range: "bytes=5000000-" });

// A range, if the file is still the one the player had.
const etag = whole.headers.get("etag") ?? "";
const range = "bytes=0-9";
await ask("same file", { range, "if-range": etag });
await ask("changed", { range, "if-range": '"v1"' });
