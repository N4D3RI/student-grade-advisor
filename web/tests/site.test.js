import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { checkText, missingText, neededToPass, nextStep, reasonText } from "../js/advice.js";
import { familyMessage } from "../js/family.js";
import { backtest, backtestText, verdict } from "../js/backtest.js";
import { guessMapping, mappingProblems, readTable, usePeriods } from "../js/columns.js";
import { decode, parseCsv } from "../js/csv.js";
import { allChanges, compare } from "../js/changes.js";
import { contextOf, earlierMarks, guessRestart, marksIn, mayHaveStartedOver, periodDays, periodOver, restartSince, withRestart } from "../js/periods.js";
import { byAttendance, byGrades, inOrder, outdated, weekStart, weeklyPlan } from "../js/plan.js";
import * as log from "../js/records.js";
import { percentChange, semesterResults, summaryText } from "../js/results.js";
import { buildRoster, forScoring } from "../js/roster.js";
import { sampleFiles, sampleFinals } from "../js/sample.js";
import { guessSchoolDays, periodOf, weekdaysAfter } from "../js/schoolyear.js";
import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";

const SETTINGS = { term: "Fall", termEnds: "2027-01-22", recordsDate: "2026-12-01", passingMark: 60, schoolDays: null };
const read = (csv, settings = SETTINGS) => buildRoster([].concat(csv).map((t, i) => readTable(`f${i}.csv`, t)), settings);
const score = (roster) => scoreAll(roster.students.map(forScoring), contextOf(roster.settings), RULESET);
const cells = (text) => parseCsv(text).map((r) => r.cells);

test("csv: quotes, line breaks, blank lines, other separators", () => {
  assert.deepEqual(cells('\uFEFFa,b\r\n"x, ""y""","1\n2"\r\n\r\n'), [["a", "b"], ['x, "y"', "1\n2"]]);
  assert.deepEqual(cells("a;b\n1,5;2"), [["a", "b"], ["1,5", "2"]]);
  assert.deepEqual(parseCsv('a,b\n"1\n2",3\n4,5').map((r) => r.line), [1, 2, 4]);
  assert.throws(() => parseCsv('a,b\n"open,1'), /line 2/);
});

test("decode: Windows names, UTF-16 and Excel workbooks", () => {
  assert.equal(decode(Uint8Array.from([0x4a, 0x6f, 0x73, 0xe9])), "José");
  assert.equal(decode(Uint8Array.from([0xff, 0xfe, 0x41, 0])), "A");
  assert.throws(() => decode(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0])), /older Excel file/);
});

test("csv: a web page with a table, as some systems export for Excel", () => {
  const page = `<html><body><table border=1><tr><th>ID<th>Course</th><th>Score</th></tr>\n<tr><td>1</td><td><b>Art</b> &amp; Design</td><td>&nbsp;</td></tr><tr><td></td></tr></table></body></html>`;
  assert.deepEqual(parseCsv(page), [{ line: 1, cells: ["ID", "Course", "Score"] }, { line: 2, cells: ["1", "Art & Design", ""] }]);
});

test("columns: Grade is a year or a mark depending on its values", () => {
  const rows = (...values) => values.map((v) => ({ cells: [v] }));
  assert.equal(guessMapping(["Grade"], rows("9", "10", "12th")).gradeLevel, 0);
  assert.equal(guessMapping(["Grade"], rows("9", "88")).grade, 0);
  assert.equal(guessMapping(["Grade"], rows("B+", "A")).grade, 0);
  const both = ["B+", "88"].map((_, i) => ({ cells: [["B+", "D"][i], ["88%", "61.5"][i]] }));
  assert.equal(guessMapping(["Letter Grade", "Percent"], both).grade, 1, "percentages say more than letters");
  assert.equal(guessMapping(["Percent", "Letter Grade"], both.map((r) => ({ cells: r.cells.toReversed() }))).grade, 0);
});

test("columns: a letter fills in for a percent that is blank or 0", () => {
  const r = read("ID,Course,Letter Grade,Percent\n1,Art,B,0\n1,Math,F,0\n1,PE,W,\n1,Band,D,\n1,Lab,C,71\n1,Gym,,0\n2,Lab,A,95\n2,Art,A,91");
  assert.deepEqual(r.students[0].courses.map((c) => [c.name, c.mark]), [["Art", "B"], ["Math", 0], ["Band", "D"], ["Lab", 71], ["Gym", 0]]);
});

test("columns: finds the header under a title row, and asks for what is missing", () => {
  const t = readTable("a.csv", "Lincoln High,,\nStudent ID,Course,Grade %\n1,Art,80");
  assert.deepEqual(t.headers, ["Student ID", "Course", "Grade %"]);
  assert.match(mappingProblems([readTable("a.csv", "Name,Score\nA,80")], SETTINGS)[0], /student ID/);
  const days = [readTable("a.csv", "ID,Absences\n1,4")];
  assert.match(mappingProblems(days, SETTINGS)[0], /school days/);
  assert.deepEqual(mappingProblems(days, { ...SETTINGS, schoolDays: 50 }), []);
});

test("roster: joins files by ID and keeps leading zeros", () => {
  const r = read(["ID,Name,Course,Score\n007,Ana,Art,55\n007,Ana,Math,B+", "ID,Days Absent,Days Enrolled\n007,9,60\n7,0,60"]);
  assert.equal(r.students.length, 2);
  assert.deepEqual(r.students[0].courses.map((c) => c.mark), [55, "B+"]);
  assert.equal(r.students[0].daysAbsent, 9);
  assert.equal(r.students[1].name, "Student 7");
});

test("roster: an ID that lost its zeros in Excel is the same student, and a shortened one is refused", () => {
  const r = read(["ID,Course,Score\n1234,Art,55\n1235,Art,80", "ID,Days Absent,Days Enrolled\n001234,9,60\n001235.0,0,60"]);
  assert.deepEqual(r.students.map((s) => [s.studentId, s.shownId, s.daysAbsent]), [["1234", "001234", 9], ["1235", "001235", 0]]);
  assert.equal(forScoring(r.students[0]).shownId, undefined);
  assert.throws(() => read("ID,Course,Score\n1.00E+09,Art,55\n1.00E+09,Art,80"), /shortened the student IDs/);
});

test("roster: grades given as shares are read as percentages", () => {
  const marks = (...values) => read(`ID,Course,Score\n${values.map((v, i) => `${i},Art,${v}`).join("\n")}`).students.map((s) => s.courses[0].mark);
  assert.deepEqual(marks(0.855, 1, 0, "F"), [85.5, 100, 0, "F"]);
  assert.deepEqual(marks(0.5, 88, 91), [0.5, 88, 91], "a single low grade is what it says");
});

test("roster: unreadable values become unknown and are reported, never 0", () => {
  const r = read("ID,Course,Score,Days Absent,Days Enrolled\n1,Art,banana,70,60\n2,Art,INC,x,60\n3,Art,,,\n4,Art,0,0,60\n,Art,90,0,60");
  assert.deepEqual(r.students.map((s) => s.courses[0].mark), [null, null, null, 0]);
  assert.deepEqual(r.students.map((s) => s.daysAbsent), [null, null, null, 0]);
  assert.equal(r.issues.length, 4);
});

test("roster: zeros in a class nobody has graded yet are not grades", () => {
  const file = (...marks) => read(`ID,Course,Score\n${marks.map((m, i) => `${i},Art,${m}\n${i},Math,80`).join("\n")}`);
  const art = (r) => r.students.map((s) => s.courses[0].mark);
  const empty = file(0, 0, 0, 0, 90, "");
  assert.deepEqual(art(empty), [null, null, null, null, 90, null]);
  assert.match(empty.issues[0], /Art: 4 of 5 students have a 0/);
  assert.deepEqual(art(file(0, 0, 0, 80, 85, 90)), [0, 0, 0, 80, 85, 90], "half of a class may be real");
  assert.deepEqual(art(file(0, 0, 0, 90)), [0, 0, 0, 90], "too few students to tell");
});

test("roster: a class passed, left or never graded is not counted, and an incomplete one is unknown", () => {
  const r = read("ID,Course,Score\n1,Art,W\n1,Lunch,NG\n1,Yearbook,P\n1,Math,80\n1,PE,INC");
  assert.deepEqual(r.students[0].courses, [{ name: "Math", mark: 80 }, { name: "PE", mark: null }]);
});

