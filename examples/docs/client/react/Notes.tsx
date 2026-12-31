import { useApiMutation, useApiSuspense } from "./api";

export function Notes() {
  const { data: notes } = useApiSuspense("/notes");
  const change = useApiMutation("PATCH /notes/:id");

  return (
    <ul>
      {notes.map((note) => (
        <li key={note.id}>
          <label>
            <input
              type="checkbox"
              checked={note.done}
              disabled={change.isPending}
              onChange={() =>
                change.mutate({
                  params: { id: note.id },
                  body: { done: !note.done },
                })
              }
            />
            {note.title}
          </label>
        </li>
      ))}
    </ul>
  );
}
