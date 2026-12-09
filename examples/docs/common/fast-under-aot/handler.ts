// A fetch handler written for a compiled build.
const state = { status: 200, type: "text/plain" };

async function handle(request: Request): Promise<Response> {
  // Convert Bun's string once, where it is read.
  const url = String(request.url);
  const path = url.slice(url.indexOf("/", 8));
  // Await, rather than chain .then().
  const text = `you asked for ${path}`;
  const body = await Promise.resolve(text);
  // Hand Response a fresh init, not an object you keep.
  return new Response(body, {
    status: state.status,
    headers: { "content-type": state.type },
  });
}

const request = new Request("http://localhost/orders/42");
const response = await handle(request);
console.log(response.status, await response.text());
