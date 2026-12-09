/** Sixteen named entries, looked up by a name known only at run time. */
export interface Entry {
  n: number;
  label: string;
}
export const NAMES: string[] = [];
for (let k = 0; k < 16; k++) NAMES.push(`name-${k}`);
export function entry(k: number): Entry {
  return { n: k, label: `label-${k}` };
}
