// How well the scoring would have done on a semester that is over.
// Everything returned is a count or a share, so it can be passed on without passing on a student.
//
// What is tested is the prediction, so students are sorted by how likely scoring took them to
// fail. A week's list uses the same estimates, but also looks at who a check-in can still help.

import { markMargin, semesterMark } from "../scoring/facts.js";
import { RULESET } from "../scoring/rules.js";
import { isFailing } from "./changes.js";
import { contextOf, marksIn, usualTermDays } from "./periods.js";
import { spanOf } from "./schoolyear.js";

const LISTS = [0.1, 0.2]; // list lengths to look at, as shares of all students
const SMALLEST_GROUP = 10; // smaller groups are left out, because totals about a few can point to one
const FEWEST = 10; // students who failed, and who did not, before the two lists are compared
const CHANCES = [0.1, 0.25, 0.5, 0.75, 1];
export const NARROW = 5; // points below passing. Someone this close in every class they failed was still in reach.

// What a counselor can do without this tool: most failing classes first, then the lowest mark.
function mostFailing(courses, passingMark) {
  const margins = courses.map((c) => markMargin(c.mark, passingMark)?.margin ?? null).filter((m) => m !== null);
  return margins.length ? margins.filter((m) => m < 0).length * 1000 - Math.min(...margins) : -Infinity;
}

// The same before there are any grades: most classes failed last semester first, then the lowest GPA.
function mostFailedBefore({ gpa = null, failedClasses = null, courses = [] } = {}, passingMark) {
  const failed = failedClasses ?? (courses.length ? courses.filter((c) => isFailing(c.mark, passingMark)).length : null);
  return failed === null && gpa === null ? -Infinity : (failed ?? 0) * 1000 - (gpa ?? 0);
}

// true when a student failed something, but nothing by more than NARROW points. A letter does not
// say by how much, so then it is null.
function failedNarrowly(marks, passingMark) {
  const failing = marks.map((m) => markMargin(m, passingMark)).filter((m) => m !== null && m.margin < 0);
  if (failing.some((m) => m.percent === null)) return null;
  return failing.length > 0 && failing.every((m) => m.margin >= -NARROW);
}

// How many of the first `length` students `test` holds for. Students tied at the cut count in part.
function inFirst(rows, value, length, test = (r) => r.failed) {
  const cut = [...rows].sort((a, b) => value(b) - value(a))[length - 1];
  const above = rows.filter((r) => value(r) > value(cut));
  const tied = rows.filter((r) => value(r) === value(cut));
  const count = (list) => list.filter(test).length;
  return count(above) + ((length - above.length) * count(tied)) / tied.length;
}

// For each student who failed, the share of the others ranked below them, and the reverse.
function wins(failed, passed, value) {
  const beats = (a, b) => (value(a) > value(b) ? 1 : value(a) === value(b) ? 0.5 : 0);
  const mean = (list) => list.reduce((sum, x) => sum + x, 0) / list.length;
  return { failed: failed.map((a) => mean(passed.map((b) => beats(a, b)))), passed: passed.map((b) => mean(failed.map((a) => beats(a, b)))) };
}

// The share of pairs each list puts in the right order, and how far chance could move the difference.
function compareOrder(rows) {
  const failed = rows.filter((r) => r.failed);
  const passed = rows.filter((r) => !r.failed);
  if (failed.length < FEWEST || passed.length < FEWEST) return null;
  const [ours, simple] = [wins(failed, passed, (r) => r.urgency), wins(failed, passed, (r) => r.simple)];
  const mean = (list) => list.reduce((sum, x) => sum + x, 0) / list.length;
  const spread = (group) => {
    const gaps = ours[group].map((x, i) => x - simple[group][i]);
    const middle = mean(gaps);
    return gaps.reduce((sum, g) => sum + (g - middle) ** 2, 0) / (gaps.length - 1) / gaps.length;
  };
  // DeLong's method for two orderings of the same students.
  return { list: mean(ours.failed), simple: mean(simple.failed), margin: 2 * Math.sqrt(spread("failed") + spread("passed")) };
}

