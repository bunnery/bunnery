import { defineTransport } from "@bunnery/contract";
import * as yup from "yup";

const signups = defineTransport({
  name: "signups",
  inbound: { parts: ["data"] },
});

// Names already taken. A real app asks its database.
const taken = new Set(["ada", "grace"]);
async function isFree(name: string | undefined) {
  await Bun.sleep(5);
  return name === undefined || !taken.has(name);
}

export const signUp = signups.contract({
  inbound: {
    data: yup.object({
      name: yup
        .string()
        .required()
        .min(3)
        .test("free", "This name is taken", isFree),
      email: yup.string().required().email(),
    }),
  },
});
