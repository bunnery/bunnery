// Stands in for an e-mail service while you try the app.
// It prints each message and keeps the last in mail.txt.
export async function sendMail(to: string, text: string) {
  console.log(`To ${to}: ${text}`);
  await Bun.write("mail.txt", text);
}
