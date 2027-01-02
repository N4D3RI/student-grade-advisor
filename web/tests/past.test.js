import assert from "node:assert/strict";
import test from "node:test";

import { backtest, backtestText, settled } from "../js/backtest.js";
import { hasSemesters, mappingProblems, onlyThisYear, readTable, usePeriods } from "../js/columns.js";
import { unknownNewcomers } from "../js/advice.js";
import { finalGradesIn } from "../js/past.js";
import { contextOf } from "../js/periods.js";
import { buildRoster, forScoring } from "../js/roster.js";
import { guessSchoolDays, guessSpring, sameSpring, schoolYearIn, semesterOf } from "../js/schoolyear.js";
import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";

const SETTINGS = { term: "Fall 2026", termStarts: "", termEnds: "", recordsDate: "2026-08-20", passingMark: 60, schoolDays: null, wholeYear: false };

function read(csvs, { when = {}, ...over } = {}) {
  const settings = { ...SETTINGS, ...over };
  const tables = [].concat(csvs).map((text, i) => readTable(`f${i}.csv`, text));
  for (const t of tables) usePeriods(t, { date: settings.recordsDate, wholeYear: settings.wholeYear, begun: settings.begun, ...when });
  return { tables, ...buildRoster(tables, settings) };
}
const student = (roster, id) => roster.students.find((s) => s.studentId === id);
// What is known from before: last semester's grades, how many classes were failed before it, and the GPA.
const before = (roster, id) => {
  const { prior } = student(roster, id);
  return [Object.fromEntries(prior.courses.map((c) => [c.name, c.mark])), prior.failedEarlier ?? null, prior.gpa];
};
const ids = (roster) => roster.students.map((s) => s.studentId).sort();

test("school years: every way files write them", () => {
  const begins = (text, header = "School Year") => schoolYearIn(text, header)?.begins;
  for (const text of ["2025-2026", "2025-26", "25-26", "2025/2026", "2025\u20132026", "SY 2025-26", "2025-2026 High School"]) assert.equal(begins(text), 2025, text);
  for (const text of ["Fall 2025", "2025 Fall", "Spring 2026", "Summer 2026", "S1 2025-26"]) assert.equal(begins(text, "Term"), 2025, text);
  assert.deepEqual([begins("3500", "TermID"), begins("3502", "TermID"), begins("35", "YearID"), begins("2700", "Term ID")], [2025, 2025, 2025, 2017]);
  // A year alone can be the one it begins or ends in.
  assert.deepEqual(schoolYearIn("2026", "School Year"), { year: 2026 });
  for (const text of ["", "S1", "9", "Q1", "2025-2027", "2025-11-02", "14-15-16"]) assert.equal(schoolYearIn(text, "School Year")?.begins, undefined, text);
});

// PowerSchool's stored grades: a row for each class and stored period, back to ninth grade.
const row = (id, name, termId, code, course, letter, percent, level) => `${id},"${name}",${termId},${code},${course},${letter},${percent},${level},2,0,0.5`;
const STORED = [
  "[1]Student_Number,[1]LastFirst,TermID,StoreCode,Course_Name,Grade,Percent,Grade_Level,GPA_Points,ExcludeFromGPA,EarnedCrHrs",
  ...[[3400, 9], [3500, 10]].flatMap(([year, level]) => [[year + 1, "S1"], [year, "Q4"], [year + 2, "S2"]].flatMap(([id, code]) => [["Algebra", "F", 55], ["English", "C", 78], ["Art", "A", 0]].map(([course, letter, percent]) => row(101, "Lee, Ann", id, code, course, letter, percent, level)))),
  row(102, "Senior, Bo", 3501, "S1", "English", "B", 85, 12),
  row(103, "Left, Cy", 3401, "S1", "English", "B", 85, 9),
  row(104, "Ng, Di", 3502, "S2", "Aide", "P", 0, 9),
  row(104, "Ng, Di", 3502, "S2", "Biology", "D", 62, 9),
];

