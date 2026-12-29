import { expect, test } from "bun:test";
import {
  fetchTarget,
  paced,
  pathScan,
  PROBE_PATHS,
  runAttack,
  spoofedCrawler,
} from "@bunnery/security/testing";
import type { Attack } from "@bunnery/security/testing";
import { makeApp } from "./app";

// Runs an attack on a fresh app, on a clock of its own:
// a minute of requests takes a moment.
async function attack(attack: Attack, defences = true) {
  let time = Date.UTC(2026, 0, 5, 9);
  const now = () => time;
  const app = await makeApp({ now, defences });
  return runAttack(attack, fetchTarget(app), {
    advance: (ms) => {
      time += ms;
    },
    settle: () => Bun.sleep(0),
  });
}

// The well-known probes, then 150 missing pages, 20 a second.
const scan = paced(pathScan({ count: 150 }), 50);
const probes = PROBE_PATHS.length + 150;

test("a path scan is refused from its first probe", async () => {
  const result = await attack(scan);
  expect(result.firstRefused).toBe(0);
  expect(result.refused).toBe(probes);
  // How each was refused: a problem code and a count.
  expect(result.codes).toEqual({ not_found: 4, banned: 156 });
});

test("without the defences, every probe is answered", async () => {
  const result = await attack(scan, false);
  expect(result.refused).toBe(0);
});

test("a fake Googlebot is refused", async () => {
  const crawler = spoofedCrawler({ paths: ["/"] });
  const result = await attack(crawler);
  expect(result.byStatus).toEqual({ "403": 1 });
});
