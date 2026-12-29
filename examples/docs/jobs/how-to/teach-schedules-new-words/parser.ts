import type { DateParser, DateParseResult } from "@bunnery/jobs";

// The next 25th of a month at 09:00.
function nextPayday(reference: Date): Date {
  const date = new Date(reference);
  date.setDate(25);
  date.setHours(9, 0, 0, 0);
  if (date <= reference) date.setMonth(date.getMonth() + 1);
  return date;
}

// The last day of the month at 18:00, or next month's once it has passed.
function monthEnd(reference: Date): Date {
  const year = reference.getFullYear();
  const month = reference.getMonth();
  const end = new Date(year, month + 1, 0, 18);
  return end > reference ? end : new Date(year, month + 2, 0, 18);
}

// The words this parser knows, and the date each one means.
const words: [string, (reference: Date) => Date][] = [
  ["payday", nextPayday],
  ["month end", monthEnd],
];

export const companyCalendar: DateParser = {
  parse(text, reference) {
    const found: DateParseResult[] = [];
    const lower = text.toLowerCase();
    for (const [word, resolve] of words) {
      const index = lower.indexOf(word);
      if (index >= 0) {
        found.push({
          index,
          text: text.slice(index, index + word.length),
          start: { date: () => resolve(reference) },
        });
      }
    }
    return found;
  },
};