test("stored grades in August: last semester, classes failed before it, a GPA and the grade level", () => {
  const roster = read(STORED.join("\n"));
  const { mapping, headers, past } = roster.tables[0];
  assert.deepEqual([headers[mapping.grade], headers[mapping.period], headers[mapping.schoolYear], mapping.gpa], ["Percent", "StoreCode", "TermID", -1]);
  assert.deepEqual([past.from, past.to, past.now, past.later.size], ["2024-25", "2025-26", 2026, 0]);
  assert.deepEqual(ids(roster), ["101", "104"], "without the senior and the one who left");
  // The quarter is part of a semester, so it does not count a second time. Art only has a letter.
  assert.deepEqual(before(roster, "101"), [{ Algebra: 55, English: 78, Art: "A" }, 3, 2]);
  assert.deepEqual(before(roster, "104"), [{ Biology: 62 }, null, null], "one grade is too few for a GPA");
  assert.deepEqual(roster.students.map((s) => [s.gradeLevel, s.courses.length]), [[11, 0], [10, 0]]);
  assert.deepEqual(roster.issues, ["2 students who had no grades in 2025-26, or were in grade 12 then, are not on the list.", "Grade levels are the ones from 2025-26, plus one."]);
  assert.equal(roster.settings.schoolDays, 1);
});

test("grade levels are read however they are written", () => {
  const levels = ["9", "09", "Grade 9", "9th", "9th grade", "Freshman", "12", "senior", "13", "K", ""].map((level, i) => `${i + 1},${level},Art,80`);
  const { students, issues } = read(["Student ID,Grade Level,Course,Score", ...levels].join("\n"));
  assert.deepEqual(students.map((s) => s.gradeLevel), [9, 9, 9, 9, 9, 9, 12, 12, null, null, null]);
  assert.deepEqual(issues, ['f0.csv, line 10: grade level "13" could not be read.', 'f0.csv, line 11: grade level "K" could not be read.']);
});

test("summer school counts, but not as last semester", () => {
  // Its rows can have the next grade level already.
  const summer = [row(101, "Lee, Ann", 3500, "SS", "Algebra", "F", 40, 11), row(101, "Lee, Ann", 3500, "SS", "Health", "A", 95, 11)];
  const roster = read([...STORED, ...summer].join("\n"));
  assert.deepEqual([before(roster, "101"), student(roster, "101").gradeLevel], [[{ Algebra: 55, English: 78, Art: "A" }, 4, 2], 11]);
});

test("stored grades beside this year's files: the others say who is here", () => {
  const schedule = "Student ID,Student Name,Grade Level,Course\n101,Ann Lee,11,Geometry\n105,Ed Fox,9,Art";
  const roster = read([STORED.join("\n"), schedule]);
  assert.deepEqual(mappingProblems(roster.tables, SETTINGS), []);
  assert.match(mappingProblems([roster.tables[1]], SETTINGS)[0], /choose a class grade/, "a schedule alone says nothing");
  assert.deepEqual(ids(roster), ["101", "105"]);
  assert.deepEqual([before(roster, "101"), before(roster, "105")], [[{ Algebra: 55, English: 78, Art: "A" }, 3, 2], [{}, null, null]]);
  assert.deepEqual(student(roster, "101").courses, [{ name: "Geometry", mark: null }]);
  assert.deepEqual(roster.issues, ["3 students only in grades from earlier school years are not on the list."]);

  // A schedule can list both semesters. It gives way to a gradebook, which may name classes in another way.
  const both = "Student ID,Grade Level,Term,Course\n101,11,S1,Geometry\n101,11,S2,Health\n101,11,2026-2027,Band";
  const classes = (recordsDate, ...files) => student(read([both, ...files], { recordsDate }), "101").courses.map((c) => c.name);
  assert.deepEqual([classes("2026-08-20", STORED.join("\n")), classes("2027-02-01", STORED.join("\n"))], [["Geometry", "Band"], ["Health", "Band"]]);
  assert.deepEqual(classes("2026-11-06", "Student ID,Course,Current Grade\n101,GEOM 1,71\n101,BAND 2,90"), ["GEOM 1", "BAND 2"]);

  // A file of absences can leave out those who were never absent, so it does not say who is here.
  const absences = ["Student ID,Date,Code\n104,2026-08-19,UNX", "Student ID,Days Absent,Days Enrolled\n104,1,3", "Student ID,Course,Days Absent,Days Enrolled\n104,Art,1,3"];
  for (const file of absences) assert.deepEqual(ids(read([STORED.join("\n"), file])), ["101", "104"]);

  // A GPA in another file comes first, and a gradebook has the grades of this semester.
  const gradebook = "Student ID,Name,Grade Level,GPA,Course,Current Grade\n101,Ann Lee,11,2.4,Geometry,71\n104,Di Ng,10,,Art,88";
  const fall = read([gradebook, STORED.join("\n")], { recordsDate: "2026-11-06" });
  assert.deepEqual(before(fall, "101"), [{ Algebra: 55, English: 78, Art: "A" }, 3, 2.4]);
  assert.deepEqual([student(fall, "101").courses, student(fall, "104").gradeLevel], [[{ name: "Geometry", mark: 71 }], 10]);
});