// A roster of final grades with one for each class. Where a file only has the grades of the grading
// periods, that is their average.
export function settled(finals) {
  const oneMark = ({ name, mark, earlier }) => ({ name, mark: earlier ? semesterMark({ mark, earlier }, { periodOver: true, passingPercent: finals.settings.passingMark }, RULESET.settings) : mark });
  return { ...finals, students: finals.students.map((s) => ({ ...s, courses: s.courses.map(oneMark) })) };
}

// The final grades of each student who has any.
export const finalMarks = (finals) => new Map(finals.students.map((s) => [s.studentId, s.courses.map((c) => c.mark).filter((mark) => mark !== null)]).filter(([, marks]) => marks.length));

// Whether the grades from partway through are the final ones themselves. Any list made from them looks right.
export function isFinalAlready({ students }, finals) {
  const ended = new Map(finals.students.map((s) => [s.studentId, new Map(s.courses.map((c) => [c.name, c.mark]))]));
  const pairs = students.flatMap((s) => s.courses.map((c) => [c.mark, ended.get(s.studentId)?.get(c.name) ?? null])).filter((pair) => !pair.includes(null));
  return pairs.length >= 20 && pairs.filter(([a, b]) => a === b).length >= 0.98 * pairs.length;
}

// `scored` is what scoring made of the roster from partway through, and `finals` is a roster of final grades.
export function backtest({ students, settings }, scored, finals) {
  const { passingMark } = settings;
  const ended = finalMarks(finals);
  const context = contextOf(settings);
  const marks = (student) => marksIn({ ...context, ...student });
  const early = !students.some((s) => marks(s).some((c) => c.mark !== null));
  const rows = students.flatMap((student, i) => {
    const { studentId, gradeLevel } = student;
    const final = ended.get(studentId);
    if (!final) return [];
    const { score, reach, beyond, order, reasons } = scored.results[i];
    return [{
      gradeLevel,
      failed: final.some((mark) => isFailing(mark, passingMark)),
      narrow: failedNarrowly(final, passingMark),
      urgency: score ?? -Infinity,
      reach: reach ?? -Infinity,
      beyond,
      listed: order !== null,
      sign: reasons.length > 0,
      simple: early ? mostFailedBefore(student.prior, passingMark) : mostFailing(marks(student), passingMark),
    }];
  });

  const listed = rows.filter((r) => r.listed).length;
  const lengths = [...new Set(LISTS.map((share) => Math.min(listed, Math.ceil(share * rows.length))))].filter((n) => n > 0);
  const byUrgency = (r) => (r.listed ? r.urgency : -Infinity);
  const byReach = (r) => (r.listed ? r.reach : -Infinity);
  const bySimple = (r) => r.simple;
  const narrowly = (value) => inFirst(rows, value, lengths[0], (r) => r.narrow);
  const failed = rows.filter((r) => r.failed);
  const beyond = rows.filter((r) => r.beyond);
  const longest = lengths.at(-1) ?? 0;
  const inLongest = new Set([...rows].sort((a, b) => byUrgency(b) - byUrgency(a)).slice(0, longest));
  const levels = [...new Set(rows.map((r) => r.gradeLevel).filter(Boolean))].sort((a, b) => a - b);
  const big = (g) => g.students >= SMALLEST_GROUP;

  return {
    version: scored.scorer.version,
    early, // nobody had a grade yet
    students: rows.length,
    failed: failed.length,
    unmatched: students.length - rows.length,
    noSign: failed.filter((r) => !r.sign).length,
    lists: lengths.map((length) => ({ length, list: inFirst(rows, byUrgency, length), simple: inFirst(rows, bySimple, length) })),
    order: compareOrder(rows),
    byGrade: levels
      .map((level) => rows.filter((r) => r.gradeLevel === level))
      .map((group) => ({ level: group[0].gradeLevel, students: group.length, failed: group.filter((r) => r.failed).length, caught: group.filter((r) => r.failed && inLongest.has(r)).length }))
      .filter(big),
    // Do the students a check-in is said to be able to help come close to passing in the end, and
    // do those said to need more than one fail? Neither has been tested at a US school.
    narrow: lengths[0] >= SMALLEST_GROUP && rows.every((r) => r.narrow !== null)
      ? { length: lengths[0], failed: inFirst(rows, byReach, lengths[0]), reach: narrowly(byReach), list: narrowly(byUrgency), simple: narrowly(bySimple) }
      : null,
    beyond: beyond.length >= SMALLEST_GROUP ? { students: beyond.length, failed: beyond.filter((r) => r.failed).length } : null,
    // Scoring's own chance of failing a class, against what happened. It is never shown for one
    // student, and these totals are what it would take to change that.
    chances: CHANCES.map((to, i) => {
      const group = rows.filter((r) => r.urgency > -Infinity && 1 - Math.exp(-r.urgency) <= to && 1 - Math.exp(-r.urgency) > (CHANCES[i - 1] ?? -1));
      return { from: CHANCES[i - 1] ?? 0, to, students: group.length, failed: group.filter((r) => r.failed).length };
    }).filter(big),
  };
}

