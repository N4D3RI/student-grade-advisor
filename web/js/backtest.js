// How the list would have done on a semester that is over.
// Everything returned is a count or a share, so it can be passed on without passing on a student.

import { markMargin } from "../scoring/facts.js";
import { isFailing } from "./changes.js";

const LISTS = [0.1, 0.2]; // list lengths to look at, as shares of all students
const SMALLEST_GROUP = 10; // smaller groups are left out, because totals about a few can point to one
const FEWEST = 10; // students who failed, and who did not, before the two lists are compared
const CHANCES = [0.1, 0.25, 0.5, 0.75, 1];

// What a counselor can do without this tool: most failing classes first, then the lowest mark.
function mostFailing(courses, passingMark) {
  const margins = courses.map((c) => markMargin(c.mark, passingMark)?.margin ?? null).filter((m) => m !== null);
  return margins.length ? margins.filter((m) => m < 0).length * 1000 - Math.min(...margins) : -Infinity;
}

// How many of the first `length` students failed. Students tied at the cut count in part.
function failedInFirst(rows, value, length) {
  const cut = [...rows].sort((a, b) => value(b) - value(a))[length - 1];
  const above = rows.filter((r) => value(r) > value(cut));
  const tied = rows.filter((r) => value(r) === value(cut));
  const failed = (list) => list.filter((r) => r.failed).length;
  return failed(above) + ((length - above.length) * failed(tied)) / tied.length;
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

// `scored` is what scoring made of the roster from partway through, and `finals` is a roster of final grades.
export function backtest({ students, settings }, scored, finals) {
  const { passingMark } = settings;
  const ended = new Map(finals.students.map((s) => [s.studentId, s.courses.filter((c) => c.mark !== null)]));
  const rows = students.flatMap(({ studentId, gradeLevel, courses }, i) => {
    const final = ended.get(studentId);
    if (!final?.length) return [];
    const { score, order, reasons } = scored.results[i];
    return [{ gradeLevel, failed: final.some((c) => isFailing(c.mark, passingMark)), urgency: score ?? -Infinity, order, sign: reasons.length > 0, simple: mostFailing(courses, passingMark) }];
  });

  const listed = rows.filter((r) => r.order !== null).length;
  const lengths = [...new Set(LISTS.map((share) => Math.min(listed, Math.ceil(share * rows.length))))].filter((n) => n > 0);
  const byOrder = (r) => (r.order === null ? -Infinity : -r.order);
  const failed = rows.filter((r) => r.failed);
  const longest = lengths.at(-1) ?? 0;
  const inLongest = new Set([...rows].sort((a, b) => byOrder(b) - byOrder(a)).slice(0, longest));
  const levels = [...new Set(rows.map((r) => r.gradeLevel).filter(Boolean))].sort((a, b) => a - b);
  const big = (g) => g.students >= SMALLEST_GROUP;

  return {
    version: scored.scorer.version,
    students: rows.length,
    failed: failed.length,
    unmatched: students.length - rows.length,
    noSign: failed.filter((r) => !r.sign).length,
    lists: lengths.map((length) => ({ length, list: failedInFirst(rows, byOrder, length), simple: failedInFirst(rows, (r) => r.simple, length) })),
    order: compareOrder(rows),
    byGrade: levels
      .map((level) => rows.filter((r) => r.gradeLevel === level))
      .map((group) => ({ level: group[0].gradeLevel, students: group.length, failed: group.filter((r) => r.failed).length, caught: group.filter((r) => r.failed && inLongest.has(r)).length }))
      .filter(big),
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

export function backtestText(result, { recordsDate, schoolDays, termDays, passingMark }, has) {
  const r = result;
  const points = (x) => Math.round(x * 1000) / 10;
  const lines = [
    "The check-in list on a past semester",
    `Scoring version ${r.version}. Records from ${recordsDate}${schoolDays ? `, about ${schoolDays} school days into a term of ${termDays ?? 90}` : ""}. Lowest passing grade ${passingMark}%. ${has.attendance ? "With" : "Without"} attendance.`,
    `Students: ${r.students}. Failed at least one class: ${r.failed}. Of those, no warning sign in these records: ${r.noSign}.`,
    ...r.lists.map((l) => `First ${l.length} students: ${Math.round(l.list)} failed a class. With the most Fs first: ${Math.round(l.simple)}.`),
  ];
  if (r.order) lines.push(`A student who failed ranked above one who did not: ${points(r.order.list)}%. With the most Fs first: ${points(r.order.simple)}%. Margin of error on the difference: ${points(r.order.margin)}.`);
  for (const g of r.byGrade) lines.push(`Grade ${g.level}: ${g.students} students, ${g.failed} failed, ${g.caught} of them in the first ${r.lists.at(-1)?.length ?? 0}.`);
  if (r.chances.length) lines.push(`Failed, by the scoring's own estimate: ${r.chances.map((c) => `${whole(c.from)} to ${whole(c.to)}: ${c.failed} of ${c.students}`).join(", ")}.`);
  return [...lines, `Totals only. Groups under ${SMALLEST_GROUP} students are left out.`].join("\n");
}