test("stored grades in the spring: this year's first semester is the last one", () => {
  const withFall = [...STORED, row(101, "Lee, Ann", 3601, "S1", "Geometry", "D", 63, 11), row(101, "Lee, Ann", 3601, "S1", "Chemistry", "F", 41, 11), row(104, "Ng, Di", 3601, "S1", "Art", "B", 88, 10)].join("\n");
  const roster = read(withFall, { recordsDate: "2027-02-20" });
  assert.deepEqual(before(roster, "101"), [{ Geometry: 63, Chemistry: 41 }, 4, 1.79]);
  assert.deepEqual(roster.students.map((s) => [s.studentId, s.gradeLevel, s.courses.length]), [["101", 11, 0], ["104", 10, 0]]);
  // Early in January only the counselor knows whether the fall is over.
  const [fall, spring] = [false, "2027-01-03"].map((begun) => read(withFall, { recordsDate: "2027-01-08", begun }));
  assert.deepEqual([student(fall, "101").courses.map((c) => c.mark), before(fall, "101")[0].Algebra], [[63, 41], 55]);
  assert.deepEqual([student(spring, "101").courses, before(spring, "101")[0]], [[], { Geometry: 63, Chemistry: 41 }]);
});

test("between the semesters, what the counselor says decides which grades are last semester's", () => {
  const file = (...periods) => ["Student ID,Course,Grading Period,Grade", ...periods.flatMap((p) => [1, 2, 3].map((id) => `${id},Art,${p},${60 + id}`))].join("\n");
  const grades = (date, begun, periods, when) => {
    const s = student(read(file(...periods), { recordsDate: date, begun, when }), "1");
    return [s.courses.length, s.prior.courses.length];
  };
  const [thisOne, lastOne] = [[1, 0], [0, 1]];
  for (const date of ["2027-01-12", "2027-02-04"]) {
    assert.deepEqual([false, guessSpring(date)].map((begun) => grades(date, begun, ["Q1", "Q2"])), [thisOne, lastOne], date);
    assert.deepEqual([false, guessSpring(date)].map((begun) => grades(date, begun, ["S1", "Q3"])), [thisOne, [1, 1]], date);
  }
  assert.deepEqual(grades("2027-02-11", false, ["Q1", "Q2"]), lastOne, "over everywhere");
  assert.deepEqual(grades("2027-01-12", "2027-01-03", ["T1", "T2"]), [1, 1], "a second trimester is always in it");

  const on = (begun, ...dates) => dates.map((date) => [semesterOf(date, false, begun), guessSchoolDays({ recordsDate: date, begun })]);
  assert.deepEqual(on(undefined, "2027-01-12", "2027-02-04"), [["Fall 2026", null], ["Spring 2027", 11]]);
  assert.deepEqual(on(false, "2027-01-12", "2027-02-04", "2027-02-11"), [["Fall 2026", 85], ["Fall 2026", 88], ["Spring 2027", 16]]);
  assert.deepEqual(on("2027-01-03", "2027-01-12", "2027-02-04", "2027-03-01"), [["Spring 2027", 7], ["Spring 2027", 24], ["Spring 2027", 41]]);
  assert.equal(semesterOf("2027-01-12", true, "2027-01-03"), "2026-27");
  // It is asked once, and again only while the answer was "not yet".
  assert.deepEqual(["2027-01-19", "2027-05-01", "2027-08-15", "2028-01-12"].map((date) => sameSpring("2027-01-03", date)), ["2027-01-03", "2027-01-03", undefined, undefined]);
  assert.equal(sameSpring(false, "2027-01-19"), undefined);
});

