import { useState } from "react"; import { hydrateRoot } from "react-dom/client";
function Try() { const [n, set] = useState(0); return <button type="button" onClick={() => set(n + 1)}>{n < 3 ? "200 OK" : "429 Too Many Requests"}</button>; }
hydrateRoot(document.querySelector("#try")!, <Try />);
