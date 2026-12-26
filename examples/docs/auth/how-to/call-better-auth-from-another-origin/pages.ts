// Your pages, on their own address.
const API = "http://localhost:3000";

const page = `<!doctype html>
<title>My app</title>
<button id="go">Sign in as Ada</button>
<pre id="out"></pre>
<script type="module">
  const call = (path, body) =>
    fetch("${API}" + path, {
      method: body ? "POST" : "GET",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: body && JSON.stringify(body),
    });
  document.querySelector("#go").onclick = async () => {
    await call("/api/auth/sign-in/email", {
      email: "ada@example.com",
      password: "correct horse battery staple",
    });
    const me = await call("/me");
    out.textContent = await me.text();
  };
</script>`;

const server = Bun.serve({
  port: 4000,
  fetch: () =>
    new Response(page, {
      headers: { "content-type": "text/html" },
    }),
});
console.log(`Pages on ${server.url}`);
