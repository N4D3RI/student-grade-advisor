// Learns from semesters that are over how many students at a school end up failing a class.
// ../scoring/learn.js does the counting. This chooses which semesters to learn from and which one
// to try that out on. It never changes who comes first.

import { chanceOfFailing, learn, tryOut } from "../scoring/learn.js";
import { RULESET } from "../scoring/rules.js";
import { outlookOf, withClasses } from "../scoring/score.js";
import { finalMarks } from "./backtest.js";
import { isFailing } from "./changes.js";
import { aroundMiddle, finalsOf, termsIn } from "./ended.js";
import { contextOf } from "./periods.js";
import { forScoring } from "./roster.js";
import { semesterOf, spanOf } from "./schoolyear.js";

const FEWEST = 10; // students who failed, and who did not, before a semester can teach anything

// Students as scoring sees them, with what it has to know about the records they are from.
export const setOf = ({ students, settings }) => ({ students: students.map(forScoring), context: contextOf(settings), wholeYear: settings.wholeYear === true, trimester: settings.trimester ?? null, begun: settings.begun });

// A semester that is over, from records partway through it (one or more sets) and the final grades. It
// keeps no names, IDs or grades, only where each class seemed to be heading and whether the student
// failed one.
export function pastSemester(sets, finals) {
  const ended = finalMarks(finals);
  const cases = sets.flatMap(({ students, context }) => {
    const known = withClasses(students, context);
    return students.flatMap((s) => {
      const [classes, marks] = [outlookOf(s, known, RULESET), ended.get(s.studentId)];
      return classes && marks ? [{ classes, failed: marks.some((mark) => isFailing(mark, context.passingPercent)) }] : [];
    });
  });
  const { context: { recordsDate }, wholeYear, trimester, begun } = sets.reduce((a, b) => (b.students.length > a.students.length ? b : a));
  return { name: semesterOf(recordsDate, { wholeYear, trimester, begun }), recordsDate, wholeYear, trimester, cases };
}

// The semesters in the work file with final grades. Students who were helped count like the others, so
// what is learned is what to expect with about as much help as before.
export function semestersIn(records) {
  return termsIn(records).flatMap((term) => {
    const finals = finalsOf(records, term);
    return finals ? [pastSemester(aroundMiddle(records, term), finals)] : [];
  });
}

export function canTeach({ cases }) {
  const failed = cases.filter((c) => c.failed).length;
  return Math.min(failed, cases.length - failed) >= FEWEST;
}

// A second test of the same semester takes the place of the first.
export const withSemester = (semesters, semester) => [...semesters.filter((s) => s.name !== semester.name), semester].sort((a, b) => a.recordsDate.localeCompare(b.recordsDate));

// Learns from all semesters but the newest and tries that out on the newest. With only one, it tries
// out what was learned before, unless that came from the same semester. It is used only when it did
// better. What holds for semesters need not hold for trimesters or school years, so they never mix.
// Returns null when there is nothing to try out.
export function learnFrom(semesters, before = null) {
  const newest = semesters.findLast(canTeach);
  const older = semesters.filter((s) => s !== newest && canTeach(s) && spanOf(s) === spanOf(newest));
  const known = newest && suits(before, newest) && ![...before.from, before.tested.name].includes(newest.name) ? before : null;
  if (!older.length && !known) return null;
  const { higher, sharper, together } = older.length ? learn(older.flatMap((s) => s.cases)) : known;
  const tested = tryOut(newest.cases, { higher, sharper, together });
  return { version: RULESET.version, wholeYear: newest.wholeYear, trimester: newest.trimester ?? null, from: older.length ? older.map((s) => s.name) : known.from, higher, sharper, together, tested: { name: newest.name, ...tested }, used: tested.better };
}

// Whether something learned is about these scoring rules, and about grades that cover as much time.
export const suits = (learned, settings) => learned?.version === RULESET.version && spanOf(learned) === spanOf(settings);

export const isUsed = (learned, settings) => learned?.used === true && suits(learned, settings);

// How many of these students to expect to fail a class.
export function expectedToFail(roster, learned) {
  const { students, context } = setOf(roster);
  const known = withClasses(students, context);
  const outlooks = students.map((s) => outlookOf(s, known, RULESET)).filter(Boolean);
  return Math.round(outlooks.reduce((sum, classes) => sum + chanceOfFailing(classes, learned), 0));
}