test("roster: the length of the term comes from the date it ends", () => {
  assert.equal(weekdaysAfter("2026-12-04", "2026-12-07"), 1, "Friday to Monday");
  assert.equal(weekdaysAfter("2026-12-01", "2026-12-15"), 10);
  assert.deepEqual([weekdaysAfter("2026-12-01", "2026-12-01"), weekdaysAfter("2026-12-01", "2026-11-01")], [0, 0]);
  const days = (more) => read("ID,Course,Score,Days Absent,Days Enrolled\n1,Art,50,0,45", { ...SETTINGS, ...more }).settings.termDays;
  assert.equal(days({ termEnds: "2026-12-21" }), 59);
  assert.equal(days({ termEnds: "" }), null);
  assert.equal(weekdaysAfter("2026-12-18", "2027-01-08"), 8, "without the last week of December");
  assert.equal(days({ termEnds: "2026-11-01" }), 45, "already over");
});

test("roster: the dates say how far into the semester it is when the files do not", () => {
  const guess = (recordsDate, termEnds = "") => guessSchoolDays({ recordsDate, termEnds });
  assert.deepEqual(["2026-08-10", "2026-10-01", "2026-12-15", "2027-01-10", "2027-02-19", "2027-06-04"].map((d) => guess(d)), [3, 27, 80, null, 22, 88]);
  assert.equal(guess("2027-01-10", "2027-01-22"), 78, "the last day of the term says more than the month");
  assert.equal(guess("2026-10-01", "2026-12-18"), 32);
  assert.equal(guess("2026-10-01", "2027-06-11"), 27, "unless it is the end of the school year");
  const at = (csv, over) => read(csv, { ...SETTINGS, termEnds: "", ...over }).settings.schoolDays;
  const [grades, days] = ["ID,Course,Score\n1,Art,80", (n) => `ID,Course,Score,Days Absent,Days Enrolled\n1,Art,80,1,${n}`];
  assert.equal(at(grades, { recordsDate: "2026-10-01" }), 27);
  assert.equal(at(grades, { recordsDate: "2026-10-01", schoolDays: 33 }), 33, "the counselor knows better");
  assert.equal(at(days(36), { recordsDate: "2026-10-01" }), 36, "and so does the file");
  // Attendance since August, opened in February.
  const spring = read(days(115), { ...SETTINGS, termEnds: "", recordsDate: "2027-02-19" });
  assert.equal(spring.settings.schoolDays, 22);
  assert.equal(spring.students[0].daysEnrolled, 115);
  assert.match(spring.issues[0], /covers 115 school days/);
});

test("roster: refuses a 4 point scale, reports repeats and shared IDs", () => {
  assert.throws(() => read("ID,Score\n1,3.2\n2,4.0\n3,2.1"), /4 point/);
  const r = read("ID,Name,Course,Score,Days Absent,Days Enrolled\n1,Ana,Art,50,8,60\n1,Bo,Art,70,2,60");
  assert.equal(r.students[0].courses[0].mark, 70);
  assert.equal(r.students[0].daysAbsent, 8);
  assert.equal(r.issues.length, 3);
});

test("roster: attendance percent, as 0 to 100 or 0 to 1", () => {
  assert.equal(read("ID,Attendance Rate\n1,85%\n2,99").students[0].attendanceRate, 0.85);
  assert.equal(read("ID,Attendance Rate\n1,0.85\n2,1").students[1].attendanceRate, 1);
});

test("roster: last year's GPA and failed classes are read when given, and never guessed", () => {
  const r = read(["ID,Course,Score\n1,Art,80\n2,Art,80\n3,Art,80", "ID,Cumulative GPA,Classes Failed Last Semester\n1,2.5,1\n2,N/A,\n3,-1,1.5\n1,3.0,1"]);
  assert.deepEqual(r.students.map((s) => [s.prior.gpa, s.prior.failedClasses]), [[2.5, 1], [null, null], [null, null]]);
  assert.equal(r.issues.length, 3);
  assert.match(r.issues[2], /more than one GPA. The first was used/);
  const hundred = read("ID,Course,Score,GPA\n1,Art,80,91\n2,Art,80,3");
  assert.deepEqual(hundred.students.map((s) => s.prior.gpa), [null, null]);
  assert.match(hundred.issues[0], /GPA column goes up to 91, so it was left out/);
  // The history reaches the scoring: a lower GPA makes the same grades more urgent.
  const { results } = score(read("ID,Course,Score,GPA,Failed Classes\n1,Art,55,3.9,0\n2,Art,55,1.2,0\n3,Art,55,1.2,2"));
  assert.ok(results[0].score < results[1].score && results[1].score < results[2].score);
});

test("roster: last year's attendance is never taken for this year's", () => {
  const rates = (csv) => read(["ID,Course,Score\n1,Art,80\n2,Art,80", csv]).students.map((s) => s.prior.attendanceRate);
  assert.deepEqual(rates("ID,Prior Year Attendance %\n1,91.5\n2,100%"), [0.915, 1]);
  assert.deepEqual(rates("ID,Attendance Rate Last Year\n1,0.9\n2,"), [0.9, null]);
  // A school year has 176 days here.
  assert.deepEqual(rates("ID,Last Year Total Absences\n1,44\n2,0"), [0.75, 1]);
  const both = read("ID,Previous School Year Days Absent,Days Absent,Days Enrolled\n1,22,3,60\n2,x,0,60\n3,200,0,60");
  assert.deepEqual(both.students.map((s) => [s.prior.attendanceRate, s.daysAbsent]), [[0.875, 3], [null, 0], [null, 0]]);
  assert.equal(both.issues.filter((i) => /attendance last year/.test(i)).length, 2);
  // It reaches the scoring: the same grades are more urgent after a year with many absences.
  const { results } = score(read("ID,Course,Score,GPA,Attendance Last Year\n1,Art,55,2.5,98\n2,Art,55,2.5,75"));
  assert.ok(results[1].score > results[0].score);
  // And a low start says both, the GPA always with a decimal.
  const start = score(read("ID,Course,Score,GPA,Attendance Last Year\n1,Art,,1,91\n2,Art,,1.666,85.25", { ...SETTINGS, schoolDays: 1 })).results;
  assert.deepEqual(start.map((x) => x.reasons.map((r) => reasonText(r))), [["Before this semester: 1.0 GPA and 91% attendance"], ["Before this semester: 1.67 GPA and 85.3% attendance"]]);
  // That is all there is on a first day, also in January, when the date alone does not tell. A file with nothing at all is still refused.
  const first = read("ID,GPA,Attendance Last Year\n1,1.5,91", { ...SETTINGS, recordsDate: "2027-01-06", termEnds: "" });
  assert.deepEqual([first.settings.schoolDays, score(first).results[0].level], [1, "some_signs"]);
  assert.throws(() => read("ID,Course,Score,GPA\n1,Art,,\n2,Art,,"), /No grades or attendance could be read/);
});

test("roster: last semester's grades can be a column, or a file of their own", () => {
  const r = read("ID,Course,Score,Last Semester Grade\n1,Art,80,55\n1,Math,W,F\n1,Band,,\n2,Art,90,abc");
  const course = (name, mark) => ({ name, mark });
  assert.deepEqual(r.students.map((s) => s.prior.courses), [[course("Art", 55), course("Math", "F")], []]);
  assert.deepEqual(r.students[0].courses, [course("Art", 80), course("Band", null)]);
  assert.equal(r.issues.length, 1);

  const table = readTable("last.csv", "ID,Course,Final Grade\n1,Art,55\n1,Civics,70");
  Object.assign(table.mapping, { lastGrade: table.mapping.grade, grade: -1 });
  assert.deepEqual(mappingProblems([table], SETTINGS), []);
  const both = buildRoster([readTable("now.csv", "ID,Course,Score\n1,Art,80"), table], SETTINGS).students[0];
  assert.deepEqual([both.courses, both.prior.courses], [[course("Art", 80)], [course("Art", 55), course("Civics", 70)]]);
  assert.deepEqual(score(r).results[0].reasons.map((r) => reasonText(r)), ["Failing grades in 2 classes last semester: Math (F), Art (55%)"]);
});

test("roster: a very long file can be read", () => {
  const rows = Array.from({ length: 200000 }, (_, i) => `${i % 25000},C${i % 8},${50 + (i % 50)},0,60`);
  assert.equal(read(`ID,Course,Score,Days Absent,Days Enrolled\n${rows.join("\n")}`).students.length, 25000);
});

test("grading periods: the names schools use are recognized, and other headers are left alone", () => {
  const read = (...names) => names.map((name) => Object.values(periodOf(name) ?? {}).join(" "));
  assert.deepEqual(new Set(read("Q1", "Q1 %", "Q1 Final Grade", "1st Quarter", "First Quarter", "QTR 1", "MP1", "Marking Period 1", "1st Nine Weeks", "9WK1", "2026-27 Q1")), new Set(["quarter 1"]));
  assert.deepEqual(new Set(read("S2", "SEM 2", "2nd Semester", "Semester 2 Average", "Spring 2027")), new Set(["semester 2"]));
  assert.deepEqual(new Set(read("6W3", "3rd Six Weeks", "3rd 6 weeks", "SW3")), new Set(["six weeks 3"]));
  assert.deepEqual(read("T1", "Tri 2", "E1", "Sem 1 Exam", "Final Exam", "Y1", "Final Grade", "2026-2027"), ["term 1", "trimester 2", "exam 1", "exam ", "exam ", "year 1", "final ", "year "]);
  assert.deepEqual(new Set(read("Grade", "Current Grade", "Semester Grade", "Percent", "Course", "Q1 Absences", "Period 1", "Algebra 1", "English 9", "S1 Credits", "ID")), new Set([""]));
});

