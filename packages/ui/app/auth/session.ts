/**
 * The visitor's session, read once when a page opens: `GET /get-session`,
 * whose `null` (or a 401) means nobody is signed in. Any other refusal
 * leaves it unknown: the call fails, so a page can tell the two apart.
 */
import { useAuth } from "./context";
import { useCall } from "./useCall";

/** The signed-in visitor's session, `null` when nobody is signed in. */
export function useSession() {
  const { api } = useAuth();
  return useCall(
    async (signal) => {
      const result = await api.get("/get-session", { signal });
      if (result.ok) return result.data ?? null;
      if (result.status === 401) return null;
      throw new Error(`get-session answered ${result.status}`);
    },
    { immediate: [] },
  );
}
