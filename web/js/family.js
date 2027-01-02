// A message about a student for the family, in English or Spanish, with what the records show. The counselor
// reads it, changes it and sends it. Nothing is sent from here.

import { markText } from "./advice.js";

const WORDS = {
  en: {
    locale: "en-US",
    student: "your student",
    opening: (name, date) => `Hello,\n\nI am writing about ${name}. This is what our records show as of ${date}.`,
    days: (span) => `School days missed this ${span}`,
    of: (missed, days) => `${missed} of ${days}`,
    failing: "Not passing at this time",
    close: "Close to not passing",
    work: "Assignments not handed in",
    some: (count, names) => `${count}, including ${names}`,
    handIn: "Please ask about the assignments above, and let me know how I can help.",
    hopeful: "There is still time to raise these grades. Please ask which work is missing, and let me know how I can help.",
    listed: "There is still time to raise these grades. Please ask about the assignments above, and let me know how I can help.",
    meet: "I would like to meet with you about which classes can still be passed. What time would work for you?",
    absent: "Please let me know if something makes it hard to come to school, and how I can help.",
    thanks: "Thank you.",
  },
  es: {
    locale: "es-US",
    student: "su estudiante",
    opening: (name, date) => `Hola:\n\nLe escribo sobre ${name}. Esto es lo que muestran nuestros registros hasta el ${date}.`,
    days: (span) => `Días de clases perdidos este ${{ semester: "semestre", trimester: "trimestre" }[span] ?? "año escolar"}`,
    of: (missed, days) => `${missed} de ${days}`,
    failing: "Materias que no está aprobando en este momento",
    close: "Materias que está cerca de no aprobar",
    work: "Tareas y trabajos que no ha entregado",
    some: (count, names) => `${count}, por ejemplo ${names}`,
    handIn: "Por favor, pregunte por los trabajos que aparecen arriba y avíseme cómo puedo ayudar.",
    hopeful: "Todavía hay tiempo para subir estas calificaciones. Por favor, pregunte qué trabajos faltan y avíseme cómo puedo ayudar.",
    listed: "Todavía hay tiempo para subir estas calificaciones. Por favor, pregunte por los trabajos que aparecen arriba y avíseme cómo puedo ayudar.",
    meet: "Me gustaría reunirme con usted para ver qué materias todavía se pueden aprobar. ¿A qué hora le quedaría bien?",
    absent: "Por favor, avíseme si algo dificulta la asistencia a la escuela y cómo puedo ayudar.",
    thanks: "Gracias.",
  },
};
export const LANGUAGES = { en: "English", es: "Spanish" };

// "Lee, Ann" as a family would write it. Without names in the files, the page calls a student by the ID.
const written = ({ name, studentId }, words) => (name === `Student ${studentId}` ? words.student : /^[^,]+,[^,]+$/.test(name) ? name.split(",").reverse().map((part) => part.trim()).join(" ") : name);

// Returns null when nothing from this semester gives a reason to write. A grade that may be a mistake is
// left out until someone says it is right.
export function familyMessage({ student, result, recordsDate, span = "semester", language = "en" }) {
  const words = WORDS[language];
  const doubted = new Set(result.checkMarks.map((c) => c.name));
  const reason = (code) => result.reasons.find((r) => r.code === code)?.values;
  const classes = (code) => (reason(code)?.courses ?? []).filter((c) => !doubted.has(c.name)).map((c) => `${c.name} (${markText(c.mark)})`);
  const [failing, close, days] = [classes("failing_courses"), classes("close_to_failing"), reason("missed_days")];
  const work = (student.missingWork ?? []).map(({ course, count, newest }) => {
    const names = newest.map((w) => w.name).join(", ");
    return `${course ? `${course}: ` : ""}${count === newest.length ? names : names ? words.some(count, names) : count}`;
  });
  if (!failing.length && !close.length && !days && !work.length) return null;

  const missed = days && (days.daysAbsent === null ? `${Math.round(days.rate * 100)}%` : words.of(days.daysAbsent, days.daysEnrolled));
  const facts = [[words.days(span), missed], [words.failing, failing.join(", ")], [words.close, close.join(", ")], [words.work, work.join("; ")]].filter(([, value]) => value).map(([what, value]) => `${what}: ${value}`);
  const ask = !failing.length && !close.length ? (work.length ? words.handIn : words.absent) : result.beyond ? words.meet : work.length ? words.listed : words.hopeful;
  const date = new Date(`${recordsDate}T12:00`).toLocaleDateString(words.locale, { year: "numeric", month: "long", day: "numeric" });
  return [words.opening(written(student, words), date), facts.join("\n"), ask, words.thanks].join("\n\n");
}
