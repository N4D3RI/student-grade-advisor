// Works out which column holds what. The counselor always sees and can change the result.

import { FAILED, cell, isCode, isGrade, isLetter, isPercent, largest, levelIn, percents, plain } from "./cells.js";
import { FileProblem, parseCsv } from "./csv.js";
import { dateReader } from "./days.js";
import { tellsMissing } from "./missing.js";
import { latestTrimester, namesWholeYear, newToHighSchool, periodOf, placesOf, planPeriods, schoolYearIn, spanOf } from "./schoolyear.js";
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
  { key: "period", label: "Grading period", names: ["grading period", "marking period", "reporting period", "store code", "storecode", "term code", "term", "term name", "grading task", "task name", "semester", "quarter", "trimester", "cycle", "final grade name", "actual term", "ending term", "end term"] },
  ...EARLIER.map((key, i) => ({ key, label: i ? "Another earlier grading period" : "Earlier grading period", names: [] })),
  { key: "schoolYear", label: "School year", names: ["school year", "academic year", "school yr", "sch year", "sch yr", "school year name", "year name", "term id", "year id", "ending year", "end year", "year", "yr"] },
  // Before the two about this year, whose patterns would take these names too.
  { key: "lastAttendance", label: "Attendance last year", names: ["attendance last year", "last year attendance", "last year s attendance", "prior year attendance", "previous year attendance", "days absent last year", "absences last year", "last year absences", "prior year absences"], like: /\b(last|prior|previous|prev) (school )?(year|yr)\b.*\b(attendance|attended|present|ada|abs(ent|ences?)?)\b|\b(attendance|attended|present|ada|abs(ent|ences?)?)\b.*\b(last|prior|previous|prev) (school )?(year|yr)\b/ },
  { key: "daysAbsent", label: "Days absent", names: ["days absent", "absent days", "absence days", "total days absent", "total absences", "absences", "absent", "days abs", "abs"], like: /\b(days?|total|ytd|full|number|sum|count)\b.*\babs(ent|ences?)?\b|\babs(ent|ences?)?\b.*\b(days?|total|ytd|count)\b/ },
  { key: "daysEnrolled", label: "School days so far", names: ["days enrolled", "days enroled", "enrolled days", "membership days", "days in membership", "days of membership", "days membership", "membership", "school days", "days possible", "possible days", "days scheduled", "total days"], like: /\bdays?\b.*\b(enrolled|membership|possible|scheduled)\b|\b(enrolled|membership|possible|scheduled)\b.*\bdays?\b/ },
  { key: "attendanceRate", label: "Attendance percent", names: ["attendance rate", "attendance percent", "attendance percentage", "percent present", "percent attendance", "percent attended", "ada", "ada percent", "attendance"], like: /\b(attendance|present|attended|ada)\b.*\b(rate|percent|percentage|pct)\b|\b(rate|percent|percentage|pct)\b.*\b(attendance|present|attended)\b/ },
  { key: "absenceDate", label: "Date of each absence", names: ["attendance date", "absence date", "att date", "date absent", "absent date", "calendar date", "date"] },
  { key: "absenceCode", label: "Attendance code", names: ["attendance description", "absence description", "attendance code description", "code description", "att description", "attendance type", "absence type", "attendance status", "attendance code", "absence code", "att code", "status", "code", "type", "attendance", "absent", "absence reason", "reason", "excuse", "description"] },
  { key: "classPeriod", label: "Class period", names: ["class period", "attendance period", "period number", "period name", "period", "per", "hour", "block"] },
  { key: "gpa", label: "GPA before this semester", names: ["cumulative unweighted gpa", "cumulative gpa", "cum gpa", "cumulative average", "cumulative avg", "cum average", "cum avg", "overall gpa", "prior gpa", "previous gpa", "last year gpa", "last year s gpa", "gpa last year", "unweighted gpa", "gpa"], like: /\bgpa\b/ },
  { key: "lastGrade", label: "Grade last semester", names: ["last semester grade", "grade last semester", "previous semester grade", "prior semester grade", "last semester s grade"] },
  { key: "failedClasses", label: "Classes failed last semester", names: ["classes failed last semester", "courses failed last semester", "classes failed", "courses failed", "failed classes", "failed courses", "prior failures"] },
  // Work that was not handed in, as a list of assignments or a number for each class. matchWork() finds the
  // three in the middle, because their names mean something else in other files.
  { key: "assignment", label: "Missing assignment", names: ["assignment name", "missing assignment", "missing assignment name", "assignment title", "assignment", "assignment description"] },
  { key: "dueDate", label: "Due date", names: [] },
  { key: "workStatus", label: "Missing, late or excused", names: [] },
  { key: "workScore", label: "Score on the assignment", names: [] },
  { key: "missingCount", label: "Number of missing assignments", names: ["missing assignments", "number of missing assignments", "missing assignment count", "assignments missing", "missing count", "number missing", "total missing", "missing work"] },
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
  // What one class adds to a GPA, or whether it counts.
  if (/\bgpa\b/.test(h) && /\b(points?|exclude[ds]?|include[ds]?|weight|type|rank|credits?|hours?|hrs)\b/.test(h)) return undefined;
  const field = FIELDS.find((f) => rankOf(f, h) >= 0) ?? FIELDS.find((f) => f.like?.test(h));
  if (field?.key === "schoolYear") {
    const filled = values.filter((v) => v.trim());
    return filled.filter((v) => schoolYearIn(v, header)).length >= 0.9 * filled.length ? "schoolYear" : undefined;
  }
  // A guess from part of a name also has to look right.
  if (field?.key === "grade" && rankOf(field, h) < 0 && values.some((v) => v && !isGrade(v.trim()) && !isCode(v.trim()))) return undefined;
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
  if (mapping.assignment >= 0) matchWork(headers, rows, mapping);
  else matchDays(headers, rows, mapping);
  return mapping;
}

