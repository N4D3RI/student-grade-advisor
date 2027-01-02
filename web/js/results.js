// F grades and absences before and after help, for one term.
// This describes what changed after help. It cannot show that the help was the cause.

import { isFailing } from "./cells.js";
import { absencesSince, daysOf } from "./changes.js";
import { marksIn } from "./periods.js";
import { HELP_KINDS, RESULTS } from "./records.js";

const GIVEN = ["started", "completed"];

export function semesterResults(records, term) {
  const inTerm = records.filter((r) => r.term === term);
  const help = inTerm.filter((r) => r.type === "help" && r.kind !== "none" && GIVEN.includes(r.status));
  const predictions = inTerm.filter((r) => r.type === "prediction");

  const students = [];
  let waiting = 0;
  for (const studentId of new Set(help.map((r) => r.studentId))) {
    const theirs = help.filter((r) => r.studentId === studentId);
    const first = theirs.map((r) => r.startedOn).sort()[0];
    // Later entries win a tie on date, because a corrected file is added after the one it replaces.
    const pick = (list, better) => list.reduce((a, b) => (!a || better(b.recordsDate, a.recordsDate) ? b : a), null);
    const own = predictions.filter((r) => r.studentId === studentId);
    const before = pick(own.filter((r) => r.recordsDate <= first), (b, a) => b >= a);
    const after = pick(own.filter((r) => r.recordsDate > first), (b, a) => b >= a);
    if (!before || !after) {
      waiting++;
      continue;
    }
    students.push({ studentId, kinds: [...new Set(theirs.map((r) => r.kind))], ...failing(before, after), absences: absences(before, after) });
  }

  const sum = (list, value) => list.reduce((total, x) => total + value(x), 0);
  const compared = students.filter((s) => s.courses > 0);
  const attended = students.filter((s) => s.absences);
  const share = (missed, days) => (days ? missed / days : null);
  const outcomes = new Map(inTerm.filter((r) => r.type === "outcome").map((r) => [r.studentId, r.result]));

  return {
    helped: students.length + waiting,
    waiting,
    students,
    fGrades: { students: compared.length, before: sum(compared, (s) => s.failedBefore), after: sum(compared, (s) => s.failedAfter) },
    missed: {
      students: attended.length,
      before: share(sum(attended, (s) => s.absences.before.missed), sum(attended, (s) => s.absences.before.days)),
      after: share(sum(attended, (s) => s.absences.after.missed), sum(attended, (s) => s.absences.after.days)),
    },
    kinds: count(Object.keys(HELP_KINDS), help.map((r) => r.kind)),
    outcomes: count(Object.keys(RESULTS), [...outcomes.values()]),
  };
}

const count = (keys, values) => keys.map((key) => [key, values.filter((v) => v === key).length]).filter(([, n]) => n > 0);

// Only classes with a grade both times, so a grade that disappears never looks like a class passed.
function failing(before, after) {
  const marksAfter = marksIn(after.inputs);
  const pairs = marksIn(before.inputs)
    .map((c) => [c.mark, marksAfter.find((x) => x.name === c.name)?.mark ?? null])
    .filter(([a, b]) => a !== null && b !== null);
  return {
    courses: pairs.length,
    failedBefore: pairs.filter(([a]) => isFailing(a, before.inputs.passingPercent)).length,
    failedAfter: pairs.filter(([, b]) => isFailing(b, after.inputs.passingPercent)).length,
  };
}

// Days absent only ever add up, so the fair "after" is the days since the earlier records.
function absences(before, after) {
  const after_ = absencesSince(before.inputs, after.inputs);
  return after_ && { before: { missed: before.inputs.daysAbsent, days: daysOf(before.inputs) }, after: after_ };
}

export const percent = (share) => `${Math.round(share * 1000) / 10}%`;

export function percentChange(before, after) {
  if (!before) return "not available";
  const change = Math.round(((after - before) / before) * 100);
  return change === 0 ? "no change" : `${change > 0 ? "up" : "down"} ${Math.abs(change)}%`;
}

export const CAUTION =
  "This shows what changed after help was given. It does not show that the help caused it, because students picked at a low point often improve without help.";

// Totals only. No names or IDs, so it can go into a report.
export function summaryText(results, term) {
  const { fGrades: f, missed: m } = results;
  const lines = [`Results for ${term}`, `Students helped: ${results.helped}`];
  if (f.students) lines.push(`F grades: ${f.before} before help, ${f.after} after (${percentChange(f.before, f.after)}). Students compared: ${f.students}.`);
  if (m.students) lines.push(`School days missed: ${percent(m.before)} before help, ${percent(m.after)} after (${percentChange(m.before, m.after)}). Students compared: ${m.students}.`);
  if (results.waiting) lines.push(`Not compared, because there are no records from both before and after help: ${results.waiting}`);
  if (results.kinds.length) lines.push(`Help recorded: ${results.kinds.map(([k, n]) => `${HELP_KINDS[k].toLowerCase()} ${n}`).join(", ")}`);
  if (results.outcomes.length) lines.push(`How the term ended, where recorded: ${results.outcomes.map(([k, n]) => `${RESULTS[k].toLowerCase()} ${n}`).join(", ")}`);
  return [...lines, CAUTION].join("\n");
}
