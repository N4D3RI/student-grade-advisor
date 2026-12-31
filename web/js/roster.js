// Combines the opened files into one entry per student.
// Anything unreadable is left blank and reported, never guessed.

import { FileProblem } from "./csv.js";

const LETTERS = /^([A-D][+-]?|[EF])$/;
// Marks that are normal in an export but say nothing about how a class is going.
const NO_GRADE = new Set(["", "-", "--", "N/A", "NA", "P", "PASS", "I", "INC", "W", "WD", "NG", "CR", "EX"]);

function number(text) {
  const t = text.replace(/\s*%$/, "").replace(/^(-?\d+),(\d+)$/, "$1.$2");
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}

// Each student has the shape the scoring module takes, plus a name that scoring never sees:
// { studentId, name, gradeLevel, daysEnrolled, daysAbsent, attendanceRate,
//   courses: [{ name, mark }], prior: { gpa, attendanceRate, failedClasses } }
// A mark is a number from 0 to 120, a letter, or null. Unknown is null, never 0.
export function buildRoster(tables, settings) {
  const students = new Map();
  const issues = [];
  const has = { grades: false, attendance: false };

  for (const table of tables) {
    const { mapping: m, rows } = table;
    const get = (row, key) => (m[key] >= 0 ? (row.cells[m[key]] ?? "").trim() : "");
    const report = (row, what) => issues.push(`${table.name}, line ${row.line}: ${what}`);

    const marks = rows.map((r) => number(get(r, "grade"))).filter((n) => n !== null);
    if (marks.length >= 3 && Math.max(...marks) <= 5) {
      throw new FileProblem(`${table.name}: the class grades look like a 4 point scale. This version reads percentages from 0 to 100, or letters from A to F.`);
    }
    const rates = rows.map((r) => number(get(r, "attendanceRate"))).filter((n) => n !== null);
    const rateScale = rates.length && Math.max(...rates) <= 1 ? 1 : 100;

    for (const row of rows) {
      const id = get(row, "studentId");
      if (!id) {
        report(row, "no student ID, so the row was skipped.");
        continue;
      }
      let s = students.get(id);
      if (!s) {
        s = { studentId: id, name: "", gradeLevel: null, daysEnrolled: null, daysAbsent: null, attendanceRate: null, courses: [], prior: { gpa: null, attendanceRate: null, failedClasses: null } };
        students.set(id, s);
      }

      const name = get(row, "name") || [get(row, "firstName"), get(row, "lastName")].filter(Boolean).join(" ");
      if (name && s.name && name !== s.name) report(row, `student ID ${id} is used for both ${s.name} and ${name}. Check the file.`);
      s.name ||= name;
      const level = get(row, "gradeLevel");
      const year = Number(level.replace(/^grade\s+/i, "").replace(/th$/i, ""));
      if (level && Number.isInteger(year) && year >= 1 && year <= 12) s.gradeLevel ??= year;
      else if (level) report(row, `grade level "${level}" could not be read.`);

      if (m.grade >= 0) readGrade(row, s, get, report);
      readAttendance(row, s, get, report, rateScale);
    }
  }

  function readGrade(row, s, get, report) {
    const text = get(row, "grade").toUpperCase();
    const name = get(row, "course") || "Overall grade";
    let mark = number(text);
    if (mark === null && LETTERS.test(text)) mark = text;
    else if (mark === null ? !NO_GRADE.has(text) : mark < 0 || mark > 120) {
      report(row, `class grade "${get(row, "grade")}" could not be read.`);
      mark = null;
    }
    if (mark !== null) has.grades = true;
    const before = s.courses.find((c) => c.name === name);
    if (!before) s.courses.push({ name, mark });
    else if (mark !== null && before.mark !== mark) {
      if (before.mark !== null) report(row, `${name} appears more than once for student ${s.studentId}. The later grade, ${mark}, was used.`);
      before.mark = mark;
    }
  }

  function readAttendance(row, s, get, report, rateScale) {
    const absentText = get(row, "daysAbsent");
    const enrolledText = get(row, "daysEnrolled");
    const rateText = get(row, "attendanceRate");
    let next = null;
    if (absentText) {
      const daysAbsent = number(absentText);
      const daysEnrolled = enrolledText ? number(enrolledText) : null;
      const total = daysEnrolled ?? settings.schoolDays;
      if (daysAbsent === null || daysAbsent < 0 || (enrolledText && !(daysEnrolled > 0)) || (total && daysAbsent > total)) {
        report(row, `attendance of ${absentText} days absent${enrolledText ? ` out of ${enrolledText}` : ""} could not be used.`);
        return;
      }
      if (total) next = { daysAbsent, daysEnrolled, attendanceRate: null };
      else if (!rateText) report(row, `${absentText} days absent could not be used, because the number of school days is blank.`);
    }
    if (!next && rateText) {
      const present = number(rateText);
      if (present === null || present < 0 || present > rateScale) {
        report(row, `attendance "${rateText}" could not be read.`);
        return;
      }
      next = { daysAbsent: null, daysEnrolled: null, attendanceRate: present / rateScale };
    }
    if (!next) return;
    has.attendance = true;
    const before = absenceRate(s, settings.schoolDays);
    const after = absenceRate(next, settings.schoolDays);
    if (before !== null && Math.abs(before - after) > 0.0005) {
      report(row, `student ${s.studentId} has more than one attendance figure. The higher absence was used.`);
      if (after < before) return;
    }
    Object.assign(s, next);
  }

  const list = [...students.values()];
  if (!list.length) throw new FileProblem("No students were found in these files.");
  if (!has.grades && !has.attendance) throw new FileProblem("No grades or attendance could be read. Check that the right columns are chosen.");
  for (const s of list) s.name ||= `Student ${s.studentId}`;
  // Some rules depend on how far into the term it is. The longest enrollment in the file says so.
  const enrolled = list.map((s) => s.daysEnrolled).filter((n) => n !== null);
  const schoolDays = settings.schoolDays ?? (enrolled.length ? Math.max(...enrolled) : null);
  return { students: list, issues, has, settings: { ...settings, schoolDays } };
}

// The share of school days missed, or null when it is not known.
export function absenceRate(student, schoolDaysElapsed) {
  const days = student.daysEnrolled ?? schoolDaysElapsed;
  if (student.daysAbsent !== null && days) return student.daysAbsent / days;
  return student.attendanceRate === null ? null : 1 - student.attendanceRate;
}

export const forScoring = ({ name, ...rest }) => rest;
