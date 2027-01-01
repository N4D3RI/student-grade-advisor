// Works out which column holds what. The counselor always sees and can change the result.

import { NOT_GRADED, NO_GRADE, cell, isGrade, isLetter, isPercent, percents, plain } from "./cells.js";
import { FileProblem, parseCsv } from "./csv.js";
import { dateReader } from "./days.js";
import { namesWholeYear, periodOf, planPeriods } from "./schoolyear.js";
import { classColumns, hasClassColumns, useClassColumns } from "./wide.js";

// Better than nothing for telling one class from another.
const NUMBERED = ["course code", "course number", "course id", "section", "section number"];

// Grades from finished grading periods, the oldest first. A year of six weeks has five before the last.
export const EARLIER = ["earlierGrade", "earlierGrade2", "earlierGrade3", "earlierGrade4", "earlierGrade5"];

// For each, the better names come first, for files that have more than one of them. `like` is for names
// that are not in the list. The counselor sees every guess.
export const FIELDS = [
  { key: "studentId", label: "Student ID", names: ["student sis", "sis user id", "student number", "student id", "student id number", "student no", "studentid", "sis number", "sis id", "perm id", "permanent id", "local id", "local student id", "pupil id", "pupil number", "other id", "id number", "id"], like: /\b(student|stu|pupil|sis|perm|local|school) ?(id|num|number|no|nbr|identifier)\b|^id (no|num|number)$/ },
  { key: "name", label: "Student name", names: ["student name", "full name", "student full name", "pupil name", "name last first", "last first", "lastfirst", "student", "name"], like: /\b(student|pupil|stu|full|last first) (full )?name\b|^name\b/ },
  { key: "firstName", label: "First name", names: ["first name", "firstname", "student first name", "given name", "first"], like: /\bfirst name\b/ },
  { key: "lastName", label: "Last name", names: ["last name", "lastname", "student last name", "surname", "family name", "last"], like: /\blast name\b/ },
  { key: "gradeLevel", label: "Grade level", names: ["grade level", "gradelevel", "student grade level", "current grade level", "year level", "grade lvl", "grd lvl", "gr lvl", "gr level", "grd", "gr", "year in school"], like: /\b(grade|gr|grd) ?(level|lvl)\b/ },
  { key: "course", label: "Class", names: ["course name", "class name", "course title", "class title", "course description", "class description", "course desc", "course short description", "course long name", "course", "class", "subject", ...NUMBERED], like: /\b(course|class|subject|section)\b.*\b(name|title|desc|description)\b/ },
  { key: "grade", label: "Class grade", names: ["current grade", "course grade", "class grade", "percent", "percentage", "average", "mark", "score", "current score", "current percent", "current mark", "posted grade", "in progress grade", "final grade", "final score", "final percent", "current average", "grade percent", "letter grade", "course average", "class average", "quarter grade", "semester grade", "semester average", "progress grade", "midterm grade", "numeric grade"], like: /\b(current|running|overall|progress|posted|class|course|calculated)\b.*\b(grade|percent|pct|score|average|avg|mark)\b/ },
  { key: "period", label: "Grading period", names: ["grading period", "marking period", "reporting period", "store code", "storecode", "term code", "term", "term name", "grading task", "task name", "semester", "quarter", "trimester", "cycle", "final grade name"] },
  ...EARLIER.map((key, i) => ({ key, label: i ? "Another earlier grading period" : "Earlier grading period", names: [] })),
  // Before the two about this year, whose patterns would take these names too.
  { key: "lastAttendance", label: "Attendance last year", names: ["attendance last year", "last year attendance", "last year s attendance", "prior year attendance", "previous year attendance", "days absent last year", "absences last year", "last year absences", "prior year absences"], like: /\b(last|prior|previous|prev) (school )?(year|yr)\b.*\b(attendance|attended|present|ada|abs(ent|ences?)?)\b|\b(attendance|attended|present|ada|abs(ent|ences?)?)\b.*\b(last|prior|previous|prev) (school )?(year|yr)\b/ },
  { key: "daysAbsent", label: "Days absent", names: ["days absent", "absent days", "absence days", "total days absent", "total absences", "absences", "absent", "days abs", "abs"], like: /\b(days?|total|ytd|full|number|sum|count)\b.*\babs(ent|ences?)?\b|\babs(ent|ences?)?\b.*\b(days?|total|ytd|count)\b/ },
  { key: "daysEnrolled", label: "School days so far", names: ["days enrolled", "days enroled", "enrolled days", "membership days", "days in membership", "days of membership", "days membership", "membership", "school days", "days possible", "possible days", "days scheduled", "total days"], like: /\bdays?\b.*\b(enrolled|membership|possible|scheduled)\b|\b(enrolled|membership|possible|scheduled)\b.*\bdays?\b/ },
  { key: "attendanceRate", label: "Attendance percent", names: ["attendance rate", "attendance percent", "attendance percentage", "percent present", "percent attendance", "percent attended", "ada", "ada percent", "attendance"], like: /\b(attendance|present|attended|ada)\b.*\b(rate|percent|percentage|pct)\b|\b(rate|percent|percentage|pct)\b.*\b(attendance|present|attended)\b/ },
  { key: "absenceDate", label: "Date of each absence", names: ["attendance date", "absence date", "att date", "date absent", "absent date", "calendar date", "date"] },
  { key: "absenceCode", label: "Attendance code", names: ["attendance description", "absence description", "attendance code description", "code description", "att description", "attendance type", "absence type", "attendance status", "attendance code", "absence code", "att code", "status", "code", "type", "attendance", "absent", "absence reason", "reason", "excuse", "description"] },
  { key: "classPeriod", label: "Class period", names: ["class period", "attendance period", "period number", "period name", "period", "per", "hour", "block"] },
  { key: "gpa", label: "GPA before this semester", names: ["cumulative unweighted gpa", "cumulative gpa", "cum gpa", "overall gpa", "prior gpa", "previous gpa", "last year gpa", "last year s gpa", "gpa last year", "unweighted gpa", "gpa"], like: /\bgpa\b/ },
  { key: "lastGrade", label: "Grade last semester", names: ["last semester grade", "grade last semester", "previous semester grade", "prior semester grade", "last semester s grade"] },
  { key: "failedClasses", label: "Classes failed last semester", names: ["classes failed last semester", "courses failed last semester", "classes failed", "courses failed", "failed classes", "failed courses", "prior failures"] },
];

