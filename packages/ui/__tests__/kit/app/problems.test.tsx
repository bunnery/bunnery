/**
 * Problems by code: the kit's `describeProblems` and the views it feeds
 * (`ErrorView`, `ProblemBanner`, `fieldProblemsFrom`). In a locale the UI is
 * translated into, a problem's heading is the UI's message for its code (or
 * its alias), its detail the UI's own where the UI words it from the
 * problem's values; the server's words stay wherever the UI has none, and
 * carry `lang="en"` and `data-untranslated`. English, which has no layer of
 * the UI's problem words, shows the server's words, as before. Negative
 * controls: a translation naming an argument the English lacks is refused,
 * and an unknown code keeps the server's title.
 */
import type { ReactNode } from "react";
import type { ApiProblemLike } from "../../../app/kit/components/apiProblem";
import type { I18nValue } from "../../../app/kit/i18n/context";
import { createTranslator } from "@bunnery/i18n/lib/core/formatter";
import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render, setupDom } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { I18nContext } = await import("../../../app/kit/i18n/context");
const { ErrorView } = await import("../../../app/kit/components/ErrorView");
const { ProblemBanner } =
  await import("../../../app/kit/components/ProblemBanner");
const { describeProblems, useDescribeProblems } =
  await import("../../../app/kit/problems");
const { serverDescription } =
  await import("../../../app/kit/components/apiProblem");
const { fieldProblemsFrom } =
  await import("../../../app/kit/hooks/useFieldProblems");
const { JOBS_PROBLEM_WORDS } = await import("../../../app/jobs/problemWords");
const { SECURITY_PROBLEM_WORDS } =
  await import("../../../app/security/problemWords");

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** French for a few of the jobs UI's problem keys. */
const FRENCH: Readonly<Record<string, string>> = {
  "jobs.problems.QUEUE_NOT_FOUND": "File introuvable",
  "jobs.problems.INTERNAL": "Erreur interne du serveur",
  "jobs.problems.HTTP": "La requête a échoué",
  "jobs.problemDetails.RUNNER_NOT_FOUND":
    "Le programme « {runner} » est introuvable",
  "jobs.problemDetails.PAYLOAD_TOO_LARGE":
    "Le corps dépasse {limit, plural, one {# octet} other {# octets}}",
  "jobs.problems.RUNNER_NOT_FOUND": "Programme introuvable",
  "security.problems.conflict": "Modifié depuis l'ouverture",
};

/** A translator for `locale` over `layer`. */
function translatorFor(
  locale: string,
  layer: Readonly<Record<string, string>> = FRENCH,
  warn?: (message: string) => void,
) {
  return createTranslator({
    locale,
    layers: [layer],
    ...(warn ? { warn } : {}),
  });
}

/** A problem as a UI's `ApiError` carries it: an `Error` with the problem's fields. */
function problem(
  fields: Partial<ApiProblemLike> & Pick<ApiProblemLike, "code">,
): ApiProblemLike & Error {
  const fieldsOf: ApiProblemLike = {
    status: 404,
    title: "Not found",
    detail: undefined,
    issues: [],
    context: {},
    ...fields,
  };
  return Object.assign(new Error(fieldsOf.title), fieldsOf);
}

/** Recognises the test's problems. */
const isProblem = (value: unknown): value is ApiProblemLike =>
  typeof value === "object" && value !== null && "code" in value;

