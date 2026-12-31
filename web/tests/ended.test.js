import assert from "node:assert/strict";
import { test } from "node:test";

import { backtest } from "../js/backtest.js";
import { readTable } from "../js/columns.js";
import { addFinals, aroundMiddle, finalsOf, lookBack, termsIn } from "../js/ended.js";
import { learnFrom, pastSemester, semestersIn, setOf } from "../js/learning.js";
import { contextOf } from "../js/periods.js";
import * as log from "../js/records.js";
import { buildRoster, forScoring } from "../js/roster.js";
import { sampleFiles, sampleFinals } from "../js/sample.js";
import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";

const settings = (term, recordsDate, more) => ({ term, termStarts: "", termEnds: "", recordsDate, passingMark: 60, schoolDays: null, ...more });
const read = (files, s) => buildRoster([].concat(files).map((f) => (typeof f === "string" ? readTable("a.csv", f) : readTable(f.name, f.text))), s);
const score = (roster) => scoreAll(roster.students.map(forScoring), contextOf(roster.settings), RULESET);
const open = (records, roster) => (log.addPredictions(records, roster, score(roster)), roster);
const marks = (...rows) => `ID,Course,Score\n${rows.join("\n")}`;

test("final grades: recorded for students in the work file, once, and a correction replaces them", () => {
  const records = [];
  const fall = settings("Fall", "2026-11-02");
  open(records, read(marks("1,Art,50", "2,Art,90", "3,Art,90", "4,Art,70", "5,Art,70"), fall));
  const outcome = (id) => log.outcomeFor(records, id, "Fall");
  // 9 is not in the work file, and 4 has no final grade.
  const finals = read(marks("1,Art,55", "1,Math,80", "2,Art,85", "3,Art,59", "4,Art,", "9,Art,20"), fall);
  assert.equal(addFinals(records, finals, fall), 3);
  assert.deepEqual(["1", "2", "3", "4", "9"].map((id) => outcome(id)?.result ?? null), ["failed_any", "passed_all", "failed_any", null, null]);
  assert.deepEqual([outcome("1").coursesFailed, outcome("1").coursesTaken, outcome("1").source], [1, 2, "final grades"]);
  assert.equal(finalsOf(records, "Fall"), null, "3 of 5 students are not enough");
  const before = records.length;
  addFinals(records, finals, fall);
  assert.equal(records.length, before, "the same file adds nothing");
  addFinals(records, read(marks("3,Art,61", "4,Art,70"), fall), fall);
  assert.deepEqual([outcome("3").result, records.length], ["passed_all", before + 2]);
  assert.equal(records.find((r) => r.id === outcome("3").supersedes).result, "failed_any");
  assert.deepEqual(finalsOf(records, "Fall").students.map((s) => s.studentId).sort(), ["1", "2", "3", "4"]);
  // A result entered by hand has no grades, so it does not count as final grades.
  log.addOutcome(records, { studentId: "5", term: "Fall", termEnds: "", result: "left_school", coursesFailed: null, coursesTaken: null });
  assert.equal(finalsOf(records, "Fall").students.length, 4);
  const saved = log.toWorkFile({ roster: read(marks("1,Art,50"), fall), records, sample: false, perWeek: 10 });
  assert.deepEqual(log.fromWorkFile(saved).records, records);
});

test("looking back: each student's records from nearest the middle of the semester", () => {
  const records = [];
  const at = (date, days, ...rows) => open(records, read(marks(...rows), settings("Fall", date, { schoolDays: days, termEnds: "2027-01-15" })));
  at("2026-09-15", 15, "1,Art,90", "2,Art,90");
  at("2026-11-02", 47, "1,Art,50", "2,Art,80");
  at("2026-11-02", 47, "1,Art,55", "2,Art,80"); // a corrected file for the same day
  at("2026-12-14", 75, "1,Art,20", "2,Art,70", "3,Art,65");
  const sets = aroundMiddle(records, "Fall");
  assert.deepEqual(sets.map((s) => [s.context.recordsDate, s.students.map((x) => [x.studentId, x.courses[0].mark])]), [["2026-11-02", [["1", 55], ["2", 80]]], ["2026-12-14", [["3", 65]]]]);
  assert.ok(sets[0].context.termDays > 90 && sets[0].context.termDays < 100, "the length comes from the last day of the term");
  assert.deepEqual(termsIn([...records, ...records.map((r) => ({ ...r, term: "Spring", recordsDate: "2026-04-01" }))]), ["Spring", "Fall"]);
});

const SPRING = { settings: settings("Spring 2026", "2026-04-14"), seed: 777 };
const FALL = { settings: settings("Fall 2026", "2026-11-10"), seed: undefined };
const early = ({ settings: s, seed }) => read(sampleFiles({ earlier: true, count: 400, seed }), s);
const final = ({ settings: s, seed }) => read(sampleFinals(400, seed), s);

test("looking back: gives the same numbers as testing the same semester from files", () => {
  const records = [];
  const roster = open(records, early(FALL));
  addFinals(records, final(FALL), FALL.settings);
  const { result, settings: s, has, helped } = lookBack(records, "Fall 2026");
  assert.deepEqual(result, backtest(roster, score(roster), final(FALL)));
  assert.deepEqual([s.recordsDate, s.passingMark, has.attendance, helped], ["2026-11-10", 60, true, 0]);
  const help = (studentId, more) => log.addHelp(records, { studentId, term: "Fall 2026", startedOn: "2026-11-12", kind: "talked", status: "completed", note: "", ...more });
  help("S1001");
  help("S1002", { status: "planned" });
  help("S1003", { kind: "none" });
  help("S1004", { term: "Spring 2026" });
  assert.equal(lookBack(records, "Fall 2026").helped, 1, "only help that was given this term");
});

test("learning: two semesters in the work file are enough", () => {
  const records = [];
  for (const semester of [SPRING, FALL]) {
    open(records, early(semester));
    assert.equal(semestersIn(records).length, semester === SPRING ? 0 : 1);
    addFinals(records, final(semester), semester.settings);
  }
  const fromFiles = [SPRING, FALL].map((s) => pastSemester([setOf(early(s))], final(s)));
  assert.deepEqual(semestersIn(records), fromFiles);
  assert.equal(learnFrom(semestersIn(records)).used, true);
});

test("scoring: last semester's final grades count, not the last ones from before", () => {
  const records = [];
  open(records, read(marks("1,Art,70", "1,Math,75"), settings("Fall 2026", "2026-12-10")));
  const now = read(marks("1,Art,80", "1,Math,"), settings("Spring 2027", "2027-02-10"));
  assert.deepEqual(log.forThisTerm(now, records).students[0].prior.courses.map((c) => c.mark), [70, 75]);
  addFinals(records, read(marks("1,Art,52", "1,Math,78"), settings("Fall 2026", "2026-12-10")), settings("Fall 2026", "2026-12-10"));
  const { prior } = log.forThisTerm(now, records).students[0];
  assert.deepEqual([prior.failedClasses, prior.courses], [1, [{ name: "Art", mark: 52 }, { name: "Math", mark: 78 }]]);
});
