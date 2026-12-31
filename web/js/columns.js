// Works out which column holds what. The counselor always sees and can change the result.

import { FileProblem, parseCsv } from "./csv.js";
import { periodOf, planPeriods } from "./schoolyear.js";

export const FIELDS = [
  { key: "studentId", label: "Student ID", names: ["student id", "studentid", "student number", "student no", "id", "local id", "sis id", "pupil id", "id number", "perm id", "permanent id", "sis number", "student id number"] },
  { key: "name", label: "Student name", names: ["student name", "student", "name", "full name", "pupil name", "last first", "lastfirst"] },
  { key: "firstName", label: "First name", names: ["first name", "firstname", "first", "given name"] },
  { key: "lastName", label: "Last name", names: ["last name", "lastname", "last", "surname", "family name"] },
  { key: "gradeLevel", label: "Grade level", names: ["grade level", "gradelevel", "year level", "grade lvl", "grd lvl"] },
  { key: "course", label: "Class", names: ["course", "class", "course name", "class name", "subject", "course title", "section"] },
  { key: "grade", label: "Class grade", names: ["current grade", "course grade", "class grade", "percent", "percentage", "average", "mark", "score", "final grade", "current average", "grade percent", "letter grade", "course average", "class average", "quarter grade", "semester grade", "semester average", "progress grade", "midterm grade", "numeric grade"] },
  { key: "period", label: "Grading period", names: ["grading period", "marking period", "reporting period", "store code", "storecode", "term code", "term", "term name", "grading task", "task name", "semester", "quarter", "trimester", "cycle", "final grade name"] },
  { key: "earlierGrade", label: "Grade earlier this semester", names: [] },
  { key: "earlierGrade2", label: "Another grade earlier this semester", names: [] },
  { key: "daysAbsent", label: "Days absent", names: ["days absent", "absences", "absent", "total absences", "absent days", "absence days"] },
  { key: "daysEnrolled", label: "School days so far", names: ["days enrolled", "days enroled", "enrolled days", "membership days", "days in membership", "school days", "days possible", "total days"] },
  { key: "attendanceRate", label: "Attendance percent", names: ["attendance rate", "attendance", "attendance percent", "attendance percentage", "ada", "percent present"] },
  { key: "gpa", label: "GPA before this semester", names: ["gpa", "cumulative gpa", "cum gpa", "overall gpa", "unweighted gpa", "cumulative unweighted gpa", "prior gpa", "previous gpa", "last year gpa", "last year s gpa", "gpa last year"] },
  { key: "lastGrade", label: "Grade last semester", names: ["last semester grade", "grade last semester", "previous semester grade", "prior semester grade", "last semester s grade"] },
  { key: "failedClasses", label: "Classes failed last semester", names: ["classes failed last semester", "courses failed last semester", "classes failed", "courses failed", "failed classes", "failed courses", "prior failures"] },
];

// Some exports write a header as "student.lastName" or "[1]Student_Number".
const plain = (s) => s.replace(/^\[\d+\]|^\w+\.(?=\w)/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/%/g, " percent").replace(/[^a-z0-9]+/g, " ").trim();
const isLevel = (v) => /^0?([6-9]|1[0-2])(th)?$/i.test(v);

function fieldFor(header, values) {
  const h = plain(header);
  if (h === "grade") {
    // "Grade" means year in some exports and marks in others. The values tell them apart.
    const filled = values.filter(Boolean);
    return filled.length && filled.every(isLevel) ? "gradeLevel" : "grade";
  }
  return FIELDS.find((f) => f.names.includes(h))?.key;
}

// Passed, left, or never graded. The class cannot be failed, so it is not counted at all.
export const NOT_GRADED = new Set(["P", "PASS", "W", "WD", "NG", "CR", "EX"]);

const cell = (row, i) => (row.cells[i] ?? "").trim();
const isPercent = (v) => /^\d+(\.\d+)?\s*%?$/.test(v) && parseFloat(v) <= 120;
const isLetter = (v) => /^([A-D][+-]?|[EF])$/i.test(v);
const isGrade = (v) => isPercent(v) || isLetter(v);
// Zeros do not say that a column has percentages. Some systems fill in 0 beside a letter.
const percents = (rows, i) => rows.filter((r) => isPercent(cell(r, i)) && parseFloat(cell(r, i)) > 0).length;

