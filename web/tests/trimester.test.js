// Schools where one final grade covers a trimester, such as T1 to T3.
import assert from "node:assert/strict";
import { test } from "node:test";

import { isFinalAlready, settled } from "../js/backtest.js";
import { EARLIER, gradesTrimesters, gradesWholeYear, hasSemesters, newestTrimester, readTable, usePeriods } from "../js/columns.js";
import { guessStart } from "../js/days.js";
import { addFinals, lookBack } from "../js/ended.js";
import { familyMessage } from "../js/family.js";
import { isUsed, learnFrom, semestersIn } from "../js/learning.js";
import { contextOf, guessRestart, periodOver } from "../js/periods.js";
import * as log from "../js/records.js";
import { buildRoster, forScoring } from "../js/roster.js";
import { guessSchoolDays, guessTrimester, latestTrimester, newToHighSchool, semesterOf } from "../js/schoolyear.js";
import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";

const settings = (recordsDate, trimester, more) => ({ term: semesterOf(recordsDate, { trimester }), termStarts: "", termEnds: "", recordsDate, passingMark: 60, schoolDays: null, wholeYear: false, trimester, ...more });
const read = (csv, { recordsDate: date, trimester, wholeYear }, when) => {
  const table = readTable("f.csv", csv);
  usePeriods(table, { date, trimester, wholeYear, ...when });
  return table;
};
const file = (head, ...marks) => `ID,Course,${head}\n${[1, 2, 3].map((i) => `${i},Art,${marks.join(",")}`).join("\n")}`;
// The columns with the newest grades, the earlier ones and those of last trimester.
const columns = (head, marks, date, trimester, when) => {
  const { mapping, headers } = read(file(head, ...marks), settings(date, trimester), when);
  const name = (key) => headers[mapping[key]] ?? "";
  return [name("grade"), EARLIER.map(name).filter(Boolean).join(" "), name("lastGrade")];
};
const score = (roster) => scoreAll(roster.students.map(forScoring), contextOf(roster.settings), RULESET);

test("trimesters: the date says which one it is, except for some weeks around the change", () => {
  const on = (date, more) => Object.values(guessTrimester(date, more));
  assert.deepEqual(["2026-07-10", "2026-10-31", "2026-12-14", "2027-02-09", "2027-03-25", "2027-07-09"].map((d) => on(d)), [1, 1, 2, 2, 3, 3].map((n) => [n, true]));
  assert.deepEqual(["2026-11-01", "2026-11-24", "2026-12-13", "2027-02-10", "2027-03-04", "2027-03-24"].map((d) => on(d)), [1, 2, 2, 2, 3, 3].map((n) => [n, false]));
  assert.deepEqual(["2026-10-31", "2026-11-01", "2027-01-15", "2027-02-10"].map(latestTrimester), [1, 2, 2, 3]);
  // Grades for the new one settle it, and so do the last records.
  assert.deepEqual([on("2026-11-12", { newest: 2 }), on("2026-12-01", { newest: 1 })], [[2, true], [2, false]]);
  const before = (trimester, recordsDate, termEnds = "") => ({ before: { trimester, recordsDate, termEnds } });
  assert.deepEqual(on("2026-12-01", before(2, "2026-11-20")), [2, true]);
  assert.deepEqual(["2026-11-13", "2026-11-16"].map((d) => on(d, before(1, "2026-10-20", "2026-11-13"))), [[1, true], [2, true]]);
  assert.deepEqual(on("2026-11-16", before(3, "2026-05-20", "2026-06-05")), [1, false], "last year's say nothing");
});

test("trimesters: names and school days", () => {
  assert.deepEqual([semesterOf("2026-10-01", { trimester: 1 }), semesterOf("2027-01-12", { trimester: 2 }), semesterOf("2027-04-01", { trimester: 3 })], ["Trimester 1, 2026-27", "Trimester 2, 2026-27", "Trimester 3, 2026-27"]);
  const passed = (recordsDate, trimester, more) => guessSchoolDays({ recordsDate, trimester, ...more });
  assert.deepEqual([passed("2026-10-01", 1), passed("2026-11-30", 1), passed("2026-11-18", 2), passed("2027-01-15", 2), passed("2027-03-15", 2), passed("2027-04-15", 3)], [27, 59, 3, 31, 59, 30]);
  assert.equal(passed("2026-11-10", 1, { termEnds: "2026-11-20" }), 51, "the last day says more");
  assert.equal(passed("2026-10-01", 1, { termEnds: "2027-06-04" }), 27, "unless it is the end of the school year");
  const context = contextOf(settings("2027-01-15", 2, { schoolDays: 31 }));
  assert.deepEqual([context.termDays, context.schoolDaysElapsed], [60, 31]);
  assert.deepEqual([1, 2].map((trimester) => newToHighSchool({ recordsDate: "2026-11-25", trimester })), [true, false], "after the first, 9th graders have grades from high school");
  const absences = readTable("a.csv", "Student ID,Absence Date\n1,2026-09-02\n1,2027-01-11");
  assert.deepEqual([1, 2].map((trimester) => guessStart([absences], { recordsDate: "2027-01-15", trimester })), ["2026-09-02", "2026-11-24"]);
});

