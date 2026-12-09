// Every field is declared, so the shape never changes.
class Session {
  user: string;
  token: string | undefined = undefined;
  expiresAt: number | undefined = undefined;

  constructor(user: string) {
    this.user = user;
  }

  // Update the fields the patch names, one by one.
  update(patch: Partial<Session>): void {
    if ("token" in patch) this.token = patch.token;
    if ("expiresAt" in patch) {
      this.expiresAt = patch.expiresAt;
    }
  }

  // Clear a field with undefined, not delete.
  signOut(): void {
    this.token = undefined;
    this.expiresAt = undefined;
  }
}

const session = new Session("ada");
session.update({ token: "t-1", expiresAt: 60_000 });
console.log(session.token, session.expiresAt);
session.signOut();
console.log(session.token, Object.keys(session));
