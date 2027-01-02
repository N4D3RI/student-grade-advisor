// Combines the opened files into one entry per student.
// Anything unreadable is left blank and reported, never guessed.

import { semesterMark } from "../scoring/facts.js";
import { RULESET } from "../scoring/rules.js";
import { FAILED, NOT_GRADED, NO_GRADE, largest, levelIn, plain } from "./cells.js";
import { EARLIER, failCodesIn, gradesInPast, hasData, meetsIn, useOfRow } from "./columns.js";
import { FileProblem } from "./csv.js";
import { countDays, isDaily, schoolDaysIn } from "./days.js";
import { byClass, listsAssignments, missingIn, tellsMissing } from "./missing.js";
import { usePast } from "./past.js";
import { periodDays } from "./periods.js";
import { WHOLE_YEAR, guessSchoolDays, newToHighSchool, spanOf, termLength, weekdaysAfter } from "./schoolyear.js";

const LETTERS = /^([A-D][+-]?|[EF])$/;

// Optional history. Each has a name for messages and a test for a usable value.
// A GPA out of 100 as one out of 4. It is the reverse of gpaPercent() in scoring/facts.js.
const outOfFour = (average) => Number(Math.min(5, Math.max(0, (average - 55) / 10)).toFixed(4));
const PRIOR = {
  gpa: ["GPA", (n) => n >= 0 && n <= 5],
  failedClasses: ["number of failed classes", (n) => Number.isInteger(n) && n >= 0 && n <= 20],
};

const courseName = (row, get) => get(row, "course") || "Overall grade";

// Excel drops zeros in front, so 001234 in one file can be 1234 in another. A file that has both
// means two students, and then IDs are taken as written.
const withoutZeros = (id) => (/^\d+(\.0+)?$/.test(id) ? id.replace(/\.0+$/, "").replace(/^0+(?=\d)/, "") : id);
function idReader(tables) {
  const clash = tables.some(({ rows, mapping: m }) => {
    const ids = new Set(rows.map((r) => (r.cells[m.studentId] ?? "").trim()));
    return new Set([...ids].map(withoutZeros)).size < ids.size;
  });
  return clash ? (id) => id : withoutZeros;
}

