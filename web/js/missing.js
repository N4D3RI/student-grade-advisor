// Work that was not handed in, from a file with a row for each assignment or a number for each class.
// Scoring does not use it, because the grade already shows it. It is for the counselor and the family.

import { cell, isPercent } from "./cells.js";
import { dateReader } from "./days.js";

const MISSING = /\bmiss(ing|ed)?\b|\bnot (handed|turned) in\b|\b(not |un)submitted\b|\bno submission\b|^(m|msg|nhi|nti)$/i;
const YES = /^(y|yes|t|true|x|1)$/i;

export const listsAssignments = ({ mapping: m }) => m.assignment >= 0;
export const tellsMissing = ({ mapping: m }) => m.assignment >= 0 || m.missingCount >= 0;

// The rows that are about missing work. A flag decides where there is one, and then a word in place of the
// score. A list with no score above 0 has nothing but missing work in it. In a file with the scores of all
// assignments a blank may just not be graded yet, so there it does not count.
export function missingRows({ headers, rows, mapping: m }) {
  const filled = (i) => i >= 0 && rows.some((r) => cell(r, i));
  if (filled(m.workStatus)) {
    const named = /miss/i.test(headers[m.workStatus]);
    return rows.filter((r) => MISSING.test(cell(r, m.workStatus)) || (named && YES.test(cell(r, m.workStatus))));
  }
  const score = (r) => cell(r, m.workScore);
  const said = m.workScore >= 0 ? rows.filter((r) => MISSING.test(score(r))) : [];
  if (said.length) return said;
  const scored = rows.filter((r) => isPercent(score(r)) && parseFloat(score(r)) > 0);
  return m.workScore >= 0 && scored.length > rows.length / 50 ? [] : rows;
}

// What a file says about each student's missing work, as [{ id, course, count, name, due }]. Work that is
// not due yet is left out. `due` is null where the file has no date.
export function missingIn(table, { recordsDate }) {
  const { rows, mapping: m } = table;
  const about = (row) => ({ id: cell(row, m.studentId), course: cell(row, m.course) });
  if (!listsAssignments(table)) {
    return rows.map((row) => ({ ...about(row), count: Number(cell(row, m.missingCount)), name: "", due: null })).filter(({ count }) => Number.isInteger(count) && count > 0);
  }
  const read = dateReader(rows.map((r) => cell(r, m.dueDate)));
  return missingRows(table)
    .map((row) => ({ ...about(row), count: 1, name: cell(row, m.assignment), due: read(cell(row, m.dueDate)) }))
    .filter(({ due }) => due === null || due <= recordsDate);
}

// One entry for each class, the one with the most missing first, with the newest assignments by name.
export function byClass(missing) {
  const classes = [...Map.groupBy(missing, (w) => w.course)].map(([course, all]) => {
    const named = [...new Map(all.filter((w) => w.name).map((w) => [`${w.name} ${w.due}`, w])).values()].sort((a, b) => (b.due ?? "").localeCompare(a.due ?? ""));
    return { course, count: named.length || Math.max(...all.map((w) => w.count)), newest: named.slice(0, 3).map(({ name, due }) => ({ name, due })) };
  });
  return classes.sort((a, b) => b.count - a.count);
}