const withPeriods = (csv, when) => {
  const table = readTable("f.csv", csv);
  usePeriods(table, when);
  return table;
};
const matched = ({ mapping, headers }) => ["grade", "earlierGrade", "earlierGrade2", "lastGrade"].map((key) => headers[mapping[key]] ?? "");

test("grading periods: a column for each gives the newest, the earlier and last semester's grades", () => {
  const file = (head, ...marks) => `ID,Course,${head}\n${[1, 2, 3].map((i) => `${i},Art,${marks.join(",")}`).join("\n")}`;
  const at = (head, marks, when) => matched(withPeriods(file(head, ...marks), when));
  const year = "Q1,Q2,E1,S1,Q3,Q4,S2";
  assert.deepEqual(at(year, [70, "", "", "", "", "", ""], { date: "2026-10-01" }), ["Q1", "", "", ""]);
  assert.deepEqual(at(year, [70, 80, "", "", "", "", ""], { date: "2026-11-20" }), ["Q2", "Q1", "", ""]);
  assert.deepEqual(at(year, [70, 80, "", 75, "", "", ""], { date: "2026-11-20" }), ["S1", "", "", ""], "a grade for the semester so far says it all");
  assert.deepEqual(at(year, [70, 80, 60, 74, 90, 50, ""], { date: "2027-04-20" }), ["Q4", "Q3", "", "S1"]);
  assert.deepEqual(at(year, [70, 80, 60, 74, "", "", ""], { date: "2027-02-03" }), ["S2", "", "", "S1"], "no grades yet this semester");
  assert.deepEqual(at("6W1,6W2,6W3,Sem 1", [70, 80, 60, ""], { date: "2026-12-01" }), ["6W3", "6W1", "6W2", ""]);
  assert.deepEqual(at("Q1 Letter,Q1 Percent,Q2 Letter,Q2 Percent", ["C", 70, "B", 80], { date: "2026-11-20" }), ["Q2 Percent", "Q1 Percent", "", ""]);
  assert.deepEqual(at("Q1,Current Grade", [70, 80], { date: "2026-11-20" }), ["Current Grade", "", "", ""], "taken at its word");
  assert.deepEqual(at("Q1,Q2", [70, 80], { date: "2026-11-20", now: 2 }), ["Q1", "", "", ""], "the counselor chose Q1");
  assert.equal(matched(withPeriods("ID,Q1,Q2\n1,3,4", {}))[0], "", "without a class these could be days absent");

  // A semester that is over, tested with one file.
  assert.deepEqual([at(year, [70, 80, 60, 74, 90, 50, 70], { over: true }), at(year, [70, 80, 60, 74, 90, 50, 70], { final: true })].map((m) => m[0]), ["Q3", "S2"]);
  assert.deepEqual([at(year, [70, 80, 60, 74, 90, 50, 70], { over: true, date: "2025-10-20" }), at(year, [70, 80, 60, 74, 90, 50, 70], { final: true, date: "2025-10-20" })].map((m) => m[0]), ["Q1", "S1"]);
  assert.deepEqual([at("Midterm Grade,Final Grade", [70, 80], { over: true }), at("Midterm Grade,Final Grade", [70, 80], { final: true })].map((m) => m[0]), ["Midterm Grade", "Final Grade"]);
});

test("grading periods: a row for each works too, and classes that ran at another time are placed", () => {
  const roster = (csv, date) => buildRoster([withPeriods(csv, { date })], { ...SETTINGS, recordsDate: date, schoolDays: 55 });
  const stored = "[1]Student_Number,[1]LastFirst,StoreCode,Course_Name,Grade,Percent,Absences\n";
  const r = roster(`${stored}1,"Ng, Al",Q1,Art,C,70,2\n1,"Ng, Al",Q2,Art,F,50,4\n1,"Ng, Al",Q1,Math,B,80,2\n1,"Ng, Al",E1,Math,F,10,\n1,"Ng, Al",Q1,PE,A,95,2\n1,"Ng, Al",Q2,PE,W,,`, "2026-11-20");
  assert.deepEqual(r.students[0].courses, [{ name: "Art", mark: 50, earlier: [70] }, { name: "Math", mark: null, earlier: [80] }], "an exam is not a grade so far, and PE was dropped");
  assert.deepEqual([r.students[0].name, r.students[0].daysAbsent, r.issues], ["Ng, Al", 4, []]);

  const terms = "ID,Course,Term,Grade\n1,Art,S1,55\n1,Math,2026-2027,80\n1,Civics,S2,65\n2,Math,2026-2027,90";
  const [fall, spring] = ["2026-11-20", "2027-04-20"].map((date) => roster(terms, date).students[0]);
  assert.deepEqual([fall.courses, fall.prior.courses], [[{ name: "Art", mark: 55 }, { name: "Math", mark: 80 }], []]);
  assert.deepEqual([spring.courses, spring.prior.courses], [[{ name: "Civics", mark: 65 }, { name: "Math", mark: 80 }], [{ name: "Art", mark: 55 }]]);

  assert.deepEqual(roster("ID,Course,Quarter,Grade\n1,Art,1,70\n1,Art,2,50", "2026-11-20").students[0].courses, [{ name: "Art", mark: 50, earlier: [70] }]);
  assert.equal(readTable("f.csv", "ID,Course,Term,Grade\n1,Art,North,70\n2,Art,South,50").mapping.period, -1, "not grading periods");
});

test("grading periods: the day the newest one began is guessed, and never as just now", () => {
  const guess = (recordsDate, part = 2, parts = 2, schoolDays = null) => guessRestart({ part, parts }, { recordsDate, schoolDays, termEnds: "" });
  assert.deepEqual([guess("2026-11-20"), guess("2026-11-20", 1), guess("2026-11-20", 3, 3)], ["2026-10-27", null, "2026-11-09"]);
  assert.equal(guess("2026-11-20", 2, 2, 60), "2026-10-30", "from the days the counselor entered");
  assert.equal(guess("2026-10-23"), "2026-10-12", "ten school days, though by the calendar the second quarter has hardly begun");

  // Grades the files give for finished periods win over what the work file remembers.
  const records = [];
  addTo(records, gradebook(() => 90, { recordsDate: "2026-10-23", schoolDays: 44 }));
  const next = gradebook(() => 80, { recordsDate: "2026-11-20", schoolDays: 63, restarts: ["2026-10-26"] });
  assert.deepEqual(log.forThisTerm(next, records).students[0].courses[0].earlier, [90]);
  next.students[0].courses[0].earlier = [70];
  assert.deepEqual(log.forThisTerm(next, records).students[0].courses.slice(0, 2).map((c) => c.earlier), [[70], undefined]);
});

test("grading periods: grades from one that is over are final, by its date or by what the file has after it", () => {
  const over = (part, recordsDate, more = {}) => periodOver({ part, parts: 2, ended: false }, { recordsDate, schoolDays: null, termEnds: "", ...more });
  assert.deepEqual([over(1, "2026-10-01"), over(1, "2026-10-26"), over(2, "2026-10-26"), over(0, "2026-12-20")], [false, true, false, false]);
  assert.equal(over(1, "2026-10-01", { schoolDays: 45 }), true, "from the days the counselor entered");
  assert.equal(over(1, ""), false);

  const ended = (row, when) => withPeriods(`ID,Course,Q1,Q2,S1\n1,Art,${row}\n2,Art,${row}`, when).periods.ended;
  assert.deepEqual([ended("70,,", { date: "2026-10-01" }), ended("70,80,", { date: "2026-11-20" })], [false, false]);
  assert.deepEqual([ended("70,80,75", { over: true }), ended("70,,75", { over: true }), ended("70,,", { over: true })], [true, true, false]);

  // A 5 in a quarter that is over is no longer work in progress, and the work file remembers why.
  const records = [];
  const low = (periodOver) => gradebook((s, c) => (s === 0 && c === 0 ? 5 : 90), { recordsDate: "2026-10-28", schoolDays: 45, ...(periodOver && { periodOver }) });
  const [running, done] = [score(low(false)), score(low(true))].map(({ results }) => results[0]);
  assert.deepEqual([running.checkMarks.length, done.checkMarks.length], [1, 0]);
  assert.ok(done.score > running.score);
  addTo(records, low(true));
  assert.equal(records[0].inputs.periodOver, true);
});

