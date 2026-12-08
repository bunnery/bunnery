import { User } from "./src/api.arktype.gen";

const ada = { id: "1", email: "ada@example.com", age: 36 };
const typo = { id: "2", email: "not an email", age: 36 };

console.log(User.allows(ada));
console.log(User.allows(typo));
