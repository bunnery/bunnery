const url = "http://localhost:3000/report";

// Five people ask at the same moment, each a different request.
async function burst(headers: Record<string, string> = {}) {
  const answers = await Promise.all(
    Array.from({ length: 5 }, () => fetch(url, { headers })),
  );
  const runs = await Promise.all(
    answers.map(async (answer) => {
      const { run } = (await answer.json()) as { run: number };
      return run;
    }),
  );
  return runs.join(", ");
}

console.log(`Five at once: runs ${await burst()}`);
console.log(`Five more, later: runs ${await burst()}`);
console.log(`Five signed in: runs ${await burst({ cookie: "session=ada" })}`);