test("trimesters: a column for each gives this one's grades and last trimester's", () => {
  const three = "T1,T2,T3";
  assert.deepEqual(columns(three, [70, "", ""], "2026-10-20", 1), ["T1", "", ""]);
  assert.deepEqual(columns(three, [70, 80, ""], "2027-01-20", 2), ["T2", "", "T1"]);
  assert.deepEqual(columns(three, [70, 80, 90], "2027-04-20", 3), ["T3", "", "T2"]);
  assert.deepEqual(columns(three, [70, "", ""], "2026-12-05", 2), ["T2", "", "T1"], "no grades yet");
  assert.deepEqual(columns("T1", [70], "2026-12-05", 2), ["", "", "T1"], "nor a column for them");
  assert.deepEqual(columns("T1", [70], "2026-12-05", 1), ["T1", "", ""], "the first is not over here");
  assert.deepEqual(columns("Tri 1,Tri 2,Current Grade", [70, 80, 85], "2027-01-20", 2), ["Current Grade", "", "Tri 1"]);
  // Two marking periods in each.
  const six = "MP1,MP2,T1,MP3,MP4,T2";
  assert.deepEqual(columns(six, [70, 60, 65, 90, "", ""], "2027-01-08", 2), ["MP3", "", "T1"]);
  assert.deepEqual(columns(six, [70, 60, 65, 90, 80, ""], "2027-02-08", 2), ["MP4", "MP3", "T1"]);
  assert.deepEqual(columns("MP1,MP2,MP3", [70, 60, 90], "2027-01-08", 2), ["MP3", "", "MP2"]);
  assert.deepEqual(columns("MP1,MP2,MP3", [70, 60, ""], "2027-01-08", 2), ["MP2", "", "MP1"], "or one");
  const halfway = read(file(six, 70, 60, 65, 90, 80, ""), settings("2027-02-08", 2)).periods;
  assert.deepEqual([halfway.part, halfway.parts, periodOver(halfway, settings("2027-02-08", 2)), guessRestart(halfway, settings("2027-02-08", 2))], [2, 2, false, "2027-01-14"]);
  // The same names at a school with semesters are quarters.
  assert.deepEqual(columns(three, [70, 80, ""], "2026-12-05", null), ["T2", "T1", ""]);
  assert.deepEqual(columns(three, [70, 80, 90], "2027-02-20", null), ["T3", "", "T2"]);
});

test("trimesters: recognized in the files, and asked about when these could be quarters", () => {
  const tables = (head) => [readTable("f.csv", file(head, ...head.split(",").map(() => 70)))];
  assert.deepEqual(["T1", "T1,T2,T3", "Tri 1", "T1,T2,T3,T4", "T1,S1", "Q1,Q2", "Current Grade"].map((head) => gradesTrimesters(tables(head))), [null, null, true, false, false, false, false]);
  assert.equal(gradesWholeYear(tables("T1,T2,T3,Y1")), true, "one grade for the year comes first");
  assert.deepEqual([hasSemesters(tables("T1")[0]), hasSemesters(tables("T1,T2")[0])], [false, true]);
  const rows = (...codes) => [readTable("f.csv", `ID,Course,School Year,Store Code,Grade\n${codes.map(([year, code]) => `1,Art,${year},${code},70`).join("\n")}`)];
  assert.equal(newestTrimester(rows(["2025-26", "T3"], ["2026-27", "T1"]), "2026-12-01"), 1, "last year's are not this year's");
  assert.equal(newestTrimester(tables("Q1,Q2"), "2026-12-01"), 0);
});

test("trimesters: rows with the year alone are this year's while it can have them", () => {
  const stored = (...rows) => `ID,Course,Year,Store Code,Grade\n${rows.map((r) => `1,Art,${r}`).join("\n")}`;
  const student = (csv, s) => buildRoster([read(csv, s)], s).students[0];
  const second = student(stored("2026,T1,70", "2026,T2,80"), settings("2027-01-20", 2));
  assert.deepEqual([second.courses, second.prior.courses], [[{ name: "Art", mark: 80 }], [{ name: "Art", mark: 70 }]]);
  const first = student(stored("2025,T1,70", "2025,T2,75", "2025,T3,80", "2026,T1,50"), settings("2026-10-20", 1));
  assert.deepEqual([first.courses, first.prior.courses, first.prior.gpa], [[{ name: "Art", mark: 50 }], [{ name: "Art", mark: 80 }], 2.33]);
});

