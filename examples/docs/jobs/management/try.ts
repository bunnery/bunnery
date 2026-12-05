const url = "http://localhost:3000/admin/jobs/queues/jobs";

const refused = await fetch(url);
console.log(`Without the header: ${refused.status}`);

const answer = await fetch(url, {
  headers: { authorization: "Bearer let-me-in" },
});
const queue = (await answer.json()) as { counts: object };
console.log(`With the header: ${answer.status}`);
console.log(queue.counts);