const isLevel = (v) => /^0?([6-9]|1[0-2])(th)?$/i.test(v);

// Where a header is in the names of a field, or -1. "studentnumber" is "student number".
const rankOf = (field, h) => field.names.findIndex((n) => n === h || n.replace(/ /g, "") === h.replace(/ /g, ""));

function fieldFor(header, values) {
  const h = plain(header);
  if (h === "grade") {
    // "Grade" means year in some exports and marks in others. The values tell them apart.
    const filled = values.map((v) => v.trim()).filter(Boolean);
    return filled.length && filled.filter(isLevel).length >= 0.9 * filled.length ? "gradeLevel" : "grade";
  }
  // A percent of days missed is the opposite of attendance, and a teacher's name is not a student's.
  if (/\babs/.test(h) && /\b(percent|percentage|pct|rate)\b/.test(h)) return undefined;
  if (/\b(teachers?|staff|counselors?|parents?|guardians?|contacts?|school name|state)\b/.test(h)) return undefined;
  const field = FIELDS.find((f) => rankOf(f, h) >= 0) ?? FIELDS.find((f) => f.like?.test(h));
  // A guess from part of a name also has to look right.
  if (field?.key === "grade" && rankOf(field, h) < 0 && values.some((v) => v && !isGrade(v.trim()) && !NOT_GRADED.has(v.trim().toUpperCase()) && !NO_GRADE.has(v.trim().toUpperCase()))) return undefined;
  return field?.key;
}

