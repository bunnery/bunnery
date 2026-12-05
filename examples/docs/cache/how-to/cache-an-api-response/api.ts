// Stands in for another company's weather API.
const server = Bun.serve({
  port: 3000,
  fetch(request) {
    const { searchParams } = new URL(request.url);
    const city = searchParams.get("city");
    return Response.json({ city, temperature: 31 });
  },
});

console.log(`Listening on ${server.url}`);