test("roster: days missed in each class are averaged, and one figure for the day wins", () => {
  const byClass = "ID,Course,Score,Absences,Days Enrolled\n1,Art,70,2,60\n1,Math,80,6,60\n1,PE,50,10,60\n2,Art,80,1,60\n2,Math,80,1,60";
  const r = read(byClass);
  assert.deepEqual(r.students.map((s) => s.daysAbsent), [6, 1]);
  assert.equal(r.issues.length, 1);
  assert.match(r.issues[0], /differ from class to class/);
  const daily = "ID,Days Absent,Days Enrolled\n1,4,60\n2,1,60";
  for (const files of [[byClass, daily], [daily, byClass]]) assert.deepEqual(read(files).students.map((s) => s.daysAbsent), [4, 1]);
  assert.deepEqual(read("ID,Course,Score,Attendance Rate\n1,Art,70,90\n1,Math,80,80").students[0].attendanceRate, 0.85);
});

test("scoring: files become levels, plain reasons and a next step", () => {
  const head = "ID,Grade Level,Course,Score,Days Absent,Days Enrolled\n";
  const r = read(head + "1,10,Art,40,12,60\n2,12,Art,90,7,60\n3,9th,Art,90,0,60\n4,9,Art,90,,\n5,11,Art,90,7,60");
  const { scorer, results } = score(r);
  assert.equal(scorer.status, "trial");
  assert.equal(r.settings.schoolDays, 60);
  assert.deepEqual(results.map((x) => x.level), ["strong_signs", "some_signs", "no_signs", "not_enough_data", "strong_signs"]);
  assert.deepEqual(results[0].reasons.map((r) => reasonText(r)).sort(), ["Failing 1 of 1 class: Art (40%)", "Missed 12 of 60 school days (20%)"]);
  assert.equal(missingText(results[2]), "");
  assert.equal(missingText(results[3]), "attendance");
  assert.ok(results.every((x) => nextStep(x).text.length > 20));
});

test("scoring: every reason the rule set can give has its own wording", () => {
  const values = { courses: [], graded: 1, failedClasses: 1, rate: 0.1, daysAbsent: 1, daysEnrolled: 10, gpa: 1.5, attendanceRate: 0.9 };
  for (const { code } of RULESET.rules) assert.doesNotMatch(reasonText({ code, values }), /Another warning/, code);
});

test("scoring: what it takes to pass is shown as an estimate, or as out of reach", () => {
  const { results } = score(read("ID,Course,Score,Days Absent,Days Enrolled\n1,Art,58,0,45\n2,Art,10,0,80\n3,Art,F,0,45\n4,Art,95,0,45", { ...SETTINGS, termEnds: "" }));
  // Day 80 of 90: (60 * 90 - 58 * 80) / 10 = 76.
  assert.equal(neededToPass(results[0])[0], "Art: about 76% on the remaining work");
  assert.match(neededToPass(results[1])[0], /out of reach/);
  assert.deepEqual([results[2], results[3]].map(neededToPass), [[], []]);
});

test("scoring: a grade that may be a mistake is named, and others say nothing", () => {
  const { results } = score(read("ID,Course,Score,Days Absent,Days Enrolled\n1,Art,0,0,45\n1,Math,85,0,45\n1,Music,90,0,45\n2,Art,50,0,45\n2,Math,85,0,45\n2,Music,90,0,45"));
  assert.match(checkText(results[0]), /^Check with the teacher first: Art \(0%\) is far below/);
  assert.equal(checkText(results[1]), "");
});

test("checks: right counts in full, a mistake is left out until the grade changes, and both can be undone", () => {
  const records = [];
  const file = (mark, date = "2026-12-01") => read(`ID,Course,Score,Days Absent,Days Enrolled\n1,Art,${mark},0,45\n1,Math,85,0,45\n1,Music,90,0,45\n1,PE,95,0,45`, { ...SETTINGS, recordsDate: date });
  const roster = file(0);
  const now = (r = roster) => score(log.forThisTerm(r, records)).results[0];
  const answer = (verdict) => log.addCheck(records, { studentId: "1", term: "Fall", course: "Art", mark: 0, verdict });
  const before = now();
  assert.equal(before.checkMarks.length, 1);

  answer("right");
  assert.ok(now().score > before.score);
  assert.deepEqual(now().checkMarks, []);
  assert.deepEqual(now(file(5)).checkMarks, [], "still right when it moves a little");

  answer("mistake");
  assert.equal(now().level, "no_signs");
  assert.equal(now().missing[0].course, "Art");
  assert.equal(now(file(5)).checkMarks.length, 1, "a different grade is looked at afresh");
  assert.equal(now(file(70)).level, "no_signs");
  assert.deepEqual(now({ ...roster, settings: { ...roster.settings, term: "Spring" } }), before, "answers stay in their term");

  answer("undone");
  assert.deepEqual(now(), before);
  assert.equal(roster.students[0].courses[0].mark, 0, "the grade from the file is kept");

  // The stored prediction holds what was scored, and the file opens again.
  answer("mistake");
  const checked = log.forThisTerm(roster, records);
  log.addPredictions(records, checked, score(checked));
  assert.equal(records.at(-1).inputs.courses[0].mark, null);
  const saved = log.toWorkFile({ roster, records, sample: false, perWeek: 10 });
  assert.deepEqual(log.fromWorkFile(saved).records, records);
  assert.throws(() => log.fromWorkFile(saved.replace('"verdict":"undone"', '"verdict":"maybe"')), /damaged/);
});

test("week: missing school is its own list", () => {
  const roster = read("ID,Course,Score,Days Absent,Days Enrolled\n1,Art,55,0,60\n2,Art,90,12,60\n3,Art,90,6,60");
  const { results } = score(roster);
  const all = roster.students.map((student, i) => ({ student, result: results[i] }));
  const ids = (rank) => weeklyPlan(all, [], { recordsDate: "2026-12-01", term: "Fall", perWeek: 5, today: "2026-12-02", rank }).chosen.map((e) => e.student.studentId);
  assert.deepEqual(ids(byGrades), ["1"]);
  assert.deepEqual(ids(byAttendance), ["2", "3"]);
});

test("scoring: the next step fits how far behind a student is, how much school they miss, and a trial", () => {
  const step = (marks, absent) => {
    const rows = marks.map((mark, i) => `1,Class ${i},${mark},${absent},60`).join("\n");
    const [result] = score(read(`ID,Course,Score,Days Absent,Days Enrolled\n${rows}`)).results;
    return [result.beyond, nextStep(result)];
  };
  const school = /coming to school/;
  const [team, family, days] = [/^In a trial at 11 high schools/, /^In a trial at 22 schools/, /^In a trial with 28,080 students/];
  for (const [marks, absent, beyond, wording, attendance, trial] of [
    [[25, 30], 0, true, /^Plan more than a check-in/, false, team],
    [[25, 30], 20, true, /^Plan more than a check-in/, true, team],
    [[55, 85], 0, false, /^Ask the teachers which work is missing/, false, family],
    [[55, 85], 3, false, /^Ask the teachers which work is missing/, false, family], // 5% missed is no reason to start there
    [[55, 85], 20, false, /^Start with attendance/, true, family],
    [[61, 85], 3, false, /^Ask the teacher what would move/, false, family],
    [[61, 85], 20, false, /^Ask the student/, true, days],
    [[90, 85], 3, false, /^Ask the student/, true, days],
    [[90, 85], 0, false, /^Nothing in these records/, false, null],
  ]) {
    const [far, { text, why }] = step(marks, absent);
    assert.equal(far, beyond);
    assert.match(text, wording);
    assert.equal(school.test(text), attendance, text);
    assert.ok(trial ? trial.test(why) : why === null, text);
  }
  // On the first days there is only what was known from before.
  const [early] = score(read("ID,Course,Score,Grade Last Semester\n1,Art,,40\n1,Math,,85\n2,Art,,80")).results;
  assert.match(nextStep(early, { grades: false, attendance: false }, "school year").text, /^Ask what got in the way last school year/);
});

