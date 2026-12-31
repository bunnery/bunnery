import { describeContract } from "@bunnery/contract";
import { expect, test } from "bun:test";
import { resize } from "./contracts";

test("the resize contract", () => {
  const { entries } = describeContract(resize);
  const parts = entries.map((r) => `${r.side} ${r.part}`);
  expect(parts).toMatchSnapshot();
});
