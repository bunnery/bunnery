import { MongoBackend } from "@agendajs/mongo-backend";
import { Agenda } from "agenda";

interface Email {
  to: string;
}

// The app before the move: Agenda on MongoDB.
const agenda = new Agenda({
  backend: new MongoBackend({
    address: "mongodb://127.0.0.1/my-app",
  }),
  processEvery: "30 seconds",
});

agenda.define<Email>(
  "send email",
  async (job) => {
    console.log(`Sent to ${job.attrs.data.to}`);
  },
  { concurrency: 5 },
);

await agenda.start();

await agenda.every("1 hour", "send email", {
  to: "team@example.com",
});
await agenda.schedule("in 5 minutes", "send email", {
  to: "admin@example.com",
});
await agenda.now("send email", { to: "support@example.com" });

const draft = agenda.create("send email", {
  to: "ops@example.com",
});
draft.unique({ "data.to": "ops@example.com" });
draft.priority("high");
draft.schedule("in 10 minutes");
await draft.save();
