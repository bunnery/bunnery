// One browser: it keeps its own cookies, and sends the
// headers a page on the same origin sends.
import type { z } from "zod";

const base = "http://localhost:3000";

export function browser() {
  const jar = new Map<string, string>();
  return async function send(method: string, path: string, body?: object) {
    const cookie = [...jar]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-bun-security-csrf": "1",
        origin: base,
        cookie,
      },
      body: body && JSON.stringify(body),
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      if (value === "" || /max-age=0\b/i.test(line)) {
        jar.delete(name);
      } else jar.set(name, value);
    }
    const text = await response.text();
    return {
      status: response.status,
      /** The answer's JSON body, checked against `schema`. */
      json: <S extends z.ZodType>(schema: S): z.output<S> =>
        schema.parse(JSON.parse(text || "{}")),
    };
  };
}
