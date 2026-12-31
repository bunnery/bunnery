import { createI18n } from "@bunnery/i18n";
import { FILES } from "./messages";

const i18n = createI18n({
  catalogues: [FILES],
  messages: {
    // Polish: 1 plik, 2-4 pliki, 5-21 plików, 22-24 pliki again.
    pl: {
      "files.uploaded":
        "{count, plural, one {# plik przesłany} few {# pliki przesłane} many {# plików przesłanych} other {# pliku przesłanego}}",
    },
    // Russian: 1 and 21 файл, 2-4 файла, 5-20 файлов.
    ru: {
      "files.uploaded":
        "{count, plural, one {# файл загружен} few {# файла загружено} many {# файлов загружено} other {# файла загружено}}",
    },
    // Arabic has six forms, one of them for zero.
    ar: {
      "files.uploaded":
        "{count, plural, zero {لم يُرفع أي ملف} one {رُفع ملف واحد} two {رُفع ملفان} few {رُفعت # ملفات} many {رُفع # ملفًا} other {رُفع # ملف}}",
    },
  },
});

for (const locale of ["en", "pl", "ru"]) {
  const { t } = i18n.forLocale(locale);
  const counts = [1, 2, 5, 22].map((count) => t(FILES.uploaded, { count }));
  console.log(`${locale}: ${counts.join(" | ")}`);
}

const { t } = i18n.forLocale("ar");
for (const count of [0, 1, 2, 3, 11, 100]) {
  console.log(`ar ${count}: ${t(FILES.uploaded, { count })}`);
}
