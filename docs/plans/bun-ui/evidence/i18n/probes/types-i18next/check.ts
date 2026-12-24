/** i18next's typed keys and interpolation (CustomTypeOptions); each @ts-expect-error must be an error. */
import i18next from "i18next";
const en = { greeting: "Hello {{name}}", jobs_one: "{{count}} job in {{queue}}", jobs_other: "{{count}} jobs in {{queue}}", plain: "Skip to content" } as const;
declare module "i18next" {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
  }
}
i18next.t("greeting", { name: "Ada" });
i18next.t("jobs", { count: 2, queue: "mail" });
i18next.t("plain");
// @ts-expect-error unknown key
i18next.t("greting", { name: "Ada" });
// @ts-expect-error missing interpolation argument
i18next.t("greeting");
// @ts-expect-error misspelled interpolation argument
i18next.t("greeting", { nmae: "Ada" });
