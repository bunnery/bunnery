import { api } from "./control";

const result = await api.verifyAudit();
console.log(`Entries checked: ${result.checked}`);
console.log(`Intact: ${result.ok}`);
for (const problem of result.problems) {
  console.log(`Entry ${problem.n}: ${problem.reason}`);
}