// In a file with a row for each assignment, a score is for that assignment and a date is when it was due.
// Only a grade that is plainly for the whole class stays one.
const WORK = {
  dueDate: ["due date", "date due", "assignment due date", "due", "due at", "end date", "assignment date", "date"],
  workStatus: ["missing", "is missing", "flag", "flags", "assignment flag", "assignment status", "submission status", "status"],
  workScore: ["score", "assignment score", "points earned", "points", "assignment grade", "grade", "mark", "percent", "letter grade"],
};
function matchWork(headers, rows, m) {
  const names = headers.map(plain);
  for (const [key, known] of Object.entries(WORK)) m[key] = names.indexOf(known.find((n) => names.includes(n) && rows.some((r) => cell(r, names.indexOf(n)))));
  if (m.grade >= 0 && !/\b(class|course|current|overall|average|avg|semester|quarter|term)\b/.test(names[m.grade])) m.grade = -1;
  Object.assign(m, { period: -1, absenceDate: -1, absenceCode: -1, classPeriod: -1 });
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
      const says = /^[A-D][+-]?$/i.test(text) || (text && isCode(text));
      if ((number === "" || parseFloat(number) === 0) && (says || (number === "" && isLetter(text)))) cells[percent] = text;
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

// Files repeat the same few texts in row after row, so each one is only worked out once.
function once(read) {
  const known = new Map();
  return (text) => {
    if (!known.has(text)) known.set(text, read(text));
    return known.get(text);
  };
}

// Tells the period a row is about. A bare 2 under "Quarter" or "Actual Term" is quarter 2 or term 2.
function periodReader({ headers, mapping }) {
  const unit = plain(headers[mapping.period] ?? "").replace(/^(actual|end|ending) /, "");
  const read = once((text) => periodOf(/^\d$/.test(text) ? `${unit} ${text}` : text));
  return (row) => read(cell(row, mapping.period));
}

function periodRows(table) {
  const { rows, mapping } = table;
  const found = new Map();
  const periodIn = periodReader(table);
  let other = 0;
  for (const row of rows) {
    const period = periodIn(row);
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

// ---- School years. Transcripts and stored grades go back further than this one.

// Sorts the rows of a file that says which school year each is from. null when all are from this one,
// or else `rows` has those from earlier years, each with the year it began in, `later` any from after the
// date of the records, `now` the year this one began in, and `from` and `to` name the first and the last
// earlier year, and `middleSchool` says that the file is a middle school's. usePeriods() adds `ended`,
// for a file whose grades from this year don't count either.
function otherYears(table, { date = "", over = false, final = false, wholeYear = false, trimester = null }) {
  const { headers, rows, mapping: m } = table;
  const said = new Map();
  const reader = (i) => {
    const read = once((text) => ({ text, ...schoolYearIn(text, headers[i]) }));
    return (row) => (i >= 0 ? read(cell(row, i)) : {});
  };
  const [yearIn, yearOfPeriod] = [m.schoolYear, m.period].map(reader);
  for (const row of rows) {
    const [year, period] = [yearIn(row), yearOfPeriod(row)];
    // In "S1 2026" the year can be the one the semester is in, or the one the school year begins or ends in.
    const known = year.begins ? year : period.begins ? period : year.year ? year : null;
    if (known) said.set(row, known);
  }
  const day = date.slice(5);
  const begun = date ? Number(date.slice(0, 4)) - (day < "07-01" ? 1 : 0) : null;
  // High schools get files about their new 9th graders. When nobody in one is past 8th grade, it is from last year.
  const middleSchool = !said.size && !over && !final && newToHighSchool({ recordsDate: date, wholeYear, trimester }) && allInMiddleSchool(table);
  if (middleSchool) for (const row of rows) said.set(row, { text: "", begins: begun - 1 });
  // A year alone is the one a school year begins or ends in, depending on the system. When the newest
  // is the one this school year began in, it is either this one or the last. The last has grades of its
  // second semester. Without grading periods, a file that goes back further is a transcript, which has
  // no grades yet for classes still going on. One with final grades for a single year is from last year
  // until the fall is well under way.
  const alone = [...said.values()].flatMap((y) => y.year ?? []);
  const newest = largest(alone);
  const finished = () => {
    if (over || final || (day > "03-31" && day < "07-01")) return false;
    const last = rows.filter((r) => said.get(r)?.year === newest);
    const { placed, totals, trimesters } = placesOf(periodsIn({ ...table, rows: last }));
    const graded = placed.filter((p) => p.filled);
    if (graded.length) return graded.some((p) => p.term > (trimesters ? latestTrimester(date) : 1));
    if (new Set(alone).size > 1) return last.filter((r) => isGrade(cell(r, m.grade))).length >= last.length / 2;
    return totals.length > 0 && day >= "07-01" && day < "10-01";
  };
  const byEnd = begun !== null && (newest > begun || (newest === begun && finished()));
  const beginsOf = (y) => y.begins ?? y.year - (byEnd ? 1 : 0);
  const now = begun ?? largest([...said.values()].map(beginsOf));
  const past = [...said].filter(([, y]) => beginsOf(y) < now);
  const later = new Set([...said].filter(([, y]) => beginsOf(y) > now).map(([row]) => row));
  if (!past.length && !later.size) return null;
  const inOrder = past.map(([, y]) => y).sort((a, b) => beginsOf(a) - beginsOf(b));
  // A term ID means nothing to a reader.
  const nameIt = (y) => y && (/20\d\d/.test(y.text) ? y.text : `${y.begins}-${String(y.begins + 1).slice(2)}`);
  return { rows: new Map(past.map(([row, y]) => [row, beginsOf(y)])), later, now, from: nameIt(inOrder[0]), to: nameIt(inOrder.at(-1)), middleSchool };
}

function allInMiddleSchool({ rows, mapping: m }) {
  const levels = rows.map((r) => cell(r, m.gradeLevel)).filter(Boolean).map(levelIn);
  return levels.length >= 0.9 * rows.length && levels.every((n) => n !== null && n <= 8) && levels.includes(8);
}

// For final grades, which are about this year alone.
export const onlyThisYear = (past) => past && { ...past, rows: new Map(), later: new Set([...past.later, ...past.rows.keys()]) };

const thisYear = (table) => (table.past ? { ...table, rows: table.rows.filter((r) => !table.past.rows.has(r) && !table.past.later.has(r)) } : table);

// Where a row from an earlier year has its grades, as a list of { column, kind, term, part }. A grade is
// for the whole "year", for a semester or trimester ("term"), for a "part" of one, or from something
// "other", such as summer school.
export function gradesInPast(table) {
  const m = table.mapping;
  const found = periodsIn({ ...table, rows: [...table.past.rows.keys()] });
  const { placed } = placesOf(found);
  const whole = { kind: "year", term: Math.max(1, ...placed.filter((p) => p.filled).map((p) => p.term)), part: 0 };
  const places = new Map(found.map(({ key }) => [key, whole]));
  for (const { key, term, part } of placed) places.set(key, { kind: part ? "part" : "term", term, part });
  if (m.period >= 0) {
    const periodIn = periodReader(table);
    return (row) => {
      const period = periodIn(row);
      const other = !period && places.size && cell(row, m.period) ? { kind: "other", term: 0, part: 0 } : whole;
      return period?.kind === "exam" ? [] : [{ column: m.grade, ...((period && places.get(nameOf(period))) ?? other) }];
    };
  }
  const columns = found.filter((p) => p.kind !== "exam").map(({ key }) => ({ column: key, ...places.get(key) }));
  return () => (columns.length ? columns : [{ column: m.grade, ...whole }]);
}

// The codes among the grades of a file that can mean a failed class, the most frequent first. `chosen`
// says what the counselor decided about them. Codes that always mean the same are left out.
export function failCodesIn(table, chosen = {}) {
  const { rows, mapping: m } = table;
  const columns = new Set([...["grade", ...EARLIER, "lastGrade"].map((key) => m[key]), ...(m.period < 0 ? periodsIn(table).map((p) => p.key) : [])].filter((i) => i >= 0));
  const found = new Map();
  for (const row of rows) {
    for (const i of columns) {
      const code = cell(row, i).toUpperCase();
      if (code && !isGrade(code) && !/^[\d.,%-]+$/.test(code) && (FAILED.has(code) || !isCode(code))) found.set(code, (found.get(code) ?? 0) + 1);
    }
  }
  // Dozens of different texts are no codes.
  const codes = [...found].filter(([code]) => found.size <= 20 || FAILED.has(code)).sort((a, b) => b[1] - a[1]);
  return codes.map(([code, n]) => ({ code, rows: n, fails: chosen[code] ?? FAILED.has(code) }));
}

// Whether a file has the grades of more than one semester, so that more than one can be tested.
export const hasSemesters = (table) => table.past?.rows.size > 0 || new Set(gradedTerms(table).placed.map((p) => p.term)).size > 1;

function gradedTerms(table) {
  const { placed, trimesters } = placesOf(periodsIn(thisYear(table)));
  // A few grades can be entered early or by mistake.
  const fullest = Math.max(0, ...placed.map((p) => p.filled));
  return { placed: placed.filter((p) => p.filled > fullest / 50), trimesters };
}

// Whether a final grade covers the whole year, going by the files. null when they leave that open.
export function gradesWholeYear(tables) {
  const said = tables.map((t) => namesWholeYear(periodsIn(t)));
  return said.includes(true) || (said.includes(null) ? null : false);
}

// Whether a final grade covers a trimester. null when T1 to T3 could also be the first three of four terms.
export function gradesTrimesters(tables) {
  const found = tables.map(periodsIn).filter((p) => placesOf(p).trimesters);
  return found.length > 0 && (found.flat().some((p) => p.kind === "trimester") || null);
}

// The newest trimester of this school year that the files have grades for, or 0.
export const newestTrimester = (tables, date) => Math.max(0, ...tables.flatMap((t) => {
  const { placed, trimesters } = gradedTerms({ ...t, past: otherYears(t, { date }) });
  return trimesters ? placed.map((p) => p.term) : [];
}));

// Works out which grades are the newest, and where the ones from before are. `when` has the date of
// the records, `wholeYear` or `trimester` for a school without semesters, `over` for a semester that
// has ended, and `final` for the file with its final grades.
// `now` is the column or the period the counselor chose for the newest grades.
export function usePeriods(table, when = {}) {
  const m = table.mapping;
  table.periods = null;
  table.past = otherYears(table, when);
  const { rows } = thisYear(table);
  const found = periodsIn(thisYear(table));
  const stored = table.past !== null;
  // For a semester that is over, a GPA beside grades that go back years is from after it, and so are
  // this year's grades when nothing says which grading period they are from.
  const ended = stored && when.over === true && !when.final;
  if (ended) m.gpa = -1;
  if (stored) table.past.ended = ended && !found.length;
  // With nothing from this year, the newest grades are the last ones from before.
  if (stored && !rows.length && m.period < 0) m.grade = gradesInPast(table)().reduce((a, b) => (b.term >= a.term ? b : a)).column;
  if (m.period >= 0) {
    if (found.length) table.periods = { ...planPeriods(found, { ...when, stored }), found, over: when.over === true && !when.final };
    return;
  }
  if (!found.some((p) => p.filled)) return;
  const plan = planPeriods(found, { ...when, stored });
  const kindOf = (key) => found.find((p) => p.key === key)?.kind;
  const isTotal = (key) => ["year", "final"].includes(kindOf(key));
  const filled = (key) => rows.filter((r) => isGrade(cell(r, key))).length;
  // A column with a name such as "Current grade" or "Midterm grade".
  const headers = table.headers.map((h, i) => (isTotal(i) ? "" : h));
  const byName = guessMapping(headers, rows);
  const named = when.now ?? byName.grade;
  const useEarlier = (keys) => EARLIER.forEach((key, i) => (m[key] = keys[i] ?? -1));
  if (when.final) {
    m.grade = plan.now ?? m.grade;
    useEarlier(plan.earlier);
    return;
  }
  // It is taken at its word, unless it is mostly empty or the file has every period of a semester that ended.
  const useNamed = named >= 0 && [undefined, "exam", "year", "final"].includes(kindOf(named)) && (when.now !== undefined || isTotal(plan.now) || (!when.over && filled(named) >= 0.8 * filled(plan.now)));
  m.grade = useNamed ? named : (plan.now ?? -1);
  // Where the whole year counts, it can be about the newest grading period only. If it was about all of
  // the year, adding those before it changes little.
  const newest = useNamed && when.wholeYear && plan.part > 0 && kindOf(named) === undefined;
  if (newest && plan.past) Object.assign(plan, { earlier: [...plan.earlier, plan.now], part: Math.min(plan.part + 1, plan.parts), ended: false });
  useEarlier(useNamed && !newest ? [] : plan.earlier);
  m.lastGrade = byName.lastGrade >= 0 ? byName.lastGrade : (plan.last ?? -1);
  if (!useNamed || newest) table.periods = { ...plan, now: m.grade, found: [] };
}

// What a row's grade is, in a file with a row for each period: "now", "last", "year" for a total that
// is only used when the class has nothing else, a list with its places among the earlier ones, "listed"
// when it only says that there was such a class, or null when it is not used. The totals of a semester
// that has ended are how it ended, not how it stood.
export function useOfRow(table) {
  const { now, earlier, last, listed, found, over } = table.periods;
  const places = (key) => earlier.flatMap((k, i) => (k === key ? [i] : []));
  const other = (key, kind) => (listed.includes(key) ? "listed" : ["year", "final"].includes(kind) && !over ? "year" : null);
  const uses = new Map(found.map(({ key, kind }) => [key, key === now ? "now" : key === last ? "last" : earlier.includes(key) ? places(key) : other(key, kind)]));
  const periodIn = periodReader(table);
  return (row) => {
    const period = periodIn(row);
    // A class with no period named is graded like any other.
    return period ? uses.get(nameOf(period)) : "now";
  };
}

// In a schedule, whether the class in a row meets in the semester of the date. It does when nothing says
// which part of the year it is for.
export function meetsIn(table, { recordsDate, wholeYear, trimester }) {
  const { placed, trimesters } = placesOf(table.mapping.period >= 0 ? periodRows(table) : [], spanOf({ wholeYear, trimester }));
  const now = trimesters ? trimester : recordsDate.slice(5) > "01-25" && recordsDate.slice(5) < "07-01" ? 2 : 1;
  const terms = new Map(wholeYear || !now ? [] : placed.map((p) => [p.key, p.term]));
  const periodIn = terms.size ? periodReader(table) : () => null;
  return (row) => {
    const period = periodIn(row);
    return !period || (terms.get(nameOf(period)) ?? now) === now;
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

const has = (table, key) => table.mapping[key] >= 0;

// Whether a file has any grades or attendance. Beside one that does, a class schedule or a list of
// students is of use too.
export const hasData = (table) => ["grade", "earlierGrade", "daysAbsent", "attendanceRate", "absenceDate", "gpa", "lastGrade", "failedClasses", "lastAttendance"].some((key) => has(table, key));

// Returns a sentence for each thing that stops the files being read. `all` has every file that is open.
export function mappingProblems(tables, settings, all = tables) {
  const problems = [];
  for (const t of tables) {
    if (!has(t, "studentId")) {
      problems.push(`${t.name}: choose the student ID column. Names alone can mix up two students.`);
    }
    if (t.wide && !t.wide.columns.length) {
      problems.push(`${t.name}: tick the columns that have the grades of a class.`);
    } else if (!hasData(t) && tellsMissing(t) && !all.some(hasData)) {
      problems.push(`${t.name}: this only has missing assignments. Open it together with a file of grades.`);
    } else if (!hasData(t) && !tellsMissing(t) && !(["course", "gradeLevel"].some((key) => has(t, key)) && all.some(hasData))) {
      problems.push(`${t.name}: choose a class grade or an attendance column.`);
    }
    if (needsSchoolDays([t]) && t.mapping.attendanceRate < 0 && !(settings.schoolDays > 0)) {
      problems.push(`${t.name}: enter the number of school days so far, so days absent can be compared.`);
    }
  }
  return problems;
}

export const needsSchoolDays = (tables) =>
  tables.some((t) => (t.mapping.daysAbsent >= 0 || t.mapping.attendanceRate >= 0) && t.mapping.daysEnrolled < 0 && thisYear(t).rows.length > 0);