test("a year alone can be the one a school year begins or ends in", () => {
  const file = (years) => ["Student Number,Grade,School Year,Course Name,Score,Actual Term", ...years.flatMap(([year, level, terms]) => terms.flatMap((term) => [`7,${level},${year},Algebra,F,${term}`, `7,${level},${year},English,B,${term}`]))].join("\n");
  const last = [{ Algebra: "F", English: "B" }, 3, 1.5];
  // Infinite Campus writes 2026 for 2025-26, and Synergy writes 2025.
  for (const [named, first] of [["ends", 2025], ["begins", 2024]]) {
    const roster = read(file([[first, 9, [1, 2]], [first + 1, 10, [1, 2]]]));
    assert.deepEqual([before(roster, "7"), student(roster, "7").gradeLevel, student(roster, "7").courses], [last, 11, []], named);
  }
  // Without grading periods: a transcript, last year's final grades, and a gradebook from this year.
  const plain = (date, header, ...rows) => student(read(`Student Number,School Year,Course Name,${header}\n${rows.join("\n")}`, { recordsDate: date }), "7");
  const marks = (s) => [s.prior.courses.map((c) => c.mark), s.courses.map((c) => c.mark)];
  assert.deepEqual(marks(plain("2026-11-20", "Mark", "7,2025,Algebra,51", "7,2026,Geometry,52")), [[52], []], "a transcript of finished years");
  assert.deepEqual(marks(plain("2026-11-20", "Mark", "7,2025,Algebra,51", "7,2026,Geometry,")), [[51], [null]], "one with a class that is still going on");
  assert.deepEqual(marks(plain("2026-08-20", "Final Grade", "7,2026,Geometry,52")), [[52], []], "last year's final grades");
  assert.deepEqual([["2026-09-10", "Current Grade"], ["2026-11-20", "Final Grade"]].map(([date, header]) => marks(plain(date, header, "7,2026,Geometry,52"))), [[[], [52]], [[], [52]]], "a gradebook");

  // In November, with this year's first quarter or semester in it, either way.
  for (const first of [2025, 2024]) {
    const roster = read(file([[first, 9, [1, 2]], [first + 1, 10, [1, 2]], [first + 2, 11, [1]]]), { recordsDate: "2026-11-20" });
    assert.deepEqual([before(roster, "7"), student(roster, "7").gradeLevel, student(roster, "7").courses.length], [last, 11, 2], `from ${first}`);
  }
});

test("other ways to lay out past grades", () => {
  const names = read("Student ID,Course,Term,Final Grade\n9,Algebra,Fall 2024,58\n9,Algebra,Spring 2025,71\n9,Geometry,Fall 2025,55\n9,Geometry,Spring 2026,52\n9,Art,Spring 2026,90");
  assert.deepEqual(before(names, "9"), [{ Geometry: 52, Art: 90 }, 2, 1.2]);
  const columns = read("Student ID,Grade Level,School Year,Course Title,Sem 1,Sem 2,Final\n9,9,2024-2025,Algebra,58,71,65\n9,10,2025-2026,Geometry,55,52,54\n9,10,2025-2026,Art,,,90");
  assert.deepEqual([before(columns, "9"), student(columns, "9").gradeLevel], [[{ Geometry: 52, Art: 90 }, 2, 1.2], 11]);
  const quarters = read("Student ID,School Year,Quarter,Course Title,Grade\n9,2025-26,1,Algebra,58\n9,2025-26,2,Algebra,48\n9,2025-26,3,Algebra,68\n9,2025-26,4,Algebra,50\n9,2025-26,4,Art,90");
  assert.deepEqual(before(quarters, "9"), [{ Algebra: 50, Art: 90 }, 1, 1.33], "the last quarter of each semester");
  const shares = read("Student ID,School Year,Course Title,Sem 1,Sem 2\n9,2025-26,Algebra,0.58,0.71\n9,2025-26,Art,0.9,1");
  assert.deepEqual(before(shares, "9"), [{ Algebra: 71, Art: 100 }, 1, 2.5]);
  const year = read("Student ID,School Year,Course Title,Sem 1,Sem 2,Final\n9,2024-25,Algebra,58,71,55\n9,2025-26,Geometry,55,62,58\n9,2025-26,Art,90,90,90", { wholeYear: true });
  assert.deepEqual(before(year, "9"), [{ Geometry: 58, Art: 90 }, 1, 1.33], "where one grade covers the year, it is the one that counts");
});