test("a message for the family has what the records show, in English and Spanish", () => {
  const write = (rows, more) => {
    const roster = read(`ID,Name,Course,Score,Days Absent,Days Enrolled\n${rows}`);
    const { results } = score(roster);
    return familyMessage({ student: roster.students[0], result: results[0], recordsDate: "2026-12-01", ...more });
  };
  const rows = '1,"Lee, Ann",Art,55,8,60\n1,"Lee, Ann",Math,62,8,60\n1,"Lee, Ann",Band,95,8,60';
  assert.deepEqual(write(rows).split("\n\n").slice(1, 3), [
    "I am writing about Ann Lee. This is what our records show as of December 1, 2026.",
    "School days missed this semester: 8 of 60\nNot passing at this time: Art (55%)\nClose to not passing: Math (62%)",
  ]);
  assert.deepEqual(write(rows, { language: "es", span: "school year" }).split("\n\n").slice(1, 3), [
    "Le escribo sobre Ann Lee. Esto es lo que muestran nuestros registros hasta el 1 de diciembre de 2026.",
    "Días de clases perdidos este año escolar: 8 de 60\nMaterias que no está aprobando en este momento: Art (55%)\nMaterias que está cerca de no aprobar: Math (62%)",
  ]);
  const asks = (rows) => write(rows)?.split("\n\n").at(-2);
  assert.match(asks(rows), /^There is still time/);
  assert.match(asks("1,Ann,Art,20,0,60\n1,Ann,Math,25,0,60"), /^I would like to meet with you/);
  assert.match(asks("1,Ann,Art,90,20,60"), /^Please let me know if something makes it hard to come to school/);
  // Nothing to write about, a name that is only an ID, and a zero that is probably a mistake.
  assert.equal(write("1,Ann,Art,90,0,60"), null);
  assert.match(write("1,,Art,55,0,60\n1,,Math,85,0,60"), /I am writing about your student\./);
  assert.equal(write("1,Ann,Art,0,0,60\n1,Ann,Math,85,0,60\n1,Ann,Band,90,0,60\n1,Ann,Gym,90,0,60"), null);
});

test("scoring: missing grades are named", () => {
  const { results } = score(read("ID,Course,Score,Days Absent,Days Enrolled\n1,Art,INC,0,60\n1,Math,90,0,60\n2,Art,90,0,60"));
  assert.equal(missingText(results[0]), "grade in Art");
  const joined = score(read(["ID,Course,Score\n1,Art,90", "ID,Days Absent,Days Enrolled\n1,0,60\n2,0,60"]));
  assert.equal(missingText(joined.results[1]), "class grades");
  // What nobody has is said once above the list, not for every student.
  const early = score(read("ID,Course,Score,Days Absent,Days Enrolled\n1,Art,,0,2\n1,Math,,0,2\n2,Art,,,"));
  assert.deepEqual(early.results.map((x) => missingText(x, { grades: false, attendance: true })), ["", "attendance"]);
  assert.match(nextStep(early.results[0], { grades: false, attendance: true }).text, /^There is too little to go on without grades/);
  assert.match(nextStep(early.results[1], { grades: false, attendance: true }).text, /^Find out why there is no usable attendance/);
});

test("scoring: school days typed by the counselor fill in when the file has none", () => {
  const { results } = score(read("ID,Absences\n1,12\n2,0", { ...SETTINGS, schoolDays: 60 }));
  assert.deepEqual(results.map((x) => x.level), ["strong_signs", "not_enough_data"]);
});

test("scoring never receives a name", () => {
  assert.ok(!("name" in forScoring({ name: "Ana", studentId: "1" })));
});

test("records: one prediction per student, none added on reopening, corrections kept", () => {
  const records = [];
  const csv = (mark) => `ID,Name,Course,Score,Days Absent,Days Enrolled\n1,Ana,Art,${mark},0,60\n2,Bo,Art,95,0,60`;
  const add = (roster) => log.addPredictions(records, roster, score(roster));
  add(read(csv(40)));
  add(read(csv(40)));
  assert.equal(records.length, 2);
  assert.equal(records[1].output.flagged, false);
  assert.equal(records[1].shownOn, null);
  add(read(csv(45)));
  add(read(csv(45)));
  assert.equal(records.length, 3);
  assert.equal(records[2].supersedes, records[0].id);
  add(read(csv(40)));
  assert.equal(records.length, 4);
  assert.ok(!JSON.stringify(records).includes("Ana"));
});

test("records: help already active is true, false or unknown", () => {
  const help = (studentId, kind, status) => ({ studentId, term: "Fall", startedOn: "2026-11-01", kind, status, note: "" });
  const records = [];
  log.addHelp(records, help("1", "tutoring", "started"));
  log.addHelp(records, help("2", "none", "completed"));
  log.addHelp(records, help("3", "tutoring", "planned"));
  const roster = read("ID,Course,Score\n1,Art,40\n2,Art,40\n3,Art,40");
  log.addPredictions(records, roster, score(roster));
  assert.deepEqual(records.slice(3).map((r) => r.helpAlreadyActive), [true, false, null]);
});

test("records: a work file survives saving and opening, and damaged ones are refused", () => {
  const roster = read("ID,Name,Course,Score\n1,Ana,Art,40");
  const records = [];
  const who = { studentId: "1", term: "Fall" };
  log.addPredictions(records, roster, score(roster));
  log.addHelp(records, { ...who, startedOn: "2026-12-02", kind: "talked", status: "completed", note: "ok" });
  log.addReview(records, { ...who, verdict: "agree" });
  for (const result of ["failed_any", "passed_all"]) log.addOutcome(records, { ...who, termEnds: "", result, coursesFailed: null, coursesTaken: null });
  const saved = log.toWorkFile({ roster, records, sample: false, perWeek: 7 });
  assert.deepEqual(log.fromWorkFile(saved), { roster, records, sample: false, perWeek: 7, learned: null });
  assert.equal(log.fromWorkFile(saved.replace('"perWeek":7', '"perWeek":-1')).perWeek, log.PER_WEEK);
  assert.equal(log.outcomeFor(records, "1", "Fall").result, "passed_all");
  assert.equal(records.at(-1).supersedes, records.at(-2).id);

  assert.throws(() => log.fromWorkFile("{"), /damaged/);
  assert.throws(() => log.fromWorkFile("null"), /not a work file/);
  assert.throws(() => log.fromWorkFile(saved.replace('"formatVersion":2', '"formatVersion":3')), /different version/);
  assert.throws(() => log.fromWorkFile(saved.replace('"rules":0', '"rules":7')), /damaged/);
  assert.throws(() => log.fromWorkFile(saved.replace('"talked"', '"constructor"')), /damaged/);
  assert.throws(() => log.fromWorkFile(saved.replace('"name":"Ana"', '"name":{}')), /damaged/);
});

test("records: last term's records count this term, unless they are old or the file has them", () => {
  const csv = (mark, extra = ["", ""]) => `ID,Course,Score${extra[0]}\n1,Algebra 1A,${mark}${extra[1]}\n1,Art,90${extra[1]}`;
  const spring = (recordsDate, extra) => read(csv(70, extra).replace("1A", "1B"), { ...SETTINGS, term: "Spring", termEnds: "2027-06-18", recordsDate });
  const records = [];
  const open = (roster) => log.addPredictions(records, log.forThisTerm(roster, records), score(roster));
  const prior = (roster) => log.forThisTerm(roster, records).students[0].prior;
  const course = (name, mark) => ({ name, mark });

  open(read(csv(80), { ...SETTINGS, recordsDate: "2026-09-14" }));
  assert.deepEqual(prior(spring("2027-02-01")).courses, [], "grades from its first weeks say too little");
  open(read(csv(50), { ...SETTINGS, recordsDate: "2027-01-15" }));
  assert.deepEqual(prior(read(csv(50), SETTINGS)).courses, [], "never from the same term");
  const first = spring("2027-02-01");
  assert.deepEqual(prior(first), { gpa: null, attendanceRate: null, failedClasses: null, courses: [course("Algebra 1A", 50), course("Art", 90)] });
  assert.deepEqual(first.students[0].prior.courses, [], "what was read from the file is left as it was");
  const { results } = score(log.forThisTerm(first, records));
  assert.ok(results[0].score > score(first).results[0].score);
  assert.deepEqual(results[0].reasons.map((r) => reasonText(r)), ["Failing grade in 1 class last semester: Algebra 1A (50%)"]);

  open(first);
  assert.equal(prior(spring("2027-06-07")).courses.length, 2, "and for the whole term");
  assert.deepEqual(prior(spring("2027-02-01", [",Last Semester Grade", ",65"])).courses, [course("Algebra 1B", 65), course("Art", 65)]);
  log.addOutcome(records, { studentId: "1", term: "Fall", termEnds: "2027-01-22", result: "passed_all", coursesFailed: 0, coursesTaken: null });
  assert.equal(prior(first).failedClasses, 0, "the recorded result settles how many were failed");
  assert.equal(prior(spring("2027-02-01", [",Classes Failed", ",2"])).failedClasses, 2);
});

test("records: a 9th grader who was here last term has no grades from middle school", () => {
  const records = [];
  const open = (term, recordsDate, rows) => {
    const roster = read(["ID,Grade Level,Course,Score,GPA", ...rows].join("\n"), { ...SETTINGS, term, termEnds: "", recordsDate });
    log.addPredictions(records, log.forThisTerm(roster, records), score(roster));
    return log.forThisTerm(roster, records).students.map((s) => Boolean(s.prior.fromMiddleSchool));
  };
  open("Spring 2026", "2026-05-20", ["1,9,Algebra,40,1"]);
  assert.deepEqual(open("Fall 2026", "2026-08-20", ["1,9,Algebra,,1", "2,9,Algebra,,1"]), [false, true]);
});