describe("describeProblems", () => {
  it("words a translated code in the locale, and keeps the server's detail marked as English", () => {
    const describe = describeProblems(translatorFor("fr"), JOBS_PROBLEM_WORDS);
    const described = describe(
      problem({
        code: "QUEUE_NOT_FOUND",
        title: "Queue not found",
        detail: 'Queue "emails" was not found',
      }),
    );
    expect(described.title).toEqual({ text: "File introuvable" });
    expect(described.detail).toEqual({
      text: 'Queue "emails" was not found',
      lang: "en",
    });
  });

  it("keeps the server's title, marked, for a code the locale has no words for (a newer server)", () => {
    const describe = describeProblems(translatorFor("fr"), JOBS_PROBLEM_WORDS);
    expect(
      describe(problem({ code: "BRAND_NEW_CODE", title: "Something new" }))
        .title,
    ).toEqual({ text: "Something new", lang: "en" });
  });

  it("words a code under its alias: a library code answered as a 500, and an HTTP status", () => {
    const describe = describeProblems(translatorFor("fr"), JOBS_PROBLEM_WORDS);
    expect(
      describe(
        problem({
          code: "JOB_TIMEOUT",
          status: 500,
          title: "Internal server error",
        }),
      ).title,
    ).toEqual({ text: "Erreur interne du serveur" });
    expect(
      describe(problem({ code: "HTTP_502", status: 502, title: "Bad Gateway" }))
        .title,
    ).toEqual({ text: "La requête a échoué" });
  });

  it("words a detail from the problem's context, the locale's plural and numbers included", () => {
    const describe = describeProblems(translatorFor("fr"), JOBS_PROBLEM_WORDS);
    expect(
      describe(
        problem({
          code: "RUNNER_NOT_FOUND",
          detail: 'Runner "nightly" was not found',
          context: { runner: "nightly" },
        }),
      ).detail,
    ).toEqual({ text: "Le programme « nightly » est introuvable" });
    expect(
      describe(
        problem({
          code: "PAYLOAD_TOO_LARGE",
          status: 413,
          detail: "The request body exceeds 1048576 bytes",
          context: { limit: 1_048_576 },
        }),
      ).detail?.text.replaceAll(/\s/g, " "),
    ).toBe("Le corps dépasse 1 048 576 octets");
  });

  it("keeps the server's detail when the context lacks the value", () => {
    const describe = describeProblems(translatorFor("fr"), JOBS_PROBLEM_WORDS);
    expect(
      describe(
        problem({
          code: "RUNNER_NOT_FOUND",
          detail: 'Runner "nightly" was not found',
        }),
      ).detail,
    ).toEqual({ text: 'Runner "nightly" was not found', lang: "en" });
  });

  it("refuses a translated detail naming an argument the English does not have (negative control)", () => {
    const warnings: string[] = [];
    const describe = describeProblems(
      translatorFor(
        "fr",
        {
          "jobs.problemDetails.RUNNER_NOT_FOUND":
            "Le programme {runner} de {namespace} est introuvable",
        },
        (message) => warnings.push(message),
      ),
      JOBS_PROBLEM_WORDS,
    );
    expect(
      describe(
        problem({ code: "RUNNER_NOT_FOUND", context: { runner: "nightly" } }),
      ).detail,
    ).toEqual({ text: 'Runner "nightly" was not found' });
    expect(warnings).toHaveLength(1);
  });

  it("shows the server's words, marked, in English and outside a provider", () => {
    const sample = problem({
      code: "conflict",
      status: 409,
      title: "Conflict",
      detail: "The policy changed since it was read",
      issues: [{ target: "body", path: "name", message: "Required" }],
    });
    const english = describeProblems(
      translatorFor("en", {}),
      SECURITY_PROBLEM_WORDS,
    )(sample);
    expect(english).toEqual(serverDescription(sample));
    expect(english.title).toEqual({ text: "Conflict", lang: "en" });
    expect(english.issues[0].message).toEqual({
      text: "Required",
      lang: "en",
    });
    expect(describeProblems(undefined, SECURITY_PROBLEM_WORDS)).toBe(
      serverDescription,
    );
  });

  it("never looks up a code that is not a key (it would name another message)", () => {
    const describe = describeProblems(
      translatorFor("fr", { "jobs.problems.a.b": "Non" }),
      JOBS_PROBLEM_WORDS,
    );
    expect(describe(problem({ code: "a.b", title: "Odd" })).title).toEqual({
      text: "Odd",
      lang: "en",
    });
  });
});

/** Renders `node` in `locale`, its translator over {@link FRENCH} in French and over nothing in English. */
function inLocale(locale: string, node: ReactNode) {
  const translator = translatorFor(locale, locale === "fr" ? FRENCH : {});
  const value: I18nValue = {
    translator,
    locale,
    dir: translator.dir,
    locales: [locale],
    canChoose: false,
    setLocale: () => {},
  };
  return render(<I18nContext value={value}>{node}</I18nContext>);
}

/** The jobs words' describe, through the hook, as a UI's binding passes it. */
function JobsErrorView(props: { error: Error; title?: string }) {
  return (
    <ErrorView
      {...props}
      isApiError={isProblem}
      describe={useDescribeProblems(JOBS_PROBLEM_WORDS)}
    />
  );
}