test("trimesters: a schedule gives the classes of this one", () => {
  const schedule = readTable("s.csv", "Student ID,Grade Level,Course,Term\n1,10,Art,T1\n1,10,Music,T2\n1,10,Math,\n1,10,Drama,T3");
  const past = readTable("g.csv", "Student ID,Course,School Year,Grade\n1,Art,2025-26,55\n1,Math,2025-26,90\n1,Gym,2025-26,90");
  const classes = (trimester) => {
    const s = settings("2026-11-25", trimester);
    usePeriods(past, { date: s.recordsDate, trimester });
    return buildRoster([schedule, past], s).students[0].courses.map((c) => c.name);
  };
  assert.deepEqual([classes(1), classes(2)], [["Art", "Math"], ["Music", "Math"]]);
});

test("trimesters: a past one is tested with its own final grades, and nothing mixes with semesters", () => {
  const csv = (i, trimester) => Array.from({ length: 40 }, (_, k) => `${k + 1},Art,${i === trimester ? 40 + k : 60 + ((k * 7) % 40)},${k % 2 ? 45 + k : 55 + k},${50 + k}`);
  const records = [];
  const ends = { 1: "2026-10-15", 2: "2027-01-20" };
  for (const [n, date] of Object.entries(ends)) {
    const s = settings(date, Number(n));
    const grades = `ID,Course,T1,T2,T3\n${csv(1, 1).map((row) => row.split(",").map((cell, i) => (i - 1 > Number(n) ? "" : cell)).join(",")).join("\n")}`;
    const roster = buildRoster([read(grades, s)], s);
    log.addPredictions(records, log.forThisTerm(roster, records), score(roster));
    const finals = settled(buildRoster([read(`ID,Course,T1,T2,T3\n${csv(1, 1).join("\n")}`, s, { over: true, final: true })], s));
    assert.equal(addFinals(records, finals, s), 40);
    assert.equal(finals.students[0].courses[0].mark, n === "1" ? 40 : 55);
  }
  assert.deepEqual([...new Set(records.map((r) => r.term))], ["Trimester 1, 2026-27", "Trimester 2, 2026-27"]);
  assert.deepEqual([...new Set(records.filter((r) => r.type === "prediction").map((r) => r.inputs.trimester))], [1, 2]);
  const back = lookBack(records, "Trimester 1, 2026-27");
  assert.deepEqual([back.settings.trimester, back.settings.termDays, back.result.students], [1, 60, 40]);

  const terms = semestersIn(records);
  assert.deepEqual(terms.map((s) => [s.name, s.trimester]), [["Trimester 1, 2026-27", 1], ["Trimester 2, 2026-27", 2]]);
  const learned = learnFrom(terms);
  assert.deepEqual([learned.trimester, learned.from, learned.tested.name], [2, ["Trimester 1, 2026-27"], "Trimester 2, 2026-27"]);
  const used = { ...learned, used: true };
  assert.deepEqual([settings("2027-04-01", 3), settings("2027-04-01", null), { wholeYear: true }].map((s) => isUsed(used, s)), [true, false, false]);
  assert.equal(learnFrom([{ ...terms[0], trimester: null, name: "Fall 2026" }, terms[1]]), null, "a semester says nothing about a trimester");

  const s = settings("2027-01-20", 2);
  const roster = buildRoster([read(file("T1,T2", 50, 55), s)], s);
  const save = (more) => JSON.stringify({ ...JSON.parse(log.toWorkFile({ roster, records, sample: false, perWeek: 10, learned })), ...more });
  const opened = log.fromWorkFile(save());
  assert.deepEqual([opened.roster.settings.trimester, opened.learned, opened.records], [2, learned, records]);
  assert.throws(() => log.fromWorkFile(save({ roster: { ...roster, settings: { ...roster.settings, trimester: 4 } } })), /damaged/);
});

test("trimesters: what the page and the message for the family say", () => {
  const s = settings("2027-01-20", 2);
  const roster = buildRoster([read(file("T1,T2,Days Absent,Days Enrolled", 50, 55, 8, 30), s)], s);
  const [student, result] = [roster.students[0], score(roster).results[0]];
  assert.match(familyMessage({ student, result, recordsDate: s.recordsDate, span: "trimester" }), /School days missed this trimester: 8 of 30/);
  assert.match(familyMessage({ student, result, recordsDate: s.recordsDate, span: "trimester", language: "es" }), /perdidos este trimestre: 8 de 30/);
  const long = buildRoster([read(file("T2,Days Absent,Days Enrolled", 55, 8, 90), s)], s);
  assert.match(long.issues[0], /covers 90 school days, more than this trimester so far/);
});

test("a test is refused when the grades from partway through are the final ones", () => {
  const roster = (bump) => ({ students: Array.from({ length: 30 }, (_, i) => ({ studentId: String(i), courses: [{ name: "Art", mark: 50 + i + bump }, { name: "Math", mark: null }] })) });
  assert.equal(isFinalAlready(roster(0), roster(0)), true);
  assert.equal(isFinalAlready(roster(1), roster(0)), false);
  assert.equal(isFinalAlready({ students: roster(0).students.slice(0, 10) }, roster(0)), false, "too few to say");
  assert.equal(isFinalAlready({ students: roster(0).students.map((s) => ({ ...s, courses: [] })) }, roster(0)), false, "on the first day there are none");
});