// "better", "same", "worse", or null when too few students failed to tell.
export function verdict({ order }) {
  if (!order) return null;
  const gap = order.list - order.simple;
  return gap > order.margin ? "better" : gap < -order.margin ? "worse" : "same";
}

const whole = (share) => `${Math.round(share * 100)}%`;

// `learned` is what came of learning from an earlier semester, and `helped` how many students the
// counselor helped, if either is known.
export function backtestText(result, { recordsDate, schoolDays, termDays, passingMark, wholeYear, trimester }, has, { learned = null, helped = 0 } = {}) {
  const r = result;
  const span = spanOf({ wholeYear, trimester });
  const points = (x) => Math.round(x * 1000) / 10;
  const most = `the most Fs ${r.early ? `last ${span} ` : ""}first`;
  const lines = [
    `Check-in scoring on a past ${span}`,
    `Scoring version ${r.version}. Records from ${recordsDate}${schoolDays ? `, about ${schoolDays} school ${schoolDays === 1 ? "day" : "days"} into a term of ${termDays ?? usualTermDays({ wholeYear, trimester }) ?? RULESET.settings.termDays}` : ""}. Lowest passing grade ${passingMark}%. ${has.attendance ? "With" : "Without"} attendance.`,
    `Students: ${r.students}. Failed at least one class: ${r.failed}. Of those, no warning sign in these records: ${r.noSign}.${helped ? ` Got help during the ${span}: ${helped}.` : ""}`,
    ...r.lists.map((l) => `First ${l.length} students by chance of failing: ${Math.round(l.list)} failed a class. With ${most}: ${Math.round(l.simple)}.`),
  ];
  if (r.order) lines.push(`A student who failed ranked above one who did not: ${points(r.order.list)}%. With ${most}: ${points(r.order.simple)}%. Margin of error on the difference: ${points(r.order.margin)}.`);
  if (r.narrow) {
    const { length, failed, reach, list, simple } = Object.fromEntries(Object.entries(r.narrow).map(([key, n]) => [key, Math.round(n)]));
    lines.push(`First ${length} students by what a check-in could change: ${failed} failed a class. Failed by ${NARROW} points or less in every class they failed: ${reach}, against ${list} of the first ${length} by chance of failing and ${simple} with ${most}.`);
  }
  if (r.beyond) lines.push(`Marked as likely to need more than a check-in: ${r.beyond.students}, of whom ${r.beyond.failed} failed a class.`);
  for (const g of r.byGrade) lines.push(`Grade ${g.level}: ${g.students} students, ${g.failed} failed, ${g.caught} of them in the first ${r.lists.at(-1)?.length ?? 0}.`);
  if (r.chances.length) lines.push(`Failed, by the scoring's own estimate: ${r.chances.map((c) => `${whole(c.from)} to ${whole(c.to)}: ${c.failed} of ${c.students}`).join(", ")}.`);
  if (learned) {
    const { from, higher, sharper, together, tested: t } = learned;
    lines.push(`Learned from ${from.length} earlier ${span}${from.length === 1 ? "" : "s"}: higher ${higher}, sharper ${sharper}, together ${together}. Tried out on ${t.students} students of a later one, of whom ${t.failed} failed a class: expected ${t.before.named} to fail without it and ${t.after.named} with it, ${Math.round(t.before.right)} and ${Math.round(t.after.right)} of them right. Gain ${t.gain.toFixed(3)}, standard error ${t.error.toFixed(3)}.`);
  }
  return [...lines, `Totals only. Groups under ${SMALLEST_GROUP} students are left out.`].join("\n");
}
