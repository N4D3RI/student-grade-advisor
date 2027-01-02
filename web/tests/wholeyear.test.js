// Schools where one final grade covers the whole school year, and final grades a file does not have.
import assert from "node:assert/strict";
import { test } from "node:test";

import { reasonText } from "../js/advice.js";
import { settled } from "../js/backtest.js";
import { EARLIER, gradesWholeYear, readTable, usePeriods } from "../js/columns.js";
import { guessStart } from "../js/days.js";
import { addFinals, aroundMiddle, lookBack } from "../js/ended.js";
import { isUsed, learnFrom, semestersIn } from "../js/learning.js";
import { contextOf, guessRestart, periodOver } from "../js/periods.js";
import * as log from "../js/records.js";
import { buildRoster, forScoring } from "../js/roster.js";
import { guessSchoolDays, semesterOf } from "../js/schoolyear.js";
import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";

const YEAR = { term: "2026-27", termStarts: "", termEnds: "", recordsDate: "2027-04-02", passingMark: 60, schoolDays: null, wholeYear: true };
const read = (csv, when) => {
  const table = readTable("f.csv", csv);
  usePeriods(table, when);
  return table;
};
const columns = (head, marks, when = {}) => {
  const { mapping, headers } = read(`ID,Course,${head}\n${[1, 2, 3].map((i) => `${i},Art,${marks.join(",")}`).join("\n")}`, { wholeYear: true, ...when });
  return [mapping.grade, ...EARLIER.map((key) => mapping[key]), mapping.lastGrade].filter((i) => i >= 0).map((i) => headers[i]);
};

test("whole year: every grading period since August counts, and none is last semester's", () => {
  const quarters = "Q1,Q2,E1,S1,Q3,Q4,Y1";
  assert.deepEqual(columns(quarters, [70, "", "", "", "", "", ""], { date: "2026-10-01" }), ["Q1"]);
  assert.deepEqual(columns(quarters, [70, 80, 60, 74, 90, "", ""], { date: "2027-03-20" }), ["Q3", "Q1", "Q2"]);
  assert.deepEqual(columns(quarters, [70, 80, 60, 74, 90, 50, 71], { date: "2027-05-20" }), ["Q4", "Q1", "Q2", "Q3"]);
  assert.deepEqual(columns(quarters, [70, 80, 60, 74, "", "", ""], { date: "2027-02-01" }), ["Q2", "Q1"], "no grades yet this quarter");
  assert.deepEqual(columns("6W1,6W2,6W3,6W4,6W5,6W6", [70, 80, 60, 74, 90, 50], { date: "2027-05-20" }), ["6W6", "6W1", "6W2", "6W3", "6W4", "6W5"]);
  assert.deepEqual(columns("T1,T2,T3", [70, 80, ""], { date: "2027-02-20" }), ["T2", "T1"]);
  assert.deepEqual(columns("S1,S2", [70, 80], { date: "2027-04-20" }), ["S2", "S1"]);
  assert.deepEqual(columns("S1,Q3", [70, 80], { date: "2027-03-20" }), ["Q3", "S1", "S1"], "a semester's grade stands for its two quarters");
  assert.deepEqual(columns("Q3,Y1", [80, 74], { date: "2027-03-20" }), ["Y1"], "without the quarters before, the grade for the year so far says more");
  assert.deepEqual(columns(quarters, [70, 80, 60, 74, 90, "", ""], { date: "2027-03-20", now: 3 }), ["Q2", "Q1"], "the counselor chose Q2");
  assert.deepEqual(columns("Q1,Q2,Current Grade", [70, 80, 90], { date: "2027-03-20" }), ["Current Grade", "Q1", "Q2"], "a current grade can be about the third quarter only");
  assert.deepEqual(columns("Q1,Q2,Current Grade", [70, 80, 82], { date: "2026-12-18" }), ["Current Grade", "Q1"], "or about the second, while it lasts");
});

