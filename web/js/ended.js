// Semesters in the work file that are over. Records how they ended from a file with final grades,
// and looks back at where each student stood around the middle.

import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";
import { backtest } from "./backtest.js";
import { isFailing } from "./changes.js";
import { usualTermDays } from "./periods.js";
import { addOutcome } from "./records.js";
import { weekdaysAfter } from "./schoolyear.js";

const MOST = 0.8; // share of a semester's students who need final grades before it counts as over

const inTerm = (records, type, term) => records.filter((r) => r.type === type && r.term === term);

// Records the result of every student in the file who is in the work file for this term, and returns
// how many there were. Opening the same file again adds nothing.
export function addFinals(records, finals, { term, termEnds, passingMark }) {
  const known = new Set(inTerm(records, "prediction", term).map((r) => r.studentId));
  const before = new Map(inTerm(records, "outcome", term).map((r) => [r.studentId, r]));
  const same = (a, b) => a && a.result === b.result && JSON.stringify(a.courses) === JSON.stringify(b.courses);
  let count = 0;
  for (const { studentId, courses } of finals.students) {
    const graded = courses.filter((c) => c.mark !== null).map(({ name, mark }) => ({ name, mark }));
    if (!known.has(studentId) || !graded.length) continue;
    count++;
    const failed = graded.filter((c) => isFailing(c.mark, passingMark)).length;
    const outcome = { result: failed ? "failed_any" : "passed_all", coursesFailed: failed, coursesTaken: graded.length, courses: graded };
    if (!same(before.get(studentId), outcome)) addOutcome(records, { studentId, term, termEnds, ...outcome, source: "final grades" });
  }
  return count;
}

// The final grades of a term, as a roster with nothing else in it. null until most students have them.
export function finalsOf(records, term) {
  const known = new Set(inTerm(records, "prediction", term).map((r) => r.studentId));
  const ended = new Map(inTerm(records, "outcome", term).map((r) => [r.studentId, r]));
  const students = [...ended.values()].filter((r) => r.courses?.length && known.has(r.studentId)).map(({ studentId, courses }) => ({ studentId, courses }));
  return known.size > 0 && students.length >= MOST * known.size ? { students } : null;
}

// The terms in the work file, the newest records last.
export function termsIn(records) {
  const last = new Map();
  for (const r of records) if (r.type === "prediction" && !(last.get(r.term) >= r.recordsDate)) last.set(r.term, r.recordsDate);
  return [...last].sort(([, a], [, b]) => a.localeCompare(b)).map(([term]) => term);
}

export const helpedIn = (records, term) => new Set(inTerm(records, "help", term).filter((r) => r.kind !== "none" && ["started", "completed"].includes(r.status)).map((r) => r.studentId));

// Each student's records from nearest the middle of a term, when there was enough to go on and still
// time to help. Returns a list of { students, context, wholeYear, trimester }, one for each set of records used.
export function aroundMiddle(records, term) {
  const contextOf = ({ recordsDate, outcomeDue, inputs: { schoolDaysElapsed, periodDays = null, periodOver = false, wholeYear, trimester, passingPercent } }) => ({
    recordsDate, schoolDaysElapsed, termDays: outcomeDue && schoolDaysElapsed ? schoolDaysElapsed + weekdaysAfter(recordsDate, outcomeDue) : usualTermDays({ wholeYear, trimester }), periodDays, periodOver, passingPercent,
  });
  const sets = new Map();
  const nearest = new Map();
  for (const r of inTerm(records, "prediction", term)) {
    const key = JSON.stringify([r.recordsDate, r.outcomeDue, r.inputs.schoolDaysElapsed, r.inputs.periodDays, r.inputs.periodOver, r.inputs.passingPercent]);
    if (!sets.has(key)) {
      const context = contextOf(r);
      sets.set(key, { context, off: Math.abs((context.schoolDaysElapsed ?? 0) / (context.termDays ?? RULESET.settings.termDays) - 0.5) });
    }
    // Later entries win a tie, because a corrected file is added after the one it replaces.
    const kept = nearest.get(r.studentId);
    if (!kept || sets.get(key).off <= sets.get(kept.key).off) nearest.set(r.studentId, { key, inputs: r.inputs });
  }
  return [...Map.groupBy(nearest.values(), (n) => n.key)].map(([key, list]) => ({ students: list.map((n) => n.inputs), context: sets.get(key).context, wholeYear: list[0].inputs.wholeYear === true, trimester: list[0].inputs.trimester ?? null }));
}

// How the list did in a term of the work file that is over, in the form the test page shows.
export function lookBack(records, term) {
  const parts = aroundMiddle(records, term);
  const students = parts.flatMap((p) => p.students);
  const results = parts.flatMap(({ students: some, context }) => scoreAll(some, { ...context, listLength: null }, RULESET).results);
  const { context, wholeYear, trimester } = parts.reduce((a, b) => (b.students.length > a.students.length ? b : a));
  const { recordsDate, schoolDaysElapsed, termDays, passingPercent } = context;
  const settings = { recordsDate, schoolDays: schoolDaysElapsed, termDays, passingMark: passingPercent, wholeYear, trimester };
  const helped = helpedIn(records, term);
  return {
    result: backtest({ students, settings }, { scorer: { version: RULESET.version }, results }, finalsOf(records, term)),
    settings,
    has: { attendance: students.some((s) => s.daysAbsent !== null || s.attendanceRate !== null) },
    helped: students.filter((s) => helped.has(s.studentId)).length,
  };
}