// "Lee, Ann" is Ann Marie Lee. An ID that is used for two people has two names with little in common.
const wordsIn = (name) => new Set(name.toLowerCase().split(/[^\p{L}\p{N}'-]+/u).filter(Boolean));
function samePerson(a, b) {
  if (a === b) return true;
  const [x, y] = [wordsIn(a), wordsIn(b)];
  const both = [...x].filter((w) => y.has(w)).length;
  return both >= Math.min(2, x.size, y.size);
}

function number(text) {
  const t = text.replace(/\s*%$/, "").replace(/^(-?\d+),(\d+)$/, "$1.$2");
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}

// Each student has the shape the scoring module takes, plus a name and the ID as written, which
// scoring never sees:
// { studentId, shownId, name, gradeLevel, daysEnrolled, daysAbsent, attendanceRate,
//   courses: [{ name, mark, earlier }], prior: { gpa, attendanceRate, failedClasses, courses, fromMiddleSchool } }
// A mark is a number from 0 to 120, a letter, or null. Unknown is null, never 0. `earlier` is only
// there when the files have grades from finished grading periods of this semester.
export function buildRoster(tables, given) {
  // A file with a row for each absence shows how many school days there were.
  const settings = { ...given, schoolDays: given.schoolDays || (tables.some((t) => t.mapping.daysEnrolled >= 0) ? null : schoolDaysIn(tables, given)) };
  const students = new Map();
  const issues = [];
  const has = { grades: false, attendance: false };
  const dropped = new Set(); // classes left or passed
  const averaged = new Set(); // students whose days missed are the average of their classes
  const lists = []; // files that only have absences
  const planned = new Map(); // the classes of each student where a file says no more about them
  let gpaOutOf100 = false;
  const past = new Map(); // what files with earlier school years say about each student
  const here = { any: new Set(), listed: new Set() }; // students in this year's files, and in those that list them all
  const readId = idReader(tables);

  for (const table of tables) {
    const { mapping: m, rows } = table;
    issues.push(...(table.notes ?? []));
    if (!hasData(table) && tellsMissing(table)) continue;
    // In a file with a row for each grading period, what each row's grade is for.
    const meets = m.course >= 0 && !hasData(table) ? meetsIn(table, settings) : null;
    const useOf = meets ? (row) => (meets(row) ? "listed" : null) : isDaily(table) ? () => "none" : m.period >= 0 && table.periods ? useOfRow(table) : table.past?.ended ? () => "listed" : () => "now";
    const inPast = table.past?.rows.size ? gradesInPast(table) : null;
    // A file of absences can leave out those who were never absent.
    const listsAll = !inPast && !isDaily(table) && (m.grade >= 0 || ["daysAbsent", "attendanceRate"].every((key) => m[key] < 0));
    const unread = new Map(); // codes in earlier years that stand for no grade known here
    const wholeYear = [];
    const absences = new Map();
    // `key` is the name of a field, or the number of a column.
    const written = (row, key) => (row.cells[typeof key === "number" ? key : m[key]] ?? "").trim();
    // Excel can export 85% as 0.85.
    const values = (key) => rows.map((r) => number(written(r, key))).filter((n) => n !== null);
    const shares = new Map();
    const isShare = (key) => {
      if (!shares.has(key)) shares.set(key, values(key).some((n) => n % 1) && values(key).every((n) => n <= 1));
      return shares.get(key);
    };
    const get = (row, key) => {
      const text = written(row, key);
      if (!text || (typeof key !== "number" && !["grade", ...EARLIER, "lastGrade"].includes(key))) return text;
      if (number(text) !== null) return isShare(key) ? String(Number((number(text) * 100).toFixed(4))) : text;
      return (settings.failCodes?.[text.toUpperCase()] ?? FAILED.has(text.toUpperCase())) ? "F" : text;
    };
    const report = (row, what) => issues.push(`${table.name}, line ${row.line}: ${what}`);

    const highest = (key) => rows.reduce((most, r) => Math.max(most, number(get(r, key)) ?? -Infinity), -Infinity);

    const shownIdIn = (row) => get(row, "studentId").replace(/^(\d+)\.0+$/, "$1");
    const marks = rows.filter((r) => number(get(r, "grade")) !== null).length;
    if (marks >= 3 && highest("grade") <= 5) {
      throw new FileProblem(`${table.name}: the class grades look like a 4 point scale. This version reads percentages from 0 to 100, or letters from A to F.`);
    }
    const mostPresent = highest("attendanceRate");
    const rateScale = mostPresent > -Infinity && mostPresent <= 1 ? 1 : 100;
    const topGpa = highest("gpa");
    const outOf100 = topGpa > 20 && topGpa <= 120 && values("gpa").every((n) => n === 0 || n > 12);
    const gpaScale = topGpa <= 5 || outOf100;
    if (outOf100) gpaOutOf100 = true;
    if (!gpaScale) issues.push(`${table.name}: the GPA column goes up to ${topGpa}, so it was left out. This version reads a GPA out of 4 or out of 100.`);
    const priors = outOf100 ? { ...PRIOR, gpa: ["GPA", (n) => n >= 0 && n <= 120, (n) => (n === 0 ? null : outOfFour(n))] } : PRIOR;

    const failing = failCodesIn(table, settings.failCodes).filter((c) => c.fails);
    if (failing.length) issues.push(`${table.name}: ${failing.map((c) => c.code).join(", ")} ${failing.length === 1 ? "was" : "were"} read as failing, in ${failing.reduce((sum, c) => sum + c.rows, 0)} grades.`);

    // Last year's attendance can be a percent, a share or the days missed.
    const lastYear = plain(table.headers[m.lastAttendance] ?? "").match(/\babs/) ? "days" : highest("lastAttendance") <= 1 ? "share" : "percent";

    for (const row of rows) {
      if (table.past?.later.has(row)) continue;
      const shownId = shownIdIn(row);
      const id = readId(shownId);
      if (!id) {
        report(row, "no student ID, so the row was skipped.");
        continue;
      }
      if (/^\d(\.\d+)?E\+\d+$/i.test(id)) {
        throw new FileProblem(`${table.name}: Excel has shortened the student IDs to numbers like ${id}. Export the file again, and open it here without saving it in Excel first.`);
      }
      let s = students.get(id);
      if (s && shownId.length > s.shownId.length) s.shownId = shownId;
      if (!s) {
        s = { studentId: id, shownId, name: "", gradeLevel: null, daysEnrolled: null, daysAbsent: null, attendanceRate: null, courses: [], prior: { gpa: null, attendanceRate: null, failedClasses: null, courses: [] } };
        students.set(id, s);
      }

      const name = get(row, "name") || [get(row, "firstName"), get(row, "lastName")].filter(Boolean).join(" ");
      if (name && s.name && !samePerson(name, s.name)) report(row, `student ID ${id} is used for both ${s.name} and ${name}. Check the file.`);
      s.name ||= name;
      if (table.past?.rows.has(row)) {
        readPast(row, s, get, table.past.rows.get(row), inPast(row), unread, gpaScale && priors.gpa);
        if (table.past.rows.get(row) === table.past.now - 1) {
          past.get(s).attended.push(attendedLastYear(row, get, rateScale, m.course < 0 && m.period < 0));
          readPrior("failedClasses", priors.failedClasses, row, s, get, report);
          readLastAttendance(row, s, get, report, lastYear);
        }
        continue;
      }
      here.any.add(s);
      if (listsAll) here.listed.add(s);
      const level = get(row, "gradeLevel");
      if (level && levelIn(level)) s.gradeLevel ??= levelIn(level);
      else if (level) report(row, `grade level "${level}" could not be read.`);

      const use = row.noClass ? "none" : useOf(row);
      if (m.lastGrade >= 0) readLastGrade(row, s, get, report, "lastGrade");
      if (use === "last") readLastGrade(row, s, get, report, "grade");
      if (Array.isArray(use)) for (const place of use) readEarlier(row, s, get, report, "grade", place);
      EARLIER.forEach((key, place) => m[key] >= 0 && readEarlier(row, s, get, report, key, place));
      if (use === "now" && m.grade >= 0) readGrade(row, s, get, report);
      if (use === "year") wholeYear.push([row, s]);
      if (use === "listed") planned.set(s, (planned.get(s) ?? new Set()).add(courseName(row, get)));
      if (["now", "year", "none"].includes(use)) readAttendance(row, s, get, report, rateScale, absences);
      for (const key of Object.keys(PRIOR)) if (key !== "gpa" || gpaScale) readPrior(key, priors[key], row, s, get, report);
      readLastAttendance(row, s, get, report, lastYear);
    }
    // A class that is only graded for the whole year has no other row.
    for (const [row, s] of wholeYear) if (!s.courses.some((c) => c.name === courseName(row, get))) readGrade(row, s, get, report);
    if (unread.size) issues.push(`${table.name}: ${[...unread.values()].reduce((a, b) => a + b)} grades from earlier years could not be read and were left out: ${[...unread.keys()].slice(0, 10).join(", ")}.`);
    if (isDaily(table)) readDays(table, absences, (row) => readId(shownIdIn(row)));
    useAttendance(table, absences);
  }
  for (const [s, names] of planned) if (!s.courses.length) s.courses = [...names].map((name) => ({ name, mark: null }));
  absentNever();
  useEarlierYears();

  // A number from 0 to 120, a letter, or null when there is no grade or it cannot be read.
  function readMark(row, key, get, report) {
    const text = get(row, key).toUpperCase();
    const mark = number(text);
    if (mark === null && LETTERS.test(text)) return text;
    if (mark !== null && mark >= 0 && mark <= 120) return mark;
    if (!NO_GRADE.has(text) && settings.failCodes?.[text] !== false) report(row, `class grade "${get(row, key)}" could not be read.`);
    return null;
  }

  function readLastGrade(row, s, get, report, key) {
    if (NOT_GRADED.has(get(row, key).toUpperCase())) return;
    const name = courseName(row, get);
    const mark = readMark(row, key, get, report);
    if (mark !== null && !s.prior.courses.some((c) => c.name === name)) s.prior.courses.push({ name, mark });
  }

  function readEarlier(row, s, get, report, key, position) {
    if (NOT_GRADED.has(get(row, key).toUpperCase())) return;
    const mark = readMark(row, key, get, report);
    if (mark === null) return;
    has.grades = true;
    const name = courseName(row, get);
    let course = s.courses.find((c) => c.name === name);
    if (!course) s.courses.push((course = { name, mark: null }));
    (course.earlier ??= [])[position] = mark;
  }

  function readGrade(row, s, get, report) {
    const name = courseName(row, get);
    if (NOT_GRADED.has(get(row, "grade").toUpperCase())) {
      dropped.add(JSON.stringify([s.studentId, name]));
      return;
    }
    const mark = readMark(row, "grade", get, report);
    if (mark !== null) has.grades = true;
    const before = s.courses.find((c) => c.name === name);
    if (!before) s.courses.push({ name, mark });
    else if (mark !== null && before.mark !== mark) {
      if (before.mark !== null) report(row, `${name} appears more than once for student ${s.studentId}. The later grade, ${mark}, was used.`);
      before.mark = mark;
    }
  }

  // A row from an earlier school year. Its grade level is the one from then.
  function readPast(row, s, get, year, places, unread, gpaIn) {
    if (!past.has(s)) past.set(s, { grades: [], gpas: new Set(), attended: [], year: 0, levels: new Map() });
    const known = past.get(s);
    for (const { column, ...place } of places) {
      const text = get(row, column).toUpperCase();
      if (NOT_GRADED.has(text)) continue;
      const mark = readMark(row, column, get, () => unread.set(text, (unread.get(text) ?? 0) + 1));
      if (mark !== null) known.grades.push({ year, ...place, name: courseName(row, get), mark });
    }
    const gpa = number(get(row, "gpa"));
    if (gpaIn && gpa !== null && gpaIn[1](gpa)) known.gpas.add(gpaIn[2] ? gpaIn[2](gpa) : gpa);
    if (year > known.year) Object.assign(known, { year, levels: new Map() });
    const level = year === known.year ? levelIn(get(row, "gradeLevel")) : null;
    if (level) known.levels.set(level, (known.levels.get(level) ?? 0) + 1);
  }

  // The share of school days present in a row from last year, or null. Days missed in one class or one
  // semester say nothing without the days they are out of.
  function attendedLastYear(row, get, rateScale, wholeYear) {
    const [absent, enrolled, rate] = ["daysAbsent", "daysEnrolled", "attendanceRate"].map((key) => number(get(row, key)));
    const days = enrolled ?? (wholeYear ? termLength(WHOLE_YEAR) : 0);
    if (absent !== null && absent >= 0 && days > 0 && absent <= days) return 1 - absent / days;
    return rate !== null && rate >= 0 && rate <= rateScale ? rate / rateScale : null;
  }

  // The grade level a student had in the newest of their earlier years. Summer school can already have
  // the next one, so the level on most rows counts.
  function levelBefore(s) {
    return [...(past.get(s)?.levels ?? [])].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0];
  }

  // Fills in what the rest of the files leave out. Somebody who is only in earlier years has left when
  // the files say who is here. Otherwise those with grades from the newest year are, except for seniors.
  function useEarlierYears() {
    if (!past.size) return;
    const newest = largest([...past.values()].map((p) => p.year));
    const { now, to } = tables.find((t) => t.past && [...t.past.rows.values()].includes(newest)).past;
    const were = [...past.values()].filter((p) => p.year === newest).length;
    const known = here.listed.size > 0 || here.any.size >= were / 2;
    // A GPA that changes from row to row is not the one from before this semester.
    for (const [s, { gpas, attended }] of past) {
      if (gpas.size === 1) s.prior.gpa ??= [...gpas][0];
      const known = attended.filter((share) => share !== null);
      if (known.length) s.prior.attendanceRate ??= Number((known.reduce((a, b) => a + b) / known.length).toFixed(4));
    }
    usePast(new Map([...past].map(([s, { grades }]) => [s, grades])), settings);
    let [left, moved] = [0, 0];
    for (const [id, s] of students) {
      const { year } = past.get(s) ?? {};
      const level = levelBefore(s);
      const elsewhere = (level === 12 || level < 8) && year === now - 1; // not in high school now
      if (!here.any.has(s) && (known || year !== newest || elsewhere)) {
        students.delete(id);
        left++;
      } else if (s.gradeLevel === null && level && level < 12 && year === now - 1) {
        s.gradeLevel = level + 1;
        moved++;
      }
    }
    if (left) issues.push(`${left} ${left === 1 ? "student" : "students"} ${known ? "only in grades from earlier school years" : `who had no grades in ${to}, or were ${[...past.keys()].some((s) => levelBefore(s) < 8) ? "below grade 8 or " : ""}in grade 12 then,`} ${left === 1 ? "is" : "are"} not on the list.`);
    if (moved) issues.push(`Grade levels are the ones from ${to}, plus one.`);
  }

  // Collects what each row says, because some files count the days missed in each class.
  function readAttendance(row, s, get, report, rateScale, absences) {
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
    if (!absences.has(s)) absences.set(s, new Map());
    const byClass = absences.get(s);
    const before = byClass.get(courseName(row, get));
    if (before && missedMore(before, next) !== 0) twoFigures(row, s, report);
    if (!before || missedMore(before, next) > 0) byClass.set(courseName(row, get), next);
  }

  // Counts the rows with a date. `lists` keeps the files that only have absences.
  function readDays(table, absences, idOf) {
    const { days, everyDay, unread } = countDays(table, settings, idOf);
    if (unread) issues.push(`${table.name}: ${unread} ${unread === 1 ? "row has" : "rows have"} no date that could be read, so ${unread === 1 ? "it was" : "they were"} left out.`);
    for (const [id, { missed, listed }] of days) {
      if (everyDay && !listed) continue;
      has.attendance = true;
      const total = everyDay ? listed : null;
      absences.set(students.get(id), new Map([["", { daysAbsent: Math.min(missed, total ?? settings.schoolDays ?? missed), daysEnrolled: total, attendanceRate: null }]]));
    }
    if (!everyDay) lists.push({ name: table.name, ids: new Set(days.keys()) });
  }

  // Somebody who is not in a list of absences was never absent. But when nobody in a grade is in
  // it, the list probably leaves out that grade.
  function absentNever() {
    if (!lists.length) return;
    const all = [...students.values()];
    const listed = (s) => lists.some(({ ids }) => ids.has(s.studentId));
    const covered = new Set(all.filter(listed).map((s) => s.gradeLevel));
    const never = all.filter((s) => covered.has(s.gradeLevel) && absenceRate(s, settings.schoolDays) === null);
    for (const s of never) s.daysAbsent = 0;
    if (never.length) issues.push(`${lists[0].name} lists absences only. ${never.length} ${never.length === 1 ? "student is" : "students are"} not in it, so ${never.length === 1 ? "that student was" : "they were"} counted as never absent.`);
  }

  // Above 0 when the second one missed more, and 0 when they missed the same.
  function missedMore(before, after) {
    const more = absenceRate(after, settings.schoolDays) - absenceRate(before, settings.schoolDays);
    return Math.abs(more) > 0.0005 ? more : 0;
  }
  function twoFigures(row, s, report) {
    report(row, `student ${s.studentId} has more than one attendance figure. The higher absence was used.`);
  }

  function readPrior(key, [what, usable, convert = (n) => n], row, s, get, report) {
    const text = get(row, key);
    if (NO_GRADE.has(text.toUpperCase())) return;
    const given = number(text);
    const value = given === null ? null : convert(given);
    if (given === null || !usable(given)) report(row, `${what} "${text}" could not be read.`);
    else if (value === null) return;
    else if (s.prior[key] !== null && s.prior[key] !== value) report(row, `student ${s.studentId} has more than one ${what}. The first was used.`);
    else s.prior[key] = value;
  }

  function readLastAttendance(row, s, get, report, unit) {
    const text = get(row, "lastAttendance");
    if (NO_GRADE.has(text.toUpperCase())) return;
    const value = number(text);
    const rate = value === null ? null : unit === "days" ? 1 - value / termLength(WHOLE_YEAR) : unit === "share" ? value : value / 100;
    if (rate === null || rate < 0 || rate > 1) report(row, `attendance last year "${text}" could not be read.`);
    else s.prior.attendanceRate ??= Number(rate.toFixed(4));
  }

  // One figure for each student. Days missed that differ from class to class are averaged, and
  // give way to a file with one figure for the whole day.
  function useAttendance({ name }, absences) {
    let count = 0;
    for (const [s, byClass] of absences) {
      const all = [...byClass.values()];
      const differs = all.some((a) => missedMore(all[0], a) !== 0);
      if (differs) count++;
      const known = absenceRate(s, settings.schoolDays) !== null;
      if (differs && known) continue;
      if (known && !averaged.has(s) && missedMore(s, all[0]) !== 0) {
        issues.push(`${name}: student ${s.studentId} has more than one attendance figure. The higher absence was used.`);
        if (missedMore(s, all[0]) < 0) continue;
      }
      if (differs) averaged.add(s);
      else averaged.delete(s);
      Object.assign(s, differs ? averageOf(all) : all[0]);
    }
    if (count) issues.push(`${name}: days missed differ from class to class, so the average of a student's classes was used.`);
  }

  function averageOf(all) {
    const mean = (value) => all.reduce((sum, a) => sum + value(a), 0) / all.length;
    if (all.some((a) => a.daysAbsent === null)) return { daysAbsent: null, daysEnrolled: null, attendanceRate: Number((1 - mean((a) => absenceRate(a, settings.schoolDays))).toFixed(4)) };
    return { daysAbsent: Math.round(mean((a) => a.daysAbsent)), daysEnrolled: all.some((a) => a.daysEnrolled === null) ? null : Math.round(mean((a) => a.daysEnrolled)), attendanceRate: null };
  }

  // A list says more than a number. Work that was due before this semester began no longer counts, give or
  // take two weeks.
  function useMissingWork(schoolDays) {
    const files = tables.filter(tellsMissing);
    const unknown = new Set();
    for (const some of [files.filter(listsAssignments), files.filter((t) => !listsAssignments(t))]) {
      const current = some.flatMap((t) => missingIn(t, settings)).filter(({ due }) => !due || !schoolDays || weekdaysAfter(due, settings.recordsDate) <= schoolDays + 10);
      for (const [id, missing] of Map.groupBy(current, (w) => readId(w.id))) {
        const s = students.get(id);
        if (s) s.missingWork ??= byClass(missing);
        else unknown.add(id);
      }
    }
    if (unknown.size) issues.push(`${unknown.size} ${unknown.size === 1 ? "student" : "students"} with missing assignments ${unknown.size === 1 ? "is" : "are"} in none of the other files, so that work was left out.`);
  }

  const list = [...students.values()];
  for (const s of list) {
    s.courses = s.courses.filter((c) => !dropped.has(JSON.stringify([s.studentId, c.name])));
    for (const c of s.courses) if (c.earlier) c.earlier = c.earlier.filter((mark) => mark !== undefined);
  }
  if (!list.length) throw new FileProblem("No students were found in these files.");
  // On the first day there may be nothing yet but what is known from before.
  const before = ({ prior }) => prior.gpa !== null || prior.attendanceRate !== null || prior.failedClasses !== null || prior.courses.length > 0;
  if (!has.grades && !has.attendance && !list.some(before)) throw new FileProblem("No grades or attendance could be read. Check that the right columns are chosen.");
  for (const s of list) s.name ||= `Student ${s.studentId}`;
  blankUngraded(list, issues);
  blankNoGpa(list, issues);
  // Somebody who repeats 9th grade has grades from high school.
  if (newToHighSchool(settings)) for (const s of list) if (s.gradeLevel === 9 && !(levelBefore(s) > 8) && (s.prior.gpa !== null || s.prior.courses.length)) s.prior.fromMiddleSchool = true;
  // With nothing from this semester yet, it has only just begun, whatever the date suggests.
  const schoolDays = has.grades || has.attendance ? daysIntoTerm(list, settings, issues) : settings.schoolDays || 1;
  leaveOutUngraded(list, { ...settings, schoolDays }, tables.some((t) => t.periods), issues);
  useMissingWork(schoolDays);
  const termDays = schoolDays && settings.termEnds ? schoolDays + weekdaysAfter(settings.recordsDate, settings.termEnds) : null;
  return { students: list, issues: [...new Set(issues)], has, settings: { ...settings, schoolDays, termDays, ...(gpaOutOf100 && { gpaOutOf100 }) } };
}

// How far into the term it is decides how much an early grade is trusted. The counselor says
// so, or the longest enrollment in the file. The dates give a guess when neither does.
function daysIntoTerm(students, settings, issues) {
  const guess = guessSchoolDays(settings);
  const longest = students.reduce((most, s) => Math.max(most, s.daysEnrolled ?? 0), 0);
  if (settings.schoolDays) return settings.schoolDays;
  if (!longest || guess === null || longest <= guess + 35) return longest || guess;
  // In spring, many exports count days since August. The shares missed are used as they are.
  issues.push(`Attendance covers ${longest} school days, more than this ${spanOf(settings)} so far. The list assumes about ${guess} days of it have passed. If that is wrong, enter the last day of the term.`);
  return guess;
}

// Some systems export 0 for a class whose teacher has not entered anything. When most of a
// class has exactly 0, those zeros are read as no mark yet.
function blankUngraded(students, issues) {
  const classes = Map.groupBy(students.flatMap((s) => s.courses).filter((c) => c.mark !== null), (c) => c.name);
  for (const [name, marks] of classes) {
    const zeros = marks.filter((c) => c.mark === 0);
    if (marks.length < 5 || zeros.length <= marks.length / 2) continue;
    for (const c of zeros) c.mark = null;
    issues.push(`${name}: ${zeros.length} of ${marks.length} students have a 0, so those were read as not graded yet.`);
  }
}

// Some also export a GPA of 0 for students who have none yet, such as new 9th graders.
function blankNoGpa(students, issues) {
  for (const [level, all] of Map.groupBy(students.filter((s) => s.prior.gpa !== null), (s) => s.gradeLevel)) {
    const zeros = all.filter((s) => s.prior.gpa === 0);
    if (all.length < 5 || zeros.length <= all.length / 2) continue;
    for (const s of zeros) s.prior.gpa = null;
    issues.push(`${zeros.length} of ${all.length} students${level ? ` in grade ${level}` : ""} have a GPA of 0, so those were read as having none yet.`);
  }
}

// Classes that nobody can fail, when they are in a file with grades at all.
const NEVER_GRADED = /\b(home ?room|advisory|advisement|lunch|study hall|(early|late) (release|arrival|dismissal)|release (time|period)|(free|open|activity) period|off[- ]campus(?! sports)|mod(ified)? sched(ule)?|in[- ]school suspension|unscheduled|no class|aide)\b/i;
const SETTLED = 15; // school days. By then somebody in every class has a grade.

// Leaves out homeroom and lunch, and classes that ended in the fall, when nobody in them has a grade now.
// A class that ended is part of the past. Without knowing when a grading period began, blank grades can
// also mean that one has just started.
function leaveOutUngraded(students, settings, periodsKnown, issues) {
  const classes = [...Map.groupBy(students.flatMap((s) => s.courses), (c) => c.name)];
  const graded = classes.filter(([, all]) => all.some((c) => c.mark !== null));
  const settled = graded.length > 0 && periodsKnown && (periodDays(settings) ?? settings.schoolDays ?? 0) >= SETTLED;
  const out = new Set(classes.filter((c) => !graded.includes(c) && (NEVER_GRADED.test(c[0]) || (settled && c[1].length >= 5))).map(([name]) => name));
  if (out.size === 0 || out.size === classes.length) return;
  for (const s of students) {
    for (const { name, earlier } of s.courses) {
      if (out.has(name) && earlier?.length && !s.prior.courses.some((c) => c.name === name)) s.prior.courses.push({ name, mark: semesterMark({ mark: null, earlier }, { passingPercent: settings.passingMark }, RULESET.settings) });
    }
    s.courses = s.courses.filter((c) => !out.has(c.name));
  }
  const names = [...out].sort();
  issues.push(`Nobody has a grade in ${names.slice(0, 5).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}, so ${names.length === 1 ? "this class was" : "these classes were"} left out.`);
}

// The share of school days missed, or null when it is not known.
export function absenceRate(student, schoolDaysElapsed) {
  const days = student.daysEnrolled ?? schoolDaysElapsed;
  if (student.daysAbsent !== null && days) return student.daysAbsent / days;
  return student.attendanceRate === null ? null : 1 - student.attendanceRate;
}

export const forScoring = ({ name, shownId, missingWork, ...rest }) => rest;