test("whole year: a past year is tested from what was over by a date, and its final grade covers all of it", () => {
  const all = ["Q1,Q2,Q3,Q4,Y1", [70, 80, 90, 50, 72]];
  assert.deepEqual(columns(...all, { over: true }), ["Q2", "Q1"], "halfway, when no date is given");
  assert.deepEqual(["2025-10-10", "2025-11-14", "2026-02-02", "2026-04-20", "2026-06-10"].map((date) => columns(...all, { over: true, date })[0]), ["Q1", "Q1", "Q2", "Q3", "Q3"]);
  assert.deepEqual(columns(...all, { over: true, final: true }), ["Y1"]);
  assert.deepEqual(columns("MP1,MP2,MP3,MP4,Final Average", [70, 80, 90, 50, 72], { over: true, final: true }), ["Final Average"]);
  assert.deepEqual(columns("Q1,Q2,Q3,Q4", [70, 80, 90, 50], { over: true, final: true }), ["Q4", "Q1", "Q2", "Q3"]);
});

test("final grades: a file without one for the semester or year gives the average of its grading periods", () => {
  const finals = (csv, when) => settled(buildRoster([read(csv, { wholeYear: true, over: true, final: true, ...when })], { ...YEAR, ...when })).students.map((s) => s.courses);
  const csv = "ID,Course,Q1,Q2,Q3,Q4\n1,Art,40,50,70,60\n2,Art,D,F,C,B";
  assert.deepEqual(finals(csv), [[{ name: "Art", mark: 55 }], [{ name: "Art", mark: "D+" }]]);
  assert.deepEqual(finals(csv, { wholeYear: false })[0], [{ name: "Art", mark: 65 }], "the spring semester");
  assert.deepEqual(finals(csv, { wholeYear: false, recordsDate: "2026-10-20", date: "2026-10-20" })[0], [{ name: "Art", mark: 45 }], "the fall semester");
  assert.deepEqual(finals(csv.replace("Q4", "Y1"), { wholeYear: false, recordsDate: "2026-10-20", date: "2026-10-20" })[0], [{ name: "Art", mark: 45 }], "not the grade for the year");
  assert.deepEqual(finals(csv.replace("Q4", "Final"))[0], [{ name: "Art", mark: 60 }]);
  const rows = "ID,Course,Store Code,Grade\n1,Art,Q1,40\n1,Art,Q2,50\n1,Art,Q3,70\n1,Art,Q4,60\n";
  assert.deepEqual([finals(rows), finals(`${rows}1,Art,Y1,58`), finals(rows, { now: "quarter 3" })], [[[{ name: "Art", mark: 55 }]], [[{ name: "Art", mark: 58 }]], [[{ name: "Art", mark: 70 }]]]);
});

test("whole year: files with a grade for the year and none for a semester are recognized, and unclear ones are asked about", () => {
  const says = (head) => gradesWholeYear([readTable("f.csv", `ID,Course,${head}\n1,Art,${head.split(",").map(() => 70).join(",")}`)]);
  assert.deepEqual(["Q1,Q2,Y1", "MP1,MP2,MP3,MP4,FG", "Q1,Q2,Q3,Q4,Final Average", "T1,T2,T3,Final Grade"].map(says), [true, true, true, true]);
  assert.deepEqual(["Q1,Q2,S1,Y1", "Q1,Q2,Final Grade", "Q1,Q2,Q3,Q4", "Current Grade", "Final Grade", "Y1"].map(says), [null, false, null, false, false, true]);
  const rows = (...codes) => gradesWholeYear([readTable("f.csv", `ID,Course,Store Code,Grade\n${codes.map((code) => `1,Art,${code},70`).join("\n")}`)]);
  assert.deepEqual([rows("Q1", "Q2", "Y1"), rows("Q1", "Q2", "S1", "Y1"), rows("Q1", "Q2"), rows("2026-2027"), rows("Q3")], [true, null, false, false, null]);
});

