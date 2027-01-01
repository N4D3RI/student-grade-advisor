// What the grades of earlier school years say about a student: how last semester ended, how many
// classes they failed before it, and a GPA.

import { largest } from "./cells.js";
import { isFailing } from "./changes.js";

const POINTS = { A: 4, B: 3, C: 2, D: 1, E: 0, F: 0 };
const pointsOf = (mark, passingMark) => (isFailing(mark, passingMark) ? 0 : typeof mark === "string" ? POINTS[mark[0]] : mark >= 90 ? 4 : mark >= 80 ? 3 : mark >= 70 ? 2 : 1);

// The plain average of all final grades on a 4 point scale, or null with too few to say much.
const gpaOf = (grades, passingMark) => (grades.length < 3 ? null : Number((grades.reduce((sum, { mark }) => sum + pointsOf(mark, passingMark), 0) / grades.length).toFixed(2)));

// For each class and year, the grades that count: those of its semesters, or else the one for the year,
// or else those of the last grading period in each semester. Where a final grade covers the whole year,
// the one for the year comes first. One from summer school always counts.
// `grades` are { year, kind, term, part, name, mark }.
export function finalGradesIn(grades, wholeYear) {
  return [...Map.groupBy(grades, (g) => JSON.stringify([g.year, g.name])).values()].flatMap((all) => {
    const of = (kind) => all.filter((g) => g.kind === kind);
    const parts = () => [...Map.groupBy(of("part"), (g) => g.term).values()].map((same) => same.reduce((a, b) => (b.part > a.part ? b : a)));
    const [best, next] = wholeYear ? ["year", "term"] : ["term", "year"];
    return [...of("other"), ...(of(best).length ? of(best) : of(next).length ? of(next) : parts())];
  });
}

// Fills in what the files leave out. `past` has each student's grades from earlier years. Returns when
// the newest of them are from, as a number that orders semesters.
export function usePast(past, { passingMark, wholeYear }) {
  const when = (g) => g.year * 10 + g.term;
  const finals = new Map([...past].map(([student, grades]) => [student, finalGradesIn(grades, wholeYear)]));
  const newest = largest([...finals.values()].flat().map(when));
  // The files can also have last semester itself, when it was part of this school year.
  const known = [...finals.keys()].some((s) => s.prior.courses.length > 0);
  for (const [{ prior }, grades] of finals) {
    const last = known ? prior.courses : grades.filter((g) => when(g) === newest);
    const before = known ? grades : grades.filter((g) => when(g) !== newest);
    prior.gpa ??= gpaOf([...before, ...last], passingMark);
    if (before.length) prior.failedEarlier = before.filter((g) => isFailing(g.mark, passingMark)).length;
    for (const { name, mark } of known ? [] : last) if (!prior.courses.some((c) => c.name === name)) prior.courses.push({ name, mark });
  }
  return newest;
}
