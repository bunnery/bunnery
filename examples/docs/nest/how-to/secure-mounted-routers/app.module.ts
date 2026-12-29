import type { BunRequest } from "@bunnery/common";
import { SecurityModule } from "@bunnery/nest/security";
import { Module } from "@nestjs/common";

@Module({
  imports: [
    SecurityModule.forRoot({
      policy: {
        internal: false,
        lists: [{ user: "u_mallory", action: "block" }],
        limits: [{ id: "per-user", limit: 3, window: "1m", key: "user" }],
      },
      // Who is calling: in your app, read from the session.
      identify: (req: BunRequest) => {
        const user = req.request.headers.get("x-user-id");
        return user === null ? undefined : { user };
      },
    }),
  ],
})
export class AppModule {}
