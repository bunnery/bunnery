import { checkMessages } from "@bunnery/ui/jobs/browser";
import { messages } from "./messages";

// Every problem the server would refuse at start, one sentence each.
console.log(checkMessages(messages));
