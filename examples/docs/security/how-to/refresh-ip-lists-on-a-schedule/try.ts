const response = await fetch("http://localhost:3000/login", {
  method: "POST",
  // An exit's address, as the proxy in front reports it.
  headers: { "X-Forwarded-For": "192.0.2.7" },
});
console.log(`Login from 192.0.2.7: ${response.status}`);