export function guessMapping(headers, rows) {
  const mapping = Object.fromEntries(FIELDS.map((f) => [f.key, -1]));
  headers.forEach((header, i) => {
    const key = fieldFor(header, rows.map((r) => r.cells[i] ?? ""));
    // Percentages say more than letters, so a file with both uses the percentages.
    if (key && (mapping[key] === -1 || (key === "grade" && percents(rows, i) > percents(rows, mapping.grade)))) mapping[key] = i;
  });
  if (mapping.period >= 0 && !periodRows({ headers, rows, mapping }).length) mapping.period = -1;
  return mapping;
}

// Beside a letter, a percent can be blank or 0 because nobody entered one. Then the letter says more.
function fillFromLetters({ headers, rows }) {
  const pairs = new Map();
  headers.forEach((header, i) => {
    const period = periodOf(header);
    const key = period ? nameOf(period) : fieldFor(header, rows.map((r) => cell(r, i))) === "grade" ? "grade" : null;
    if (key) pairs.set(key, [...(pairs.get(key) ?? []), i]);
  });
  for (const columns of pairs.values()) {
    const most = (test) => columns.map((i) => [rows.filter((r) => test(cell(r, i))).length, i]).sort((a, b) => b[0] - a[0])[0];
    const [[, percent], [letters, letter]] = [most((v) => isPercent(v) && parseFloat(v) > 0), most(isLetter)];
    if (letter === percent || !letters) continue;
    for (const { cells } of rows) {
      const [number, text] = [(cells[percent] ?? "").trim(), (cells[letter] ?? "").trim()];
      if ((number === "" || parseFloat(number) === 0) && (/^[A-D][+-]?$/i.test(text) || NOT_GRADED.has(text.toUpperCase()) || (number === "" && isLetter(text)))) cells[percent] = text;
    }
  }
}

// ---- Grading periods. A file can have a column for each, such as Q1, Q2 and S1, or a row for each.

const nameOf = ({ kind, n }) => `${kind} ${n ?? ""}`.trim();

// The columns with the grades of one period. With a letter and a percent for the same one, the percent.
function periodColumns({ headers, rows, mapping }) {
  const found = new Map();
  // Without a class these could be totals, such as days absent in each quarter.
  if (mapping.course >= 0) headers.forEach((header, key) => {
    const period = periodOf(header);
    if (!period) return;
    const values = rows.map((r) => cell(r, key)).filter(Boolean);
    const filled = values.filter(isGrade).length;
    const [same, sure] = [found.get(nameOf(period)), percents(rows, key)];
    if (filled >= values.length / 2 && !(same?.sure >= sure)) found.set(nameOf(period), { ...period, key, filled, sure });
  });
  return [...found.values()];
}

// The period a row is about. A bare 2 under "Quarter" is quarter 2.
function periodIn({ headers, mapping }, row) {
  const text = cell(row, mapping.period);
  return periodOf(/^\d$/.test(text) ? `${headers[mapping.period]} ${text}` : text);
}

function periodRows(table) {
  const { rows, mapping } = table;
  const found = new Map();
  let other = 0;
  for (const row of rows) {
    const period = periodIn(table, row);
    if (!period) {
      if (cell(row, mapping.period)) other++;
      continue;
    }
    const key = nameOf(period);
    if (!found.has(key)) found.set(key, { ...period, key, label: cell(row, mapping.period), filled: 0, rows: 0 });
    found.get(key).rows++;
    if (isGrade(cell(row, mapping.grade))) found.get(key).filled++;
  }
  const all = [...found.values()];
  return all.reduce((sum, p) => sum + p.rows, 0) > other ? all : [];
}

