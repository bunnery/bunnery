/** The parts of an OpenAPI document this script reads. */
interface Operation {
  summary: string;
  requestBody?: {
    content: {
      "application/json": { schema: { required: string[] } };
    };
  };
}
interface OpenApi {
  info: { title: string };
  paths: Record<string, Record<string, Operation>>;
}

const url = "http://127.0.0.1:3000/docs/openapi.json";
const document = (await (await fetch(url)).json()) as OpenApi;

console.log(document.info.title);
for (const [path, item] of Object.entries(document.paths)) {
  for (const [method, op] of Object.entries(item)) {
    console.log(method.toUpperCase(), path, op.summary);
  }
}

const body = document.paths["/todos"].post.requestBody;
const { schema } = body!.content["application/json"];
console.log("A new to-do needs:", schema.required.join(", "));
