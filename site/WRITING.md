# How to write a guide

Every page on the site follows this guide. It starts from
[Bun's voice guidelines](https://github.com/oven-sh/bun/blob/main/docs/project/contributing.mdx#voice)
and adds what our readers need. [`README.md`](README.md) says how to add a
page and which checks it must pass; this file says how to write it.

The standard is [`content/security/quick-start.mdx`](content/security/quick-start.mdx):
a reader followed it step by step in an empty folder, and it printed what it
says. [`content/security/rate-limits.mdx`](content/security/rate-limits.mdx)
is the standard for an idea page.

## The reader

The reader knows a little JavaScript and nothing about servers. They have
never heard of a proxy, a rate limit or an IP address. They will copy what
the page shows, run it, and compare what they see with the page. If the two
differ, they stop.

Write so that they can read the page once and act on it.

## Sentences

1. **One point in a sentence.** If a sentence needs several commas or a
   bracket, split it, or make a list.
2. **Present tense, active voice, and a named actor.** "@bunnery/security answers
   `429`", not "a `429` will be returned". "You" do things; the package does
   things. Never "we" or "let's".
3. **Plain words.** "Use", not "utilize". "To", not "in order to". Leave out
   "Note that" and "Please".
4. **No "easy", "simple", "just", "quick" or "obviously".** They help nobody
   when a task is easy, and discourage the reader when it is not. Say the
   concrete thing instead: "one file", "no database".
5. **Name the subject** when "it" or "this" could mean two things.
6. **Say what to do**, not what to avoid: "add `trustProxy`" rather than
   "don't forget the proxy". A limitation is a fact; state it plainly.
7. **Gender-neutral**: "visitors", "people", "they".

## Words

8. **Explain a new word where it first appears**, in the same sentence: "a
   proxy (a server that passes requests on)". Then add it to the word list,
   [`content/words.mdx`](content/words.mdx), in one sentence. Other packages'
   writers send their words to the person who owns that page.
9. **Use the same word for the same thing** on every page. The word list is
   the authority: a visitor, not a client or a user; a rule, not a check; the
   guard, for what `createSecurity` makes.
10. **No plan names, layer names, issue numbers, customers, clients or
    employers.** "L9", "§4.2" and "PR-U6" mean nothing to a reader.

## Code

11. **Show a whole file, with its imports.** Never a piece that cannot run.
    Every file lives in `examples/docs/<section>/<page>/` and the page shows
    it with `from=` (see [`README.md`](README.md)).
12. **Keep code lines under 60 characters**, so a file fits a narrow column.
    Phones may still scroll sideways inside a code block. `bun fmt` joins
    lines up to 80, so shorten a long line by naming a part of it first
    (`const feeds = …;`), not by breaking it by hand. An import of a long
    package path may stay longer.
13. **After every command, show what it prints**, in a block titled
    `You should see`. The run check holds the page to it.
14. **Use made-up addresses and names** from the ranges set aside for
    documentation: `203.0.113.x`, `198.51.100.x` and `192.0.2.x`;
    `example.com`; `ada`. Never a real person's or company's.
15. **Secrets are obvious placeholders** (`replace-me-with-32-random-characters`),
    and the page says where the real one goes before the reader goes live.

## Pages

16. **The title is what someone would type into a search engine**: "Limit
    login attempts in Bun", not "The limits layer". The build adds
    " | bunnery" (10 characters) to every title that does not already say
    "bunnery", and allows 60 characters in all, so a guide's own title has
    50. A title that names its package, such as "@bunnery/security errors
    and common mistakes", gets no suffix and may use all 60. The
    description is one or two sentences, 140 to 160 characters: say what
    the page shows and who it is for, and never repeat the title with
    words added.
17. **Name the trap before the reader meets it.** @bunnery/security trusts your
    own computer, so a first limit seems not to work: say so beside the line
    that fixes it.
18. **Link text names the page it opens**: "[Find the real visitor behind a
    proxy](/security/behind-a-proxy/)", never "here" or "this page".
19. **Every page has the same parts, in this order.** Leave out the ones
    that do not apply.

| Part | What it holds | On |
|---|---|---|
| Title | What someone would search for | every page |
| Opening | One paragraph: the problem, then what the reader will have | every page |
| Everyday | One comparison from ordinary life ("a ticket machine") | idea pages |
| When | When you need it, and when you do not | package and idea pages |
| Steps and code | One complete file, then what you should see | every page |
| Explained | The three or four lines that matter | every page with code |
| Go live | What to change for a real server | quick starts, and any page with a placeholder |
| Not working | The exact message, then the fix | quick starts |
| Next | One link, sometimes two | every page |

20. **The front matter** is `title`, `navTitle` and `description`, with
    `heading` when the `h1` should read differently from the title, and
    `related` when other pages belong beside this one. Any other key fails
    the build.

    ```yaml
    ---
    title: Find the visitor's real IP address in Bun
    navTitle: Behind a proxy
    description: Read the address of the person calling your Bun server when a proxy or a load balancer sits in front of it, and stop trusting a header anyone can send.
    related:
      - /security/behind-a-proxy/
      - /auth/how-to/real-ip-behind-a-proxy/
    ---
    ```

    `navTitle` is short, and no other page of the section's guides has it
    (a reference page may share its guide's). `related` names two to four
    pages, six at most, by address: the build draws them under "Related
    guides" at the foot of the page, each with its title and description,
    and checks each one is a page. A page not written yet goes in the text,
    where `planned.json` makes it plain text, not in `related`. Pages in
    other packages are the ones worth naming there.
21. **Every guide ends with `## Next`** and at least one link under it. The
    build refuses a guide without one. (A package's own page, its mistakes
    page and its reference pages need none.)
22. **A page sits with its package.** A guide whose code imports
    @bunnery/jobs and not its section's package belongs in the jobs
    section, or in its section's "With other packages" group. A page in a
    "With other packages" group links, in its text or its `related`, to a
    page of every package its code imports, so a reader can find where each
    part comes from.

23. **A page that needs an outside service** (a Google account, a CAPTCHA
    key, a paid API) says so straight after its opening, in a line that
    starts `**You will need**` and names each account and key and where to
    get it. Its code reads the keys from the environment, with obvious
    placeholders, and still compiles. The blocks that need the service
    carry `needs="<what>"`, which the run check skips ([`README.md`](README.md)).

## Before you hand a page in

- `bun run snippets`, `bun run pages <section>/<page>`, `bun run test` and
  `bun run build --production` pass in `site/`, and `bun scripts/typecheck.ts`
  passes at the root.
- Read it aloud. A sentence that makes you take a breath in the middle is two
  sentences.
- Search it for the words in rule 4 and for any name rule 10 forbids.