test("a file where every row is from this school year is read as before", () => {
  for (const [value, header] of [["2026-2027", "School Year"], ["2026", "School Year"], ["2027", "School Year"], ["3600", "TermID"]]) {
    const roster = read(`Student ID,${header},Course Title,Current Grade\n9,${value},Algebra,58\n9,${value},Art,90`, { recordsDate: "2026-10-25" });
    assert.deepEqual([roster.tables[0].past, student(roster, "9").courses.map((c) => c.mark), before(roster, "9")], [null, [58, 90], [{}, null, null]], value);
  }
  // Numbers that are no years, and what one class adds to a GPA.
  const { mapping } = readTable("a.csv", "Student ID,Year,Course,Grade,GPA_Points,GPA Rank\n1,Junior,Art,84,3,120\n2,Senior,Art,71,2,300");
  assert.deepEqual([mapping.schoolYear, mapping.gpa], [-1, -1]);
});

test("a semester that is over is tested without the grades that came after", () => {
  const years = ["Student ID,School Year,Term,Course,Grade,Grade Level,Cumulative GPA", ...[[2023, 9], [2024, 10], [2025, 11]].flatMap(([y, level]) => ["Q1", "Q2", "S1", "Q3", "Q4", "S2"].map((term, i) => `9,${y}-${y + 1},${term},Algebra,${(y - 2023) * 10 + i + 50},${level},3.1`))].join("\n");
  const partway = (recordsDate) => read(years, { recordsDate, when: { over: true } });
  const first = partway("2024-08-22");
  assert.deepEqual([student(first, "9").courses, before(first, "9"), student(first, "9").gradeLevel], [[{ name: "Algebra", mark: null }], [{ Algebra: 55 }, 1, null], 10], "a class without a grade on the first day, and no GPA from today");
  const quarter = partway("2024-11-08");
  assert.deepEqual([student(quarter, "9").courses.map((c) => c.mark), before(quarter, "9")[0]], [[60], { Algebra: 55 }], "the first quarter, a few weeks later");
  const spring = partway("2025-02-03");
  assert.deepEqual([student(spring, "9").courses[0].mark, before(spring, "9")[0], before(spring, "9")[1]], [null, { Algebra: 62 }, 2], "the fall, once it is over");
  // How it ended.
  for (const [date, mark] of [["2024-08-22", 62], ["2025-02-03", 65]]) {
    const { tables } = read(years, { recordsDate: date, when: { final: true } });
    const roster = buildRoster(tables.map((t) => ({ ...t, past: onlyThisYear(t.past) })), { ...SETTINGS, recordsDate: date });
    assert.deepEqual([student(roster, "9").courses.map((c) => c.mark), student(roster, "9").prior.courses], [[mark], []], date);
  }
  // Nothing says which part of the year these grades are for, so they are how it ended.
  const plain = read("Student ID,School Year,Course,Mark\n9,2023-24,Algebra,51\n9,2024-25,Geometry,52", { recordsDate: "2024-08-22", when: { over: true } });
  assert.deepEqual([student(plain, "9").courses, before(plain, "9")[0]], [[{ name: "Geometry", mark: null }], { Algebra: 51 }]);
});