test("whole year: it runs from August to June, so its days, name and grading periods do too", () => {
  const passed = (recordsDate, more) => guessSchoolDays({ recordsDate, wholeYear: true, ...more });
  assert.deepEqual([passed("2026-10-01"), passed("2026-12-20"), passed("2027-01-10"), passed("2027-04-02"), passed("2027-06-20")], [27, 83, 88, 140, 176]);
  assert.equal(guessSchoolDays({ recordsDate: "2027-04-02" }), 52, "a semester starts over");
  assert.equal(passed("2027-06-01", { termEnds: "2027-06-18" }), 163);
  assert.equal(passed("2026-10-01", { termEnds: "2027-06-18" }), 27, "the last day is too far away to count back from");
  assert.deepEqual(["2026-07-10", "2027-01-10", "2027-07-09", "2099-09-01"].map((d) => semesterOf(d, { wholeYear: true })), ["2026-27", "2026-27", "2026-27", "2099-00"]);

  const absences = readTable("a.csv", "ID,Absence Date\n1,8/27/2026\n2,3/1/2027");
  assert.deepEqual([true, false].map((wholeYear) => guessStart([absences], { recordsDate: "2027-04-02", wholeYear })), ["2026-08-27", "2027-01-20"]);

  const settings = { ...YEAR, recordsDate: "2027-02-26" };
  assert.equal(guessRestart({ part: 3, parts: 4 }, settings), "2027-01-21");
  assert.deepEqual([2, 3].map((part) => periodOver({ part, parts: 4, ended: false }, settings)), [true, false]);
  assert.deepEqual([true, false].map((wholeYear) => contextOf({ ...settings, wholeYear }).termDays), [180, null]);
});

test("past tests: how a class ended is not used for how it stood partway through", () => {
  const rows = "ID,Course,Store Code,Grade\n1,Art,Q1,70\n1,Art,Y1,50\n1,Math,Y1,40\n";
  const courses = (when) => buildRoster([read(rows, when)], { ...YEAR, ...when }).students[0].courses;
  assert.deepEqual(courses({ over: true, wholeYear: true }), [{ name: "Art", mark: 70 }]);
  assert.deepEqual(courses({ over: true, wholeYear: false }), [{ name: "Art", mark: 70 }]);
  assert.deepEqual(courses({ wholeYear: true, date: "2026-10-01" }).map((c) => c.name), ["Art", "Math"], "while it lasts, a grade for the year so far is better than none");
});

test("whole year: a class failed in the fall still counts in spring", () => {
  const marks = [[40, 45, 70], [70, 72, 45], [90, 92, 91]];
  const csv = `ID,Course,Q1,Q2,Q3\n${marks.map((m, i) => `${i + 1},Art,${m.join(",")}\n${i + 1},Math,85,85,85`).join("\n")}`;
  const first = (wholeYear) => {
    const settings = { ...YEAR, wholeYear };
    const roster = buildRoster([read(csv, { date: settings.recordsDate, wholeYear })], settings);
    const { results } = scoreAll(roster.students.map(forScoring), { ...contextOf(roster.settings), periodDays: 40 }, RULESET);
    return results.filter((r) => r.order !== null).sort((a, b) => b.score - a.score).map((r) => [r.studentId, reasonText(r.reasons[0])]);
  };
  assert.deepEqual(first(true)[0], ["1", "Failing 1 of 2 classes: Art (52%, from 40% and 45% and 70%)"]);
  assert.deepEqual(first(false)[0], ["2", "Failing 1 of 2 classes: Art (45%)"]);
  assert.equal(reasonText({ code: "failed_last_term", values: { failedClasses: 2 } }, "school year"), "Failed 2 classes last school year");
});

