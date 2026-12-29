import type { z } from "zod";
import { jobs } from "./jobs";

// What a plugin brings: the job it handles, the schema
// its data must match, and what to do with that data.
export interface Plugin<TData> {
  name: string;
  schema: z.ZodType<TData>;
  run: (data: TData) => string;
}

// Defines the plugin's job by its name, and answers with
// a function that adds one. Both are typed by the schema.
export function usePlugin<TData>(plugin: Plugin<TData>) {
  const { name, schema, run } = plugin;
  jobs.defineByName(name, (job) => run(job.data), {
    attempts: 3,
    schema: { data: schema },
  });
  // The registry's queue, seen with this plugin's types.
  const registry = jobs.queue<TData, string>("jobs");
  return (data: TData) => registry.add(name, data);
}