test("records: attendance and failed classes from earlier terms carry over", () => {
  const records = [];
  const open = (term, recordsDate, days) => {
    const roster = read(`ID,Course,Score,Days Absent,Days Enrolled\n1,Art,70,${days},80\n2,Art,70,0,80`, { ...SETTINGS, term, termEnds: "", recordsDate });
    log.addPredictions(records, log.forThisTerm(roster, records), score(roster));
    return log.forThisTerm(roster, records).students.map((s) => [s.prior.attendanceRate, s.prior.failedEarlier]);
  };
  const ended = (term, coursesFailed) => log.addOutcome(records, { studentId: "1", term, termEnds: "", result: coursesFailed ? "failed_any" : "passed_all", coursesFailed, coursesTaken: 6 });
  const unknown = [null, undefined];
  assert.deepEqual(open("Fall 2026", "2027-01-15", 20), [unknown, unknown]);
  ended("Fall 2026", 1);
  assert.deepEqual(open("Spring 2027", "2027-02-10", 0), [[0.75, undefined], [1, undefined]], "one term back is last semester, not earlier");
  open("Spring 2027", "2027-05-20", 4);
  ended("Spring 2027", 1);
  ended("Spring 2027", 3);
  assert.deepEqual(open("Fall 2027", "2027-09-10", 0), [[0.95, 1], [1, undefined]]);
  assert.deepEqual(open("Fall 2027", "2028-01-14", 0), [[0.95, 1], [1, undefined]], "for the whole term");
  ended("Fall 2027", null);
  assert.deepEqual(open("Spring 2028", "2028-02-10", 0), [[1, 4], [1, undefined]], "the corrected result counts, and only that");
  const filed = read("ID,Course,Score,Attendance Last Year\n1,Art,70,60", { ...SETTINGS, term: "Spring 2028", termEnds: "", recordsDate: "2028-02-10" });
  assert.equal(log.forThisTerm(filed, records).students[0].prior.attendanceRate, 0.6, "what a file says comes first");
});

// Ten students with five classes, and one record for each student from an earlier file.
const gradebook = (mark, settings) => ({
  students: Array.from({ length: 10 }, (_, i) => ({ studentId: `s${i}`, name: `Student ${i}`, gradeLevel: null, daysAbsent: 0, daysEnrolled: null, attendanceRate: null, prior: {}, courses: Array.from({ length: 5 }, (_, k) => ({ name: `Class ${k}`, mark: mark(i, k) })) })),
  settings: { ...SETTINGS, schoolDays: 50, recordsDate: "2026-11-02", ...settings },
});
const steady = (i, k) => 60 + i * 3 + k;
const addTo = (records, roster) => log.addPredictions(records, log.forThisTerm(roster, records), score(roster));

test("periods: newer records show when grades started over, and small changes do not", () => {
  const records = [];
  addTo(records, gradebook(steady, { recordsDate: "2026-10-23", schoolDays: 44 }));
  const since = (mark, settings) => {
    const roster = gradebook(mark, settings);
    return restartSince(log.lastBefore(records, roster.settings), roster);
  };
  assert.equal(since((i, k) => steady(i, k) + (k % 2 ? 3 : -3)), null);
  const jumped = (i, k) => steady(i, k) + (k % 2 ? 9 : -9);
  assert.equal(since(jumped), "2026-10-28", "somewhere between the two files");
  assert.equal(since((i, k) => (k < 2 ? null : steady(i, k))), "2026-10-28", "grades that were there are gone");
  assert.equal(since((i, k) => (k === 0 && i < 4 ? null : steady(i, k))), null, "a few of them can be");
  assert.equal(since(jumped, { schoolDays: 20 }), null, "early grades jump about anyway");
  const moved = (i, k) => steady(i, k) + (k % 2 ? 5 : -5);
  assert.equal(since(moved), "2026-10-28");
  assert.equal(since(moved, { recordsDate: "2026-12-18", schoolDays: 80 }), null, "in eight weeks they can move that far");
  assert.equal(since(jumped, { restarts: ["2026-10-26"] }), null, "already known");
  assert.equal(since((i, k) => (k % 2 ? "A" : "F")), "2026-10-28", "letters too");
  const few = gradebook(jumped);
  assert.equal(restartSince(log.lastBefore(records, few.settings), { ...few, students: few.students.slice(0, 5) }), null, "too few to say");

  const blank = (share) => mayHaveStartedOver(gradebook((i, k) => ((i * 5 + k) % 10 < share * 10 ? null : 80)));
  assert.deepEqual([blank(0), blank(0.2)], [false, true]);
});

test("periods: a date grades started over can be added, corrected or cleared", () => {
  assert.deepEqual(withRestart([], "2026-10-05"), ["2026-10-05"]);
  assert.deepEqual(withRestart(["2026-10-05"], "2026-11-16"), ["2026-10-05", "2026-11-16"], "six weeks later is another one");
  assert.deepEqual(withRestart(["2026-10-05"], "2026-10-12"), ["2026-10-12"], "a week later corrects it");
  assert.deepEqual(withRestart(["2026-10-05"], ""), []);
  const days = (restarts) => periodDays({ recordsDate: "2026-10-09", restarts });
  assert.deepEqual([days([]), days(undefined), days(["2026-10-05"]), days(["2026-10-09"])], [null, null, 5, 1]);
});

test("periods: grades from before a restart keep counting, in the list, the changes and the next term", () => {
  const records = [];
  const at = (recordsDate, schoolDays, first, restarts = []) => gradebook((i, k) => (k === 0 ? first : steady(i, k)), { recordsDate, schoolDays, restarts });
  addTo(records, at("2026-09-25", 24, 90));
  addTo(records, at("2026-10-02", 29, 50));
  const second = at("2026-11-13", 59, 80, ["2026-10-05"]);
  addTo(records, second);
  const third = at("2026-11-20", 64, 40, ["2026-10-05", "2026-11-16"]);
  assert.deepEqual(earlierMarks(records, third.settings)("s0", "Class 0"), [50, 80], "the last records of each six weeks");
  assert.deepEqual(earlierMarks(records, third.settings)("s0", "New class"), []);
  addTo(records, third);

  const { inputs } = log.predictionFor(records, "s0", "Fall");
  assert.equal(inputs.periodDays, 5);
  assert.deepEqual(inputs.courses[0], { name: "Class 0", mark: 40, earlier: [50, 80] });
  assert.equal(marksIn(inputs)[0].mark, 61, "after 5 of 15 days the new grade counts for a third");
  assert.deepEqual(second.students[0].courses[0], { name: "Class 0", mark: 80 }, "what was read from the file is left as it was");

  // 40 now is failing, but the semester is not. It stood at 65 before.
  const change = allChanges(records, third).byStudent.get("s0");
  assert.equal(change, undefined);
  const { results } = scoreAll(log.forThisTerm(third, records).students.map(forScoring), { ...contextOf(third.settings), periodDays: 5 }, RULESET);
  assert.match(reasonText(results[0].reasons[0]), /^Close to failing 5 of 5 classes: Class 0 \(61%, from 50% and 80% and 40%\), Class 1/);

  const spring = gradebook(steady, { term: "Spring", recordsDate: "2027-02-01", termEnds: "2027-06-18" });
  assert.equal(log.forThisTerm(spring, records).students[0].prior.courses[0].mark, 61);

  const saved = log.toWorkFile({ roster: { ...third, issues: [], has: { grades: true, attendance: true } }, records, sample: false, perWeek: 7 });
  assert.deepEqual(log.fromWorkFile(saved).roster.settings.restarts, ["2026-10-05", "2026-11-16"]);
  assert.throws(() => log.fromWorkFile(saved.replace('"restarts":["2026-10-05"', '"restarts":[5')), /damaged/);
  assert.throws(() => log.fromWorkFile(saved.replace('"earlier":[50', '"earlier":[{}')), /damaged/);
});

test("records: the rules are saved once, and files that repeat them still open", () => {
  const records = [];
  for (const [mark, date] of [[40, "2026-11-02"], [45, "2026-12-01"]]) {
    const r = read(`ID,Course,Score\n1,Art,${mark}\n2,Art,90`, { ...SETTINGS, recordsDate: date });
    log.addPredictions(records, r, score(r));
  }
  const roster = read("ID,Course,Score\n1,Art,45\n2,Art,90");
  const saved = log.toWorkFile({ roster, records, sample: false, perWeek: 10 });
  assert.equal(records.length, 4);
  assert.equal(saved.split('"failing_now"').length - 1, 1);
  assert.deepEqual(log.fromWorkFile(saved).records, records);
  assert.equal(log.toWorkFile(log.fromWorkFile(saved)).length, saved.length, "and once more after opening it");
  const old = JSON.stringify({ ...JSON.parse(saved), formatVersion: 1, rules: undefined, records });
  assert.deepEqual(log.fromWorkFile(old).records, records);
});

