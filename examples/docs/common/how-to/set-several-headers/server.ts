import { BunHttpAdapter } from "@bunnery/common";

export const app = new BunHttpAdapter();

// One call for every header the page needs.
app.get("/report", (_req, res) => {
  res.set({
    "Content-Type": "html", // completed: text/html; charset=utf-8
    "Cache-Control": "private, max-age=60",
    "X-Report-Id": "42",
    Link: ["</app.css>; rel=preload", "</app.js>; rel=preload"],
  });
  res.send("<h1>December</h1>");
});

// header() is the same method under Express's other name.
app.get("/export", (_req, res) => {
  res.header({
    "Content-Disposition": 'attachment; filename="december.csv"',
    "Content-Type": "csv",
  });
  res.send("day,loaves\n1,40\n");
});

// Content-Type takes one value: a list is refused.
app.get("/wrong", (_req, res) => {
  try {
    res.set("Content-Type", ["text/html", "text/plain"]);
  } catch (error) {
    if (error instanceof TypeError) {
      return res.status(500).send(error.message);
    }
    throw error;
  }
  res.send("never sent");
});
