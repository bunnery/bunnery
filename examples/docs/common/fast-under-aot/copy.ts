// Copy with a function that names the fields.
interface Entry {
  id: number;
  name: string;
  tags: string[];
}

function copyEntry(entry: Entry): Entry {
  return {
    id: entry.id,
    name: entry.name,
    tags: entry.tags.slice(),
  };
}

const first: Entry = { id: 1, name: "ada", tags: ["a"] };
const second = copyEntry(first);
second.tags.push("b");
console.log(first.tags, second.tags);

// Name the fields you pass on, instead of `...rest`.
interface ParseOptions {
  limit: number;
  encoding: string;
  inflate: boolean;
}

function parserOptions(options: ParseOptions) {
  return {
    limit: options.limit,
    encoding: options.encoding,
  };
}

const parse = parserOptions({
  limit: 1_024,
  encoding: "utf8",
  inflate: true,
});
console.log(parse);
