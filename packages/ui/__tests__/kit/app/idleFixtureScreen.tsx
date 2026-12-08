/** The screen behind the idle guard on the e2e's fixture page (`./idleFixture.tsx`). */
import { useState } from "react";
import { Button } from "../../../app/kit/components/Button";
import { Dialog } from "../../../app/kit/components/Dialog";
import { Field } from "../../../app/kit/components/Field";
import { TextInput } from "../../../app/kit/components/inputs";

/** The addresses the list shows. */
const BANNED = Array.from({ length: 40 }, (_, i) => `203.0.113.${i + 7}`);

/** The screen behind the guard. */
export function Bans() {
  window.__idle.renders += 1;
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  return (
    <div className="app">
      <header className="app-header">
        <a
          className="app-brand"
          href="/bans"
        >
          Security
        </a>
        <nav
          aria-label="Sections"
          className="fixture-nav"
        >
          <a
            href="/bans"
            aria-current="page"
          >
            Bans
          </a>
        </nav>
      </header>
      <main
        className="app-main"
        id="main"
      >
        <div className="screen">
          <h1 className="screen-title">Bans</h1>
          <form
            className="fixture-form"
            onSubmit={(event) => event.preventDefault()}
          >
            <Field label="Reason">
              <TextInput
                placeholder="Credential stuffing from one network"
                value={reason}
                onChange={setReason}
                data-testid="reason"
              />
            </Field>
            <Button
              onClick={() => setOpen(true)}
              data-testid="open-details"
            >
              Open the details
            </Button>
          </form>
          <ul
            className="fixture-list"
            data-testid="list"
          >
            {BANNED.map((address) => (
              <li key={address}>{address} is banned</li>
            ))}
          </ul>
        </div>
      </main>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Ban details"
      >
        <Field label="Note">
          <TextInput
            placeholder="Seen again after the last ban"
            value={note}
            onChange={setNote}
            data-testid="note"
          />
        </Field>
      </Dialog>
    </div>
  );
}
