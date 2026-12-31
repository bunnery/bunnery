// Before: a timer in the web server's own process.
async function sendReport() {
  console.log("Report sent");
}

// Every hour, from whenever this process started. A restart
// starts the hour again, a crash skips it, and two servers
// send two reports.
setInterval(() => void sendReport(), 60 * 60_000);