// Works out which grades are the newest, and where the ones from before are. `when` has the date of
// the records, `over` for a semester that has ended, and `final` for the file with its final grades.
// `now` is the column or the period the counselor chose for the newest grades.
export function usePeriods(table, when = {}) {
  const m = table.mapping;
  table.periods = null;
  if (m.period >= 0) {
    const found = periodRows(table);
    const plan = planPeriods(found, when);
    if (when.final) Object.assign(plan, { now: when.now ?? plan.final ?? plan.now, earlier: [], last: null });
    if (found.length) table.periods = { ...plan, found };
    return;
  }
  const found = periodColumns(table);
  if (!found.some((p) => p.filled)) return;
  const plan = planPeriods(found, when);
  const kindOf = (key) => found.find((p) => p.key === key)?.kind;
  const filled = (key) => table.rows.filter((r) => isGrade(cell(r, key))).length;
  // A column with a name such as "Current grade" or "Midterm grade".
  const headers = table.headers.map((h, i) => (kindOf(i) === "year" ? "" : h));
  const byName = guessMapping(headers, table.rows);
  const named = when.now ?? byName.grade;
  if (when.final) {
    m.grade = when.now ?? plan.final ?? m.grade;
    return;
  }
  // It is taken at its word, unless it is mostly empty or the file has every period of a semester that ended.
  const useNamed = named >= 0 && [undefined, "exam", "year"].includes(kindOf(named)) && (when.now !== undefined || kindOf(plan.now) === "year" || (!when.over && filled(named) >= 0.8 * filled(plan.now)));
  m.grade = useNamed ? named : plan.now;
  [m.earlierGrade, m.earlierGrade2] = useNamed ? [-1, -1] : [plan.earlier[0] ?? -1, plan.earlier[1] ?? -1];
  m.lastGrade = byName.lastGrade >= 0 ? byName.lastGrade : (plan.last ?? -1);
  if (!useNamed) table.periods = { ...plan, found: [] };
}

// What a row's grade is, in a file with a row for each period: "now", "last", "year" when the class is
// graded for the whole year, a number for the first or second earlier one, or null when it is not used.
export function useOfRow(table) {
  const { now, earlier, last, found } = table.periods;
  const uses = new Map(found.map(({ key, kind }) => [key, key === now ? "now" : key === last ? "last" : earlier.includes(key) ? earlier.indexOf(key) : kind === "year" ? "year" : null]));
  return (row) => {
    const period = periodIn(table, row);
    // A class with no period named is graded like any other.
    return period ? uses.get(nameOf(period)) : "now";
  };
}

// `source` is the text of a file, or the rows of a sheet.
export function readTable(name, source) {
  const all = typeof source === "string" ? parseCsv(source) : source;
  // Some systems print a school name or date above the real header row.
  const score = (row) => row.cells.filter((c) => fieldFor(c, [])).length;
  let at = 0;
  all.slice(0, 10).forEach((row, i) => {
    if (score(row) > score(all[at])) at = i;
  });
  const rows = all.slice(at + 1);
  if (!rows.length) throw new FileProblem(`${name} has no student rows.`);
  const headers = all[at].cells.map((c, i) => c || `Column ${i + 1}`);
  fillFromLetters({ headers, rows });
  return { name, headers, rows, mapping: guessMapping(headers, rows), periods: null };
}

// The tables in a file. A workbook has one for each sheet with student IDs. If it has none, its first
// sheet is used, so that the counselor can choose the columns.
export function readTables({ name, text, sheets }) {
  if (!sheets) return [readTable(name, text)];
  const tables = sheets.flatMap((s) => {
    try {
      return [readTable(sheets.length > 1 ? `${name}, ${s.name}` : name, s.rows)];
    } catch (error) {
      if (error instanceof FileProblem) return []; // a sheet with notes or a title
      throw error;
    }
  });
  const listed = tables.filter((t) => t.mapping.studentId >= 0 && Object.values(t.mapping).filter((i) => i >= 0).length > 1);
  if (!tables.length) throw new FileProblem(`${name} has no student rows.`);
  return listed.length ? listed : tables.slice(0, 1);
}

// Returns a sentence for each thing that stops the file being read.
export function mappingProblems(tables, settings) {
  const problems = [];
  const has = (t, key) => t.mapping[key] >= 0;
  for (const t of tables) {
    if (!has(t, "studentId")) {
      problems.push(`${t.name}: choose the student ID column. Names alone can mix up two students.`);
    }
    if (!["grade", "earlierGrade", "daysAbsent", "attendanceRate", "gpa", "lastGrade", "failedClasses"].some((key) => has(t, key))) {
      problems.push(`${t.name}: choose a class grade or an attendance column.`);
    }
    if (needsSchoolDays([t]) && t.mapping.attendanceRate < 0 && !(settings.schoolDays > 0)) {
      problems.push(`${t.name}: enter the number of school days so far, so days absent can be compared.`);
    }
  }
  return problems;
}

export const needsSchoolDays = (tables) =>
  tables.some((t) => (t.mapping.daysAbsent >= 0 || t.mapping.attendanceRate >= 0) && t.mapping.daysEnrolled < 0);