test("sample: made-up files match the generator and cover every level", () => {
  const files = sampleFiles();
  for (const f of [...files, ...sampleFiles({ earlier: true })]) assert.equal(readFileSync(new URL(`../samples/${f.name}`, import.meta.url), "utf8"), f.text);
  const levels = score(read(files.map((f) => f.text))).results.map((r) => r.level);
  assert.deepEqual([...new Set(levels)].sort(), ["no_signs", "not_enough_data", "some_signs", "strong_signs"]);
});

// The preview is built as one file, where a forgotten import goes unnoticed. On the real site it stops a button from working.
test("code: whatever a file calls from another file is imported", () => {
  const folder = new URL("../js/", import.meta.url);
  const files = readdirSync(folder).map((name) => [name, readFileSync(new URL(name, folder), "utf8").replace(/\/\/.*$/gm, "")]);
  const exported = files.flatMap(([, code]) => [...code.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map((m) => m[1]));
  assert.ok(exported.includes("readTable"));
  for (const [name, code] of files) {
    const imported = [...code.matchAll(/^import \{([^}]*)\}/gm)].flatMap((m) => m[1].split(",").map((x) => x.trim()));
    for (const word of new Set(exported)) {
      const calls = new RegExp(`(?<![.|\\w])${word}\\(`).test(code); // a | before it is a search pattern
      const own = new RegExp(`(?:function|const|let) ${word}\\b|[({,] *${word} *[,)}]`).test(code.replace(/^import .*$/gm, ""));
      assert.ok(!calls || own || imported.includes(word), `${name} calls ${word} without importing it`);
    }
  }
});

test("privacy: the page may not contact a server, and no code tries to", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  for (const rule of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "script-src 'self';"]) assert.ok(html.includes(rule), rule);
  const folder = new URL("../js/", import.meta.url);
  for (const f of readdirSync(folder)) {
    assert.doesNotMatch(readFileSync(new URL(f, folder), "utf8"), /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|innerHTML|localStorage|sessionStorage|indexedDB|https?:/, f);
  }
});

const facts = (courses, daysAbsent = null, daysEnrolled = null) => ({ courses: Object.entries(courses).map(([name, mark]) => ({ name, mark })), daysAbsent, daysEnrolled, schoolDaysElapsed: null });

test("changes: newly failing, slipping, improving, or nothing", () => {
  const kind = (a, b) => compare(a, b, 60)?.kind ?? null;
  assert.equal(kind(facts({ Art: 62 }), facts({ Art: 58 })), "newly_failing");
  assert.equal(kind(facts({ Art: null }), facts({ Art: "F" })), "newly_failing");
  assert.equal(kind(facts({ Art: 80 }), facts({ Art: 74 })), "slipping");
  assert.equal(kind(facts({ Art: "B" }), facts({ Art: "C+" })), "slipping");
  assert.equal(kind(facts({ Art: 55 }), facts({ Art: 61 })), "improving");
  assert.equal(kind(facts({ Art: 40 }), facts({ Art: 50 })), "improving");
  assert.equal(kind(facts({ Art: 80 }), facts({ Art: 78 })), null);
  assert.equal(kind(facts({ Art: 97 }), facts({ Art: 88 })), null);
  assert.equal(kind(facts({ Art: 80 }), facts({ Art: null })), null);
  assert.equal(kind(facts({ Art: "B" }), facts({ Art: 82 })), null);
  assert.equal(kind(facts({}, 1, 40), facts({}, 4, 50)), "slipping");
  assert.equal(kind(facts({}, 8, 40), facts({}, 10, 50)), null);
  assert.equal(kind(facts({}, 8, 40), facts({}, 8, 50)), "improving");
  assert.equal(kind(facts({}, 1, 2), facts({}, 1, 17)), null, "one day missed in the first week is no habit");
  assert.equal(compare(facts({ Art: 40 }), facts({ Art: 50 }), 60).stillFailing, true);
  assert.equal(compare(facts({ Art: 40 }), facts({ Art: 65 }), 60).stillFailing, false);
  const mixed = compare(facts({ Art: 55, Math: 70 }), facts({ Art: 65, Math: 50 }), 60);
  assert.equal(mixed.kind, "newly_failing");
  assert.match(mixed.notes[0], /^Math went/);
  assert.match(mixed.notes[1], /^Art is passing again/);
});

const HEAD = "ID,Name,Course,Score,Days Absent,Days Enrolled\n";
function twoSets() {
  const records = [];
  const early = read(HEAD + "1,Ana,Art,50,8,40\n2,Bo,Art,90,0,40\n3,Cy,Art,90,0,40", { ...SETTINGS, recordsDate: "2026-11-02" });
  log.addPredictions(records, early, score(early));
  const late = read(HEAD + "1,Ana,Art,64,9,60\n2,Bo,Art,40,0,60", SETTINGS);
  return { records, late, open: () => log.addPredictions(records, late, score(late)) };
}

test("changes: compares with the last records of the same term, and lists who is gone", () => {
  const { records, late, open } = twoSets();
  open();
  const changes = allChanges(records, late);
  assert.equal(changes.since, "2026-11-02");
  assert.deepEqual([...changes.byStudent].map(([id, c]) => [id, c.kind]), [["1", "improving"], ["2", "newly_failing"]]);
  assert.deepEqual(changes.gone, ["3"]);
  assert.equal(allChanges(records, { ...late, settings: { ...late.settings, term: "Spring" } }).since, null);
});

test("week: starts on Monday, across a new year", () => {
  assert.deepEqual(["2026-12-28", "2026-12-31", "2027-01-03", "2027-01-04"].map(weekStart), ["2026-12-28", "2026-12-28", "2026-12-28", "2027-01-04"]);
});

test("the page says when its records are old, with the numbers from the scoring's README", () => {
  const on = (day) => outdated("2026-11-02", day);
  assert.equal(on("2026-11-02"), null);
  assert.equal(on("2026-11-08"), null);
  assert.deepEqual(["2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-14"].map((day) => on(day).weeks), [1, 2, 3, 4, 6]);
  const still = readFileSync(new URL("../scoring/README.md", import.meta.url), "utf8").match(/Of 10 students, still on a list from new records \|(.*)\|/)[1].split("|").map(Number);
  for (const [i, day] of ["2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-14"].entries()) assert.ok(Math.abs(10 - still[i] - on(day).others) <= 0.5, `${day} ${still[i]}`);
});

test("week: keeps the scoring order, the size asked for, and gives others a turn", () => {
  const entry = (studentId, order) => ({ student: { studentId, name: studentId }, result: { order, attendance: { order: null } } });
  const all = [entry("e", null), entry("c", 2), entry("a", 1), entry("d", 2), entry("b", 2)];
  const help = (studentId, startedOn, more) => ({ type: "help", term: "Fall", studentId, startedOn, status: "completed", kind: "talked", predictionId: `${studentId}1`, ...more });
  const plan = (records, more) => weeklyPlan(all, records, { recordsDate: "2026-12-07", term: "Fall", perWeek: 2, today: "2026-12-17", ...more });
  const ids = (...args) => plan(...args).chosen.map((e) => e.student.studentId);

  assert.deepEqual(ids([]), ["a", "b"]);
  assert.equal(plan([]).waiting, 2);
  assert.equal(plan([]).tied, 2);
  // Those who need more than a check-in have a list of their own, so they take no place here and wait for none.
  const far = all.map((e) => ({ ...e, result: { ...e.result, beyond: e.student.studentId === "a" } }));
  const others = weeklyPlan(far, [], { recordsDate: "2026-12-07", term: "Fall", perWeek: 2, today: "2026-12-17" });
  assert.deepEqual([others.chosen.map((e) => e.student.studentId), others.waiting], [["b", "c"], 1]);
  // Planned help and "no help given" are not a check-in, and neither is one from last term.
  assert.deepEqual(ids([help("a", "2026-12-08", { status: "planned" }), help("b", "2026-12-08", { kind: "none" })]), ["a", "b"]);
  assert.deepEqual(ids([help("a", "2026-12-08", { term: "Spring" })]), ["a", "b"]);
  assert.deepEqual([...all].sort(inOrder).at(-1).student.studentId, "e");

  // Seen this week: stays, marked. Seen earlier: steps aside, also when newer records come in.
  assert.equal(plan([help("a", "2026-12-15")]).chosen[0].seenOn, "2026-12-15");
  const seen = [help("a", "2026-12-08")];
  const newer = { recordsDate: "2026-12-14" };
  assert.deepEqual(ids(seen), ["b", "c"]);
  assert.deepEqual(ids(seen, newer), ["b", "c"]);
  assert.equal(plan(seen, newer).aside, 1);
  // Back after six weeks, once there are newer records.
  assert.deepEqual(ids(seen, { recordsDate: "2027-01-11", today: "2027-01-15" }), ["b", "c"]);
  assert.deepEqual(ids(seen, { recordsDate: "2027-01-11", today: "2027-01-18" }), ["a", "b"]);
  assert.deepEqual(ids(seen, { today: "2027-01-18" }), ["b", "c"]);
  // Back early to fill places left over.
  assert.deepEqual(ids(seen, { ...newer, perWeek: 5 }), ["b", "c", "d", "a"]);
  assert.deepEqual(ids(seen, { perWeek: 5 }), ["b", "c", "d"]);
});