test("whole year: the work file keeps it, and what is learned from semesters is not used for years", () => {
  // 40 students, of whom those with a low number fail Art in the end.
  const file = (shift) => `ID,Course,Q1,Q2\n${Array.from({ length: 40 }, (_, i) => `${i},Art,${40 + i + shift},${42 + i}\n${i},Math,90,90`).join("\n")}`;
  const finals = `ID,Course,Y1\n${Array.from({ length: 40 }, (_, i) => `${i},Art,${i < 12 ? 50 : 75}\n${i},Math,90`).join("\n")}`;
  const records = [];
  for (const [term, recordsDate] of [["2025-26", "2026-02-02"], ["2026-27", "2027-02-02"]]) {
    const settings = { ...YEAR, term, recordsDate };
    const roster = buildRoster([read(file(term === "2025-26" ? 0 : 1), { date: recordsDate, wholeYear: true })], settings);
    log.addPredictions(records, roster, scoreAll(roster.students.map(forScoring), contextOf(roster.settings), RULESET));
    assert.equal(addFinals(records, settled(buildRoster([read(finals, { over: true, final: true, wholeYear: true })], settings)), settings), 40);
  }
  const [set] = aroundMiddle(records, "2026-27");
  assert.deepEqual([set.wholeYear, set.context.termDays, set.students[0].wholeYear], [true, 180, true]);
  assert.equal(lookBack(records, "2026-27").settings.wholeYear, true);

  const years = semestersIn(records);
  assert.deepEqual(years.map((s) => [s.name, s.wholeYear]), [["2025-26", true], ["2026-27", true]]);
  const learned = learnFrom(years);
  assert.deepEqual([learned.wholeYear, learned.from, learned.tested.name], [true, ["2025-26"], "2026-27"]);
  const used = { ...learned, used: true };
  assert.deepEqual([isUsed(used, YEAR), isUsed(used, { ...YEAR, wholeYear: false }), isUsed({ ...used, wholeYear: undefined }, {})], [true, false, true]);

  const semester = { ...years[0], name: "Fall 2025", wholeYear: false };
  assert.equal(learnFrom([semester, years[1]]), null, "a semester says nothing about a year");
  assert.equal(learnFrom([years[1]], { ...learned, wholeYear: false, from: ["Fall 2024"], tested: { ...learned.tested, name: "Spring 2025" } }), null);
});

test("classes nobody has a grade in: homeroom and classes that ended are left out, and others wait", () => {
  const file = (head, ...classes) => `ID,Course,${head}\n${[1, 2, 3, 4, 5, 6].map((i) => classes.map((c) => `${i},${c}`).join("\n")).join("\n")}`;
  const roster = (csv, more = {}) => {
    const settings = { ...YEAR, ...more };
    return buildRoster([read(csv, { date: settings.recordsDate, wholeYear: settings.wholeYear })], settings);
  };
  const names = (r) => r.students[0].courses.map((c) => c.name);

  const plain = roster(file("Grade", "Art,70", "Homeroom 9A,", "Lunch B,--", "Band,"), { recordsDate: "2026-09-10" });
  assert.deepEqual(names(plain), ["Art", "Band"], "grades for Band can still come, or have started over");
  assert.ok(plain.issues.includes("Nobody has a grade in Homeroom 9A, Lunch B, so these classes were left out."));
  assert.deepEqual(names(roster(`${file("Grade", "Art,70", "Advisory,")}\n7,Advisory,95`)), ["Art", "Advisory"], "somebody has a grade");
  const days = "ID,Course,Grade,Days Absent,Days Enrolled";
  assert.deepEqual(names(roster(`${days}\n1,Lunch,,2,20\n1,Art,,2,20`)), ["Art"], "nobody has a grade in anything yet");
  assert.deepEqual(names(roster(`${days}\n1,Homeroom,,2,20\n2,Homeroom,,1,20`)), ["Homeroom"], "a file for attendance alone");

  const year = file("Q1,Q2,Q3", "Art,70,80,75", "Health,50,60,", "Drama,,,");
  const settled = roster(year, { restarts: ["2027-02-01"] });
  assert.deepEqual([names(settled), settled.students[0].prior.courses], [["Art"], [{ name: "Health", mark: 55 }]]);
  assert.deepEqual(names(roster(year, { recordsDate: "2027-02-08", restarts: ["2027-02-01"] })), ["Art", "Health", "Drama"], "the third quarter has just begun");
  const spring = roster(year, { wholeYear: false, term: "Spring 2027" });
  assert.deepEqual([names(spring), spring.students[0].prior.courses], [["Art"], [{ name: "Art", mark: 80 }, { name: "Health", mark: 60 }]]);
  assert.deepEqual(names(roster(year.split("\n").slice(0, 7).join("\n"))), ["Art", "Health", "Drama"], "two students are too few to tell");
});
