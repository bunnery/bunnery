/** Someone who may look at the jobs, or change them. */
export interface User {
  name: string;
  role: "admin" | "viewer";
}
