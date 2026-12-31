import { DETECTOR_PRESETS, PRESETS } from "@bunnery/security";

// How each preset ships: on, or recording only.
function ships(mode?: string) {
  return mode === "dryRun" ? "dry run" : "on";
}

for (const [id, preset] of Object.entries(PRESETS)) {
  const { rule } = preset;
  // A sensitive endpoint's preset counts on its routes.
  const { profile } = rule;
  const on = profile ? ` (${profile} routes)` : "";
  // Every preset's window is written as text, such as "1m".
  const span = typeof rule.window === "string" ? rule.window : "";
  const what =
    preset.kind === "limit"
      ? `${preset.rule.limit} a ${span}`
      : `${preset.rule.threshold} in ${span}`;
  console.log(`${id}: ${what}, ${ships(rule.mode)}${on}`);
}

const detectors = Object.entries(DETECTOR_PRESETS);
for (const [id, preset] of detectors) {
  console.log(`${id}: a detector, ${ships(preset.mode)}`);
}