test("one export of stored grades tests the first day of a semester that is over", () => {
  // 40 students in tenth grade. Every fourth one fails Math every semester, and only the first two of them failed Art before.
  const mark = (i, course, year) => (i % 4 === 0 && course === "Math" ? 50 : course === "Art" && i < 8 && i % 4 === 0 && year === 2024 ? 40 : 70 + (i % 20));
  const stored = ["Student ID,Grade Level,School Year,Term,Course,Mark", ...Array.from({ length: 40 }, (_, i) => [2024, 2025].flatMap((year) => ["S1", "S2"].flatMap((term) => ["Math", "Art", "English"].map((course) => `${500 + i},${year - 2015},${year}-${year + 1},${term},${course},${mark(i, course, year)}`)))).flat()].join("\n");
  const settings = { ...SETTINGS, recordsDate: "2025-08-25" };
  const table = (when) => {
    const t = readTable("stored.csv", stored);
    usePeriods(t, { date: settings.recordsDate, ...when });
    return t;
  };
  const [partway, final] = [table({ over: true }), table({ final: true })];
  assert.ok(hasSemesters(partway), "another semester can be tested with the same file");
  const roster = buildRoster([partway], settings);
  const ended = settled(buildRoster([{ ...final, past: onlyThisYear(final.past) }], settings));
  const result = backtest(roster, scoreAll(roster.students.map(forScoring), contextOf(roster.settings), RULESET), ended);
  assert.deepEqual([result.early, result.students, result.failed, result.noSign], [true, 40, 10, 0]);
  assert.deepEqual(result.lists.map((l) => [l.length, l.list, l.simple]), [[4, 4, 4], [8, 8, 8]], "last semester's Fs are what it is compared with");
  const text = backtestText(result, roster.settings, roster.has);
  assert.match(text, /about 1 school day into a term of 90\./);
  assert.match(text, /First 8 students by chance of failing: 8 failed a class\. With the most Fs last semester first: 8\./);
});

test("the grades that count for a class are those of its semesters, the year or the last grading periods", () => {
  const grade = (kind, term, part, mark) => ({ year: 2025, name: "Art", kind, term, part, mark });
  const all = [grade("part", 1, 1, 50), grade("part", 1, 2, 60), grade("part", 2, 1, 70), grade("term", 1, 0, 55), grade("term", 2, 0, 75), grade("year", 2, 0, 65)];
  const marks = (grades, wholeYear) => finalGradesIn(grades, wholeYear).map((g) => g.mark);
  assert.deepEqual([marks(all, false), marks(all, true), marks(all.slice(0, 3), false), marks(all.slice(5), false)], [[55, 75], [65], [60, 70], [65]]);
});

test("scoring uses what past grades say", () => {
  const roster = read(STORED.join("\n"));
  const { prior } = forScoring(student(roster, "101"));
  assert.deepEqual([prior.gpa, prior.failedEarlier, prior.courses.length], [2, 3, 3]);
});

test("what is known about a new 9th grader in the fall is from middle school", () => {
  const GPAS = "Student ID,Grade Level,GPA\n1,9,2.3\n2,10,2.3\n3,9,";
  const flagged = (csvs, over) => read(csvs, over).students.filter((s) => s.prior.fromMiddleSchool).map((s) => s.studentId);
  for (const recordsDate of ["2026-07-15", "2026-08-20", "2026-11-30"]) assert.deepEqual(flagged(GPAS, { recordsDate }), ["1"], recordsDate);
  for (const recordsDate of ["2026-12-01", "2027-02-01", "2027-05-20", "2026-07-09"]) assert.deepEqual(flagged(GPAS, { recordsDate }), [], recordsDate);
  assert.deepEqual(flagged(GPAS, { recordsDate: "2027-02-01", wholeYear: true }), ["1"], "where a grade covers the whole year");
  // Somebody who repeats 9th grade has grades from high school.
  const grades = ["Student ID,School Year,Grade Level,Course,Final Grade", ...[1, 2].flatMap((id) => ["Math", "English", "Art"].map((c) => `${id},2025-26,${id === 1 ? 8 : 9},${c},D`))].join("\n");
  assert.deepEqual(flagged([grades, "Student ID,Grade Level,Course\n1,9,Algebra\n2,9,Algebra"]), ["1"]);
});

