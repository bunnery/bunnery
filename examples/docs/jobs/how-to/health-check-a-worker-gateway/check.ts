// What a load balancer's health check asks, every few seconds.
const health = await fetch("http://localhost:3000/jobs-gateway/healthz");
console.log(health.status, await health.text());
