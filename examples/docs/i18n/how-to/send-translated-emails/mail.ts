import { i18n } from "./i18n";
import { MAIL } from "./messages";

/** Stands in for your mailer: prints what it would send. */
function send(to: string, subject: string, body: string): void {
  console.log(`to ${to}\n  ${subject}\n  ${body}`);
}

const customers = [
  { email: "ada@example.com", name: "Ada", locale: "fr" },
  { email: "grace@example.com", name: "Grace", locale: "de" },
];

for (const customer of customers) {
  // Waits until the language's file is read and its missing messages are
  // translated, or given up on, so the text is final.
  await i18n.ready(customer.locale, { catalogues: [MAIL], timeoutMs: 5000 });
  const { t } = i18n.forLocale(customer.locale);
  send(
    customer.email,
    t(MAIL.subject, { order: "A-1042" }),
    t(MAIL.body, { name: customer.name, count: 2 }),
  );
}
i18n.close();