test("week: a student who is failing another class comes back early", () => {
  const entry = (studentId, order) => ({ student: { studentId, name: studentId }, result: { order, attendance: { order: null } } });
  const marks = (id, art, gym) => ({ type: "prediction", id, term: "Fall", studentId: "a", inputs: { passingPercent: 60, courses: [{ name: "Art", mark: art }, { name: "Gym", mark: gym }] } });
  const help = { type: "help", term: "Fall", studentId: "a", startedOn: "2026-12-08", status: "completed", kind: "talked", predictionId: "a1" };
  const first = (...records) => weeklyPlan([entry("a", 1), entry("b", 2)], records, { recordsDate: "2026-12-14", term: "Fall", perWeek: 1, today: "2026-12-17" }).chosen[0].student.studentId;
  assert.equal(first(marks("a1", 50, 70), help, marks("a2", 40, 65)), "b");
  assert.equal(first(marks("a1", 50, 70), help, marks("a2", 65, 55)), "a");
  assert.equal(first(marks("a1", 50, null), help, marks("a2", 50, "F")), "a");
});

test("results: F grades and days missed before and after help, without claiming a cause", () => {
  const { records, open } = twoSets();
  const help = (studentId, startedOn, status = "completed") => log.addHelp(records, { studentId, term: "Fall", startedOn, kind: "talked", status, note: "" });
  help("1", "2026-11-05");
  help("3", "2026-11-05");
  help("2", "2026-11-05", "planned");
  assert.equal(semesterResults(records, "Fall").students.length, 0);
  open();
  const r = semesterResults(records, "Fall");
  assert.equal(r.helped, 2);
  assert.equal(r.waiting, 1);
  assert.deepEqual(r.fGrades, { students: 1, before: 1, after: 0 });
  // 8 of 40 days before, then 1 of the 20 days since.
  assert.deepEqual(r.missed, { students: 1, before: 0.2, after: 0.05 });
  const text = summaryText(r, "Fall");
  assert.match(text, /20% before help, 5% after \(down 75%\)/);
  assert.match(text, /does not show that the help caused it/);
  assert.doesNotMatch(text, /Ana/);
  assert.equal(percentChange(0, 2), "not available");
});

test("results: a grade that disappears never looks like a class passed", () => {
  const records = [];
  for (const [mark, recordsDate] of [["50", "2026-11-02"], ["", "2026-12-01"]]) {
    const r = read(`ID,Course,Score\n1,Art,${mark}\n1,Math,90`, { ...SETTINGS, recordsDate });
    log.addPredictions(records, r, score(r));
  }
  log.addHelp(records, { studentId: "1", term: "Fall", startedOn: "2026-11-05", kind: "talked", status: "completed", note: "" });
  assert.deepEqual(semesterResults(records, "Fall").fGrades, { students: 1, before: 0, after: 0 });
});

// Each student has one mark partway through and one at the end.
const past = (rows, level = () => 9) => {
  const csv = (column) => `ID,Grade Level,Course,Score\n${rows.map((r, i) => `s${i},${level(i)},Art,${r[column]}`).join("\n")}`;
  const roster = read(csv(0));
  return backtest(roster, score(roster), read(csv(1)));
};
const times = (n, ...row) => Array.from({ length: n }, () => row);

test("past semester: counts who failed, on this list and with the most Fs first", () => {
  // 10 failing and 10 just above passing, then 80 who are fine. All 20 fail, and 5 others.
  const r = past([...times(10, 50, 50), ...times(10, 61, 55), ...times(5, 90, 40), ...times(75, 90, 90)]);
  assert.deepEqual([r.students, r.failed, r.noSign, r.unmatched], [100, 25, 5, 0]);
  assert.deepEqual(r.lists, [{ length: 10, list: 10, simple: 10 }, { length: 20, list: 20, simple: 20 }]);
  assert.deepEqual(r.byGrade, [{ level: 9, students: 100, failed: 25, caught: 20 }]);
  // The 5 are tied with the 75: (20 + 5 * 0.5) / 25.
  assert.ok(Math.abs(r.order.list - 0.9) < 1e-9 && Math.abs(r.order.simple - 0.9) < 1e-9);
  assert.equal(r.order.margin, 0);
  assert.equal(verdict(r), "same");
  assert.equal(r.chances.reduce((n, c) => n + c.students, 0), 100);
});

test("past semester: ties at the cut count in part, and lists stop where the signs do", () => {
  const r = past([...times(20, 50, 50), ...times(20, 50, 80), ...times(60, 90, 90)]);
  assert.deepEqual(r.lists, [{ length: 10, list: 5, simple: 5 }, { length: 20, list: 10, simple: 10 }]);
  assert.deepEqual(past([...times(5, 50, 50), ...times(95, 90, 90)]).lists, [{ length: 5, list: 5, simple: 5 }]);
  assert.deepEqual(past(times(40, 90, 90)).lists, []);
});

test("past semester: counts close calls, and students who needed more than a check-in", () => {
  // 15 far behind, 15 just below passing, 120 who are fine.
  const rows = (far) => [...times(15, 25, far), ...times(15, 55, 57), ...times(120, 90, 90)];
  const r = past(rows(30));
  assert.deepEqual(r.narrow, { length: 15, failed: 15, reach: 15, list: 0, simple: 0 });
  assert.deepEqual(r.beyond, { students: 15, failed: 15 });
  const text = backtestText(r, SETTINGS, { attendance: false });
  assert.match(text, /First 15 students by what a check-in could change: 15 failed a class\. Failed by 5 points or less in every class they failed: 15, against 0 of the first 15 by chance of failing and 0 with the most Fs first\./);
  assert.match(text, /Marked as likely to need more than a check-in: 15, of whom 15 failed a class\./);
  // An F does not say how close it was, and a few students are too few to report.
  assert.equal(past(rows("F")).narrow, null);
  const few = past([...times(5, 25, 30), ...times(25, 90, 90)]);
  assert.deepEqual([few.narrow, few.beyond], [null, null]);
});

test("past semester: says which list did better only when chance does not explain it", () => {
  const order = (list, simple, margin) => verdict({ order: { list, simple, margin } });
  assert.deepEqual([order(0.9, 0.8, 0.05), order(0.8, 0.9, 0.05), order(0.9, 0.88, 0.05)], ["better", "worse", "same"]);
  assert.equal(verdict(past([...times(9, 50, 50), ...times(91, 90, 90)])), null, "9 failing students are too few");
  // A year of low GPAs tells students with the same marks apart, which counting Fs cannot do.
  const csv = (last) => `ID,Course,Score${last ? "" : ",GPA"}\n${Array.from({ length: 200 }, (_, i) => `s${i},Art,${last ? (i % 2 ? 50 : 80) : `62,${i % 2 ? 1.2 : 3.6}`}`).join("\n")}`;
  const roster = read(csv(false));
  const r = backtest(roster, score(roster), read(csv(true)));
  assert.deepEqual([r.order.list, r.order.simple, verdict(r)], [1, 0.5, "better"]);
});

test("past semester: the totals leave out names, IDs and small groups", () => {
  const files = (list) => read(list.map((f) => f.text));
  const roster = files(sampleFiles({ earlier: true, count: 400 }));
  const r = backtest(roster, score(roster), files(sampleFinals(400)));
  assert.ok(r.students > 390 && r.failed > 20);
  const text = backtestText(r, roster.settings, roster.has);
  assert.match(text, /Grade 12: \d+ students/);
  assert.doesNotMatch(text, /S1\d\d\d|Ava|Brooks|Algebra/);
  const few = past(times(30, 50, 50), (i) => (i < 9 ? 12 : 9));
  assert.deepEqual(few.byGrade.map((g) => [g.level, g.students]), [[9, 21]]);
  // Someone without a final grade is left out, not counted as passing.
  assert.deepEqual([past([...times(5, 50, ""), ...times(20, 50, 50)])].map((x) => [x.students, x.unmatched]), [[20, 5]]);
});