/** The same for the banner. */
function JobsBanner(props: { error: Error; title?: string }) {
  return (
    <ProblemBanner
      {...props}
      isApiError={isProblem}
      describe={useDescribeProblems(JOBS_PROBLEM_WORDS)}
    />
  );
}

const queueMissing = problem({
  code: "QUEUE_NOT_FOUND",
  title: "Queue not found",
  detail: 'Queue "emails" was not found',
});

describe("the error views", () => {
  for (const [name, View, headingSelector] of [
    ["ErrorView", JobsErrorView, ".error-view-title"],
    ["ProblemBanner", JobsBanner, ".problem-banner-title strong"],
  ] as const) {
    describe(name, () => {
      it("shows the UI's heading in the locale and the server's detail marked as English", () => {
        const view = inLocale("fr", <View error={queueMissing} />);
        const heading = view.container.querySelector(headingSelector)!;
        expect(heading.textContent).toBe("File introuvable");
        expect(heading.hasAttribute("lang")).toBe(false);
        const detail = view.container.querySelector("[data-untranslated]")!;
        expect(detail.textContent).toBe('Queue "emails" was not found');
        expect(detail.getAttribute("lang")).toBe("en");
        expect(view.container.textContent).toContain("QUEUE_NOT_FOUND");
      });

      it("shows the server's heading marked as English in English", () => {
        const view = inLocale("en", <View error={queueMissing} />);
        const heading = view.container.querySelector(headingSelector)!;
        expect(heading.textContent).toBe("Queue not found");
        expect(heading.getAttribute("lang")).toBe("en");
        expect(heading.hasAttribute("data-untranslated")).toBe(true);
      });

      it("puts a screen's own heading first, and the problem's heading under it when it has no detail", () => {
        const view = inLocale(
          "fr",
          <View
            error={problem({
              code: "QUEUE_NOT_FOUND",
              title: "Queue not found",
            })}
            title="Impossible d'enregistrer"
          />,
        );
        const heading = view.container.querySelector(headingSelector)!;
        expect(heading.textContent).toBe("Impossible d'enregistrer");
        expect(heading.hasAttribute("lang")).toBe(false);
        expect(view.container.textContent).toContain("File introuvable");
      });

      it("marks each validation issue's server message", () => {
        const view = inLocale(
          "fr",
          <View
            error={problem({
              code: "VALIDATION",
              status: 400,
              title: "Request validation failed",
              issues: [{ target: "body", path: "delay", message: "Too small" }],
            })}
          />,
        );
        const issue = [
          ...view.container.querySelectorAll("li [data-untranslated]"),
        ].find((node) => node.textContent === "Too small");
        expect(issue?.getAttribute("lang")).toBe("en");
      });

      it("shows a plain error's message as it is, unmarked", () => {
        const view = inLocale("fr", <View error={new Error("boom")} />);
        expect(view.container.textContent).toContain("boom");
        expect(view.container.querySelector("[data-untranslated]")).toBeNull();
      });
    });
  }
});

describe("fieldProblemsFrom", () => {
  it("places each issue on its field in the UI's words, marking the server's, and returns the rest", () => {
    const described = describeProblems(
      translatorFor("fr"),
      JOBS_PROBLEM_WORDS,
    )(
      problem({
        code: "VALIDATION",
        status: 400,
        issues: [
          { target: "body", path: "delay", message: "Too small" },
          { target: "body", path: "delay", message: "Second issue" },
          { target: "query", path: "page", message: "Not a number" },
        ],
      }),
    );
    const placed = fieldProblemsFrom(described, (issue) =>
      issue.target === "body" && issue.path === "delay" ? "delay" : undefined,
    );
    expect(placed.unplaced.map((issue) => issue.message.text)).toEqual([
      "Not a number",
    ]);
    const view = render(<p>{placed.fields.delay}</p>);
    const span = view.container.querySelector("[data-untranslated]")!;
    expect(span.textContent).toBe("Too small");
    expect(span.getAttribute("lang")).toBe("en");
    expect(fieldProblemsFrom(null, () => "delay")).toEqual({
      fields: {},
      unplaced: [],
    });
  });
});
