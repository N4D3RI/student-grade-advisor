// Works out which column holds what. The counselor always sees and can change the result.

import { FileProblem, parseCsv } from "./csv.js";

export const FIELDS = [
  { key: "studentId", label: "Student ID", names: ["student id", "studentid", "student number", "student no", "id", "local id", "sis id", "pupil id", "id number"] },
  { key: "name", label: "Student name", names: ["student name", "student", "name", "full name", "pupil name"] },
  { key: "firstName", label: "First name", names: ["first name", "firstname", "first", "given name"] },
  { key: "lastName", label: "Last name", names: ["last name", "lastname", "last", "surname", "family name"] },
  { key: "gradeLevel", label: "Grade level", names: ["grade level", "gradelevel", "year level", "grade lvl", "grd lvl"] },
  { key: "course", label: "Class", names: ["course", "class", "course name", "class name", "subject", "course title", "section"] },
  { key: "grade", label: "Class grade", names: ["current grade", "course grade", "class grade", "percent", "percentage", "average", "mark", "score", "final grade", "current average", "grade percent", "letter grade"] },
  { key: "daysAbsent", label: "Days absent", names: ["days absent", "absences", "absent", "total absences", "absent days", "absence days"] },
  { key: "daysEnrolled", label: "School days so far", names: ["days enrolled", "days enroled", "enrolled days", "membership days", "days in membership", "school days", "days possible", "total days"] },
  { key: "attendanceRate", label: "Attendance percent", names: ["attendance rate", "attendance", "attendance percent", "attendance percentage", "ada", "percent present"] },
  { key: "gpa", label: "GPA before this semester", names: ["gpa", "cumulative gpa", "cum gpa", "overall gpa", "unweighted gpa", "cumulative unweighted gpa", "prior gpa", "previous gpa", "last year gpa", "last year s gpa", "gpa last year"] },
  { key: "lastGrade", label: "Grade last semester", names: ["last semester grade", "grade last semester", "previous semester grade", "prior semester grade", "last semester s grade"] },
  { key: "failedClasses", label: "Classes failed last semester", names: ["classes failed last semester", "courses failed last semester", "classes failed", "courses failed", "failed classes", "failed courses", "prior failures"] },
];

const plain = (s) => s.toLowerCase().replace(/%/g, " percent").replace(/[^a-z0-9]+/g, " ").trim();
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

const percents = (rows, i) => rows.filter((r) => /^\d+(\.\d+)?\s*%?$/.test((r.cells[i] ?? "").trim())).length;

export function guessMapping(headers, rows) {
  const mapping = Object.fromEntries(FIELDS.map((f) => [f.key, -1]));
  headers.forEach((header, i) => {
    const key = fieldFor(header, rows.map((r) => r.cells[i] ?? ""));
    // Percentages say more than letters, so a file with both uses the percentages.
    if (key && (mapping[key] === -1 || (key === "grade" && percents(rows, i) > percents(rows, mapping.grade)))) mapping[key] = i;
  });
  return mapping;
}

export function readTable(name, text) {
  const all = parseCsv(text);
  // Some systems print a school name or date above the real header row.
  const score = (row) => row.cells.filter((c) => fieldFor(c, [])).length;
  let at = 0;
  all.slice(0, 10).forEach((row, i) => {
    if (score(row) > score(all[at])) at = i;
  });
  const rows = all.slice(at + 1);
  if (!rows.length) throw new FileProblem(`${name} has no student rows.`);
  const headers = all[at].cells.map((c, i) => c || `Column ${i + 1}`);
  return { name, headers, rows, mapping: guessMapping(headers, rows) };
}

// Returns a sentence for each thing that stops the file being read.
export function mappingProblems(tables, settings) {
  const problems = [];
  const has = (t, key) => t.mapping[key] >= 0;
  for (const t of tables) {
    if (!has(t, "studentId")) {
      problems.push(`${t.name}: choose the student ID column. Names alone can mix up two students.`);
    }
    if (!["grade", "daysAbsent", "attendanceRate", "gpa", "lastGrade", "failedClasses"].some((key) => has(t, key))) {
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
