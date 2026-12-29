import { useApi } from "./queries";

export function Menu() {
  const loaves = useApi("/api/loaves");
  if (!loaves.data) return <p>Loading</p>;
  return (
    <ul>
      {loaves.data.map((loaf) => (
        <li key={loaf.name}>
          {loaf.name}: {loaf.price}
        </li>
      ))}
    </ul>
  );
}