export function guessMapping(headers, rows) {
  const mapping = Object.fromEntries(FIELDS.map((f) => [f.key, -1]));
  const rank = (key, i) => {
    const at = rankOf(FIELDS.find((f) => f.key === key), plain(headers[i]));
    return at < 0 ? 99 : at;
  };
  headers.forEach((header, i) => {
    const key = fieldFor(header, rows.map((r) => r.cells[i] ?? ""));
    if (!key) return;
    // Percentages say more than letters, so a file with both uses the percentages.
    const better = () => (key === "grade" ? percents(rows, i) > percents(rows, mapping.grade) : key !== "gradeLevel" && rank(key, i) < rank(key, mapping[key]));
    // An empty column says nothing, whatever its name.
    if (mapping[key] === -1 || (better() && rows.some((r) => cell(r, i)))) mapping[key] = i;
  });
  if (mapping.period >= 0 && !periodRows({ headers, rows, mapping }).length) mapping.period = -1;
  matchDays(headers, rows, mapping);
  return mapping;
}

// Finds out whether a file has a row for each absence. A date beside grades or totals is something else.
function matchDays(headers, rows, m) {
  const valuesIn = (i) => (i < 0 ? [] : rows.map((r) => cell(r, i)).filter(Boolean));
  const dates = valuesIn(m.absenceDate);
  const [ids, totals] = [valuesIn(m.studentId), ["daysAbsent", "attendanceRate"].filter((key) => m[key] >= 0)];
  // "Absent" or "Attendance" beside a date can be about that day: a word, a code, 0 or 1.
  const aboutDay = totals.every((key) => valuesIn(m[key]).every((v) => !isPercent(v) || parseFloat(v) <= 1));
  const daily = m.grade < 0 && dates.length > 0 && dates.filter(dateReader(dates)).length >= 0.8 * dates.length && (!totals.length || (aboutDay && new Set(ids).size < ids.length));
  if (!daily) return void Object.assign(m, { absenceDate: -1, absenceCode: -1, classPeriod: -1 });
  const field = FIELDS.find((f) => f.key === "absenceCode");
  const codes = headers.map((h, i) => ({ i, rank: rankOf(field, plain(h)), filled: valuesIn(i).length })).filter(({ i, rank }) => rank >= 0 && i !== m.absenceDate);
  // A few dozen different texts can be ticked one by one. More are notes.
  const usable = codes.filter(({ i, filled }) => filled && new Set(valuesIn(i)).size <= 30).sort((a, b) => (b.filled >= rows.length / 2) - (a.filled >= rows.length / 2) || a.rank - b.rank);
  Object.assign(m, { absenceCode: usable[0]?.i ?? -1, period: -1 }, ...totals.map((key) => ({ [key]: -1 })));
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
function periodColumns({ headers, rows, mapping, wide }) {
  const found = new Map();
  // Without a class these could be totals, such as days absent in each quarter.
  if (mapping.course >= 0 && !wide) headers.forEach((header, key) => {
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

const periodsIn = (table) => (table.mapping.period >= 0 ? periodRows(table) : periodColumns(table));

// Whether a file has the grades of more than one semester, so that more than one can be tested.
export const hasSemesters = (table) => planPeriods(periodsIn(table)).terms > 1;

// Whether a final grade covers the whole year, going by the files. null when they leave that open.
export function gradesWholeYear(tables) {
  const said = tables.map((t) => namesWholeYear(periodsIn(t)));
  return said.includes(true) || (said.includes(null) ? null : false);
}

// Works out which grades are the newest, and where the ones from before are. `when` has the date of
// the records, `wholeYear` for a school with one final grade for the year, `over` for a semester that
// has ended, and `final` for the file with its final grades.
// `now` is the column or the period the counselor chose for the newest grades.
export function usePeriods(table, when = {}) {
  const m = table.mapping;
  table.periods = null;
  const found = periodsIn(table);
  if (m.period >= 0) {
    if (found.length) table.periods = { ...planPeriods(found, when), found, over: when.over === true && !when.final };
    return;
  }
  if (!found.some((p) => p.filled)) return;
  const plan = planPeriods(found, when);
  const kindOf = (key) => found.find((p) => p.key === key)?.kind;
  const isTotal = (key) => ["year", "final"].includes(kindOf(key));
  const filled = (key) => table.rows.filter((r) => isGrade(cell(r, key))).length;
  // A column with a name such as "Current grade" or "Midterm grade".
  const headers = table.headers.map((h, i) => (isTotal(i) ? "" : h));
  const byName = guessMapping(headers, table.rows);
  const named = when.now ?? byName.grade;
  const useEarlier = (keys) => EARLIER.forEach((key, i) => (m[key] = keys[i] ?? -1));
  if (when.final) {
    m.grade = plan.now ?? m.grade;
    useEarlier(plan.earlier);
    return;
  }
  // It is taken at its word, unless it is mostly empty or the file has every period of a semester that ended.
  const useNamed = named >= 0 && [undefined, "exam", "year", "final"].includes(kindOf(named)) && (when.now !== undefined || isTotal(plan.now) || (!when.over && filled(named) >= 0.8 * filled(plan.now)));
  m.grade = useNamed ? named : plan.now;
  // Where the whole year counts, it can be about the newest grading period only. If it was about all of
  // the year, adding those before it changes little.
  const newest = useNamed && when.wholeYear && plan.part > 0 && kindOf(named) === undefined;
  if (newest && plan.past) Object.assign(plan, { earlier: [...plan.earlier, plan.now], part: Math.min(plan.part + 1, plan.parts), ended: false });
  useEarlier(useNamed && !newest ? [] : plan.earlier);
  m.lastGrade = byName.lastGrade >= 0 ? byName.lastGrade : (plan.last ?? -1);
  if (!useNamed || newest) table.periods = { ...plan, now: m.grade, found: [] };
}

// What a row's grade is, in a file with a row for each period: "now", "last", "year" for a total that
// is only used when the class has nothing else, a list with its places among the earlier ones, or null
// when it is not used. The totals of a semester that has ended are how it ended, not how it stood.
export function useOfRow(table) {
  const { now, earlier, last, found, over } = table.periods;
  const places = (key) => earlier.flatMap((k, i) => (k === key ? [i] : []));
  const uses = new Map(found.map(({ key, kind }) => [key, key === now ? "now" : key === last ? "last" : earlier.includes(key) ? places(key) : ["year", "final"].includes(kind) && !over ? "year" : null]));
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
  // And a line with a total or a date below the last one.
  const rows = all.slice(at + 1).filter(({ cells }) => cells.filter(Boolean).length > 1 || !/[\s:]/.test(cells.find(Boolean) ?? ""));
  if (!rows.length) throw new FileProblem(`${name} has no student rows.`);
  const headers = all[at].cells.map((c, i) => c.replace(/\s+/g, " ") || `Column ${i + 1}`);
  fillFromLetters({ headers, rows });
  const table = { name, headers, rows, mapping: guessMapping(headers, rows), periods: null };
  const numbered = NUMBERED.includes(plain(headers[table.mapping.course] ?? ""));
  if (numbered && table.mapping.grade < 0) table.mapping.course = -1;
  const columns = classColumns(table);
  if (hasClassColumns(table, columns)) useClassColumns(table, columns);
  return table;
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
    if (t.wide && !t.wide.columns.length) {
      problems.push(`${t.name}: tick the columns that have the grades of a class.`);
    } else if (!["grade", "earlierGrade", "daysAbsent", "attendanceRate", "absenceDate", "gpa", "lastGrade", "failedClasses", "lastAttendance"].some((key) => has(t, key))) {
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
