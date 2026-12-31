import type { JobsUiMessageKey } from "@bunnery/ui/jobs/browser";
import type { UiMessages } from "@bunnery/ui";

// Your translations, by language and key. A key you leave out shows the
// English text, isolated so it still reads the right way round.
export const messages: UiMessages<JobsUiMessageKey> = {
  ar: {
    "jobs.sections.overview": "نظرة عامة",
    "jobs.sections.queues": "قوائم الانتظار",
    "jobs.sections.workers": "العمّال",
    "jobs.sections.summoning": "الاستدعاء",
    "jobs.sections.providers": "المزوّدون",
    "jobs.sections.runners": "المشغّلات",
    "jobs.sections.events": "الأحداث",
    "jobs.sections.docs": "توثيق الواجهة البرمجية",
    "jobs.sections.docsHttp": "واجهة HTTP",
    "jobs.sections.docsWs": "واجهة WebSocket",
    "jobs.overview.title": "نظرة عامة",
    "jobs.layout.sections": "الأقسام",
    "jobs.layout.skip": "انتقل إلى المحتوى",
    "kit.locale.label": "اللغة",
  },
  he: {
    "jobs.sections.overview": "סקירה כללית",
    "jobs.sections.queues": "תורים",
    "jobs.sections.workers": "עובדים",
    "jobs.sections.summoning": "זימון",
    "jobs.sections.providers": "ספקים",
    "jobs.sections.runners": "מריצים",
    "jobs.sections.events": "אירועים",
    "jobs.sections.docs": "תיעוד ה-API",
    "jobs.sections.docsHttp": "ממשק HTTP",
    "jobs.sections.docsWs": "ממשק WebSocket",
    "jobs.overview.title": "סקירה כללית",
    "jobs.layout.sections": "מקטעים",
    "jobs.layout.skip": "דלג לתוכן",
    "kit.locale.label": "שפה",
  },
};
