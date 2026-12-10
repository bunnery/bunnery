import { BunHttpAdapter } from "@bunnery/common";
import { createClient } from "@bunnery/client";
import { schemasFromZod } from "@bunnery/client/zod";
import { z } from "zod";

// A server that answers JSON or CSV. Its JSON has drifted: total is text now.
const reports = new BunHttpAdapter();
reports.get("/report", (req, res) => {
  if (req.accepts(["json", "csv"]) === "csv") {
    res.type("text/csv").send("id,total\nr1,3");
    return;
  }
  res.json({ id: "r1", total: "3" });
});

interface Routes {
  "GET /report": {
    responseMedia: {
      200: {
        "application/json": { id: string; total: number };
        "text/csv": string;
      };
    };
  };
}

// The 200's body for each media type it can arrive as.
const schemas = schemasFromZod<Routes>({
  "GET /report": {
    responseMedia: {
      200: {
        "application/json": z.object({ id: z.string(), total: z.number() }),
        "text/csv": z.string(),
      },
    },
  },
});

const api = createClient<Routes>({
  baseUrl: "http://localhost",
  schemas: () => Promise.resolve({ schemas }),
  fetch: (request) => reports.fetch(request),
});

const json = await api.get("/report", { accept: "application/json" });
if (json.ok) console.log("JSON total:", json.data.total);
const csv = await api.get("/report", { accept: "text/csv" });
if (csv.ok) console.log("CSV:", csv.data.split("\n")[1]);
