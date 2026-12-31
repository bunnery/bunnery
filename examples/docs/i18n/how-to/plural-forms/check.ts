import { checkMessages } from "@bunnery/i18n";
import { FILES } from "./messages";

// A Polish translation written with English's two forms only.
const problems = checkMessages([FILES], {
  pl: {
    "files.uploaded":
      "{count, plural, one {# plik przesłany} other {# plików przesłanych}}",
  },
});
for (const problem of problems) console.log(problem);
