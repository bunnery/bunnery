/**
 * The live gate (#963, `app/security/live/gate.ts`): across the streams the
 * provider opens one after another, a replayed message is applied once, a
 * topic new to a resumed stream replays nothing from before it was asked
 * for, and a `gap` marks everything as read afresh.
 */
import type {
  LiveMarks,
  LiveMessageData,
} from "../../../app/security/live/gate";
import { describe, expect, it } from "bun:test";
import { keepMarks, liveGate } from "../../../app/security/live/gate";

/** A hub message on `topic` at `seq` (epoch `e1` unless given). */
function at(topic: string, seq: number, epoch = "e1") {
  return { topic, epoch, seq };
}

/** A gate over `marks` and what it applied, as `topic@seq`. */
function gated(marks: LiveMarks, topics: string[], resumed: boolean) {
  const applied: string[] = [];
  const gate = liveGate(marks, topics, resumed);
  const offer = (data: LiveMessageData) =>
    gate.message(data, () => {
      const { topic, seq } = data as { topic?: string; seq?: number };
      applied.push(
        seq === undefined ? `${topic ?? "bare"}` : `${topic}@${seq}`,
      );
    });
  return { gate, applied, offer };
}

const HELD = ["bans:global", "policy:global"];
const MORE = [...HELD, "events:global"];

describe("the live gate", () => {
  it("a fresh stream applies what comes, and marks each topic", () => {
    const marks: LiveMarks = new Map();
    const { gate, applied, offer } = gated(marks, HELD, false);
    offer(at("bans:global", 3));
    offer({ topic: "bans:global" });
    offer(at("policy:global", 4));
    gate.subscribed({ ...at("", 4), topics: HELD });
    // A message with no place (an `overview`, say) is applied as it comes.
    expect(applied).toEqual([
      "bans:global@3",
      "bans:global",
      "policy:global@4",
    ]);
    expect([...marks.entries()]).toEqual([
      ["bans:global", { epoch: "e1", seq: 3 }],
      ["policy:global", { epoch: "e1", seq: 4 }],
    ]);
    expect(gate.subscribedAt()).toBe("e1:4");
  });

  it("resumed: a held topic's replay past its mark is applied once; one at or before it is not", () => {
    const marks: LiveMarks = new Map([
      ["bans:global", { epoch: "e1", seq: 7 }],
      ["policy:global", { epoch: "e1", seq: 5 }],
    ]);
    const { gate, applied, offer } = gated(marks, HELD, true);
    gate.subscribed({ ...at("", 9), topics: HELD });
    offer(at("bans:global", 6));
    offer(at("bans:global", 7));
    offer(at("policy:global", 8));
    offer(at("bans:global", 9));
    offer(at("bans:global", 9));
    offer(at("bans:global", 10));
    expect(applied).toEqual([
      "policy:global@8",
      "bans:global@9",
      "bans:global@10",
    ]);
  });

  it("resumed: a topic new to the stream waits for subscribed, then drops what predates it", () => {
    const marks: LiveMarks = new Map([
      ["bans:global", { epoch: "e1", seq: 5 }],
      ["policy:global", { epoch: "e1", seq: 5 }],
    ]);
    keepMarks(marks, MORE);
    const { gate, applied, offer } = gated(marks, MORE, true);
    // The replay, before `subscribed` (the hub queues it first).
    offer(at("events:global", 6));
    offer(at("bans:global", 7));
    offer(at("events:global", 8));
    expect(applied).toEqual(["bans:global@7"]);
    gate.subscribed({ ...at("", 8), topics: MORE });
    // The events replayed (6, 8) predate the screen that asked: dropped.
    expect(applied).toEqual(["bans:global@7"]);
    offer(at("events:global", 9));
    expect(applied).toEqual(["bans:global@7", "events:global@9"]);
  });

  it("resumed: a replay of a new topic arriving after subscribed is dropped too", () => {
    const marks: LiveMarks = new Map([
      ["bans:global", { epoch: "e1", seq: 5 }],
    ]);
    const { gate, applied, offer } = gated(
      marks,
      ["bans:global", "events:global"],
      true,
    );
    gate.subscribed({ ...at("", 8), topics: ["bans:global", "events:global"] });
    offer(at("events:global", 6));
    offer(at("bans:global", 7));
    offer(at("events:global", 9));
    expect(applied).toEqual(["bans:global@7", "events:global@9"]);
  });

  it("a gap marks every topic at it: anything older is not applied", () => {
    const marks: LiveMarks = new Map([
      ["bans:global", { epoch: "e1", seq: 2 }],
    ]);
    const { gate, applied, offer } = gated(marks, MORE, true);
    offer(at("events:global", 3));
    gate.gap({ reason: "resume", ...at("", 20, "e2") });
    offer(at("bans:global", 21, "e2"));
    offer(at("bans:global", 19, "e2"));
    expect(applied).toEqual(["bans:global@21"]);
    expect(marks.get("events:global")).toEqual({ epoch: "e2", seq: 20 });
    expect(gate.subscribedAt()).toBe("e2:20");
  });

  it("another epoch (the hub restarted) is a new topic, not a replay", () => {
    const marks: LiveMarks = new Map([
      ["bans:global", { epoch: "e1", seq: 50 }],
    ]);
    const { gate, applied, offer } = gated(marks, ["bans:global"], true);
    gate.subscribed({ ...at("", 2, "e2"), topics: ["bans:global"] });
    offer(at("bans:global", 3, "e2"));
    expect(applied).toEqual(["bans:global@3"]);
  });

  it("a topic dropped and asked for again starts afresh", () => {
    const marks: LiveMarks = new Map([
      ["bans:global", { epoch: "e1", seq: 4 }],
      ["events:global", { epoch: "e1", seq: 4 }],
    ]);
    keepMarks(marks, HELD);
    expect([...marks.keys()]).toEqual(["bans:global"]);
    keepMarks(marks, MORE);
    const { gate, applied, offer } = gated(marks, MORE, true);
    gate.subscribed({ ...at("", 9), topics: MORE });
    // Published while no stream asked for it: the screen reads it fresh.
    offer(at("events:global", 6));
    expect(applied).toEqual([]);
  });

  it("negative control: without the marks, a replay would be applied twice", () => {
    const marks: LiveMarks = new Map();
    const first = gated(marks, HELD, false);
    first.offer(at("bans:global", 7));
    marks.clear();
    const second = gated(marks, HELD, false);
    second.offer(at("bans:global", 7));
    expect([...first.applied, ...second.applied]).toEqual([
      "bans:global@7",
      "bans:global@7",
    ]);
  });
});