test("a middle school's file about its 8th graders is last year's", () => {
  const schedule = "Student ID,Grade Level,Course\n1,9,Algebra\n2,9,Algebra\n3,10,Geometry";
  const prior = (csv, over) => student(read([schedule, csv], over), "1").prior;
  for (const [columns, row, rate] of [
    ["GPA,Attendance Rate", "2.3,88%", 0.88],
    ["GPA,Attendance last year", "2.3,88%", 0.88],
    ["GPA,Days Absent,Days Enrolled", "2.3,18,180", 0.9],
    ["GPA,Days Absent", "2.3,44", 0.75],
    ["GPA", "2.3", null],
  ]) {
    const roster = read([schedule, `Student ID,Grade Level,${columns}\n1,8,${row}\n9,8,${row}\n8,7,${row}`]);
    const { daysAbsent, attendanceRate, gradeLevel, prior: p } = student(roster, "1");
    assert.deepEqual([daysAbsent, attendanceRate, gradeLevel, p.gpa, p.attendanceRate, p.fromMiddleSchool], [null, null, 9, 2.3, rate, true], columns);
    assert.deepEqual([ids(roster), roster.has], [["1", "2", "3"], { grades: false, attendance: false }], columns);
    assert.ok(roster.issues[0].startsWith("2 students only in grades from earlier school years"), columns);
  }
  // By itself it is about the students who start 9th grade now.
  const alone = read("Student ID,Grade Level,Course,Final Grade\n1,8,Math 8,F\n1,8,ELA 8,C\n1,8,Art,B\n2,7,Math 7,F\n2,7,ELA 7,F\n2,7,Art,F");
  assert.deepEqual([ids(alone), student(alone, "1").gradeLevel, student(alone, "1").courses, before(alone, "1")], [["1"], 9, [], [{ "Math 8": "F", "ELA 8": "C", Art: "B" }, null, 1.67]]);
  // In the spring, and with 9th graders in it, a file is from this semester.
  assert.equal(prior("Student ID,Grade Level,GPA,Attendance Rate\n1,8,2.3,88%", { recordsDate: "2027-03-01" }).attendanceRate, null);
  assert.equal(prior("Student ID,Grade Level,GPA,Attendance Rate\n1,8,2.3,88%\n3,10,2.3,88%").attendanceRate, null);
});

test("days missed last year count as last year's attendance", () => {
  const csv = (columns, ...rows) => [`Student ID,School Year,Grade Level,${columns}`, ...rows].join("\n");
  const rate = (text) => student(read([text, "Student ID,Course\n1,Algebra"]), "1").prior.attendanceRate;
  assert.equal(rate(csv("Days Absent,Days Enrolled", "1,2025-26,10,18,180", "1,2024-25,9,90,180")), 0.9);
  // Days missed in a class say nothing without the days they are out of.
  assert.equal(rate(csv("Course,Final Grade,Days Absent", "1,2025-26,10,Art,80,9")), null);
  assert.equal(rate(csv("Course,Final Grade,Days Absent,Days Enrolled", "1,2025-26,10,Art,80,9,90", "1,2025-26,10,Math,80,18,90")), 0.85);
});

test("new 9th graders without earlier grades are pointed out when there are many", () => {
  const ninth = (n, gpa) => Array.from({ length: n }, () => ({ gradeLevel: 9, prior: { gpa, failedClasses: null, courses: [] } }));
  const older = { gradeLevel: 10, prior: { gpa: null, failedClasses: null, courses: [] } };
  assert.equal(unknownNewcomers([...ninth(4, null), older, older]), "");
  assert.equal(unknownNewcomers([...ninth(20, 3), ...ninth(6, null)]), "");
  assert.ok(unknownNewcomers([...ninth(10, 3), ...ninth(5, null)]).startsWith("There are no earlier grades for 5 of the 15 students in grade 9,"));
  assert.ok(unknownNewcomers(ninth(30, null)).startsWith("There are no earlier grades for the 30 students in grade 9,"));
});
