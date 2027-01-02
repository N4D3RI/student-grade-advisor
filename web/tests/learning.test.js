import assert from "node:assert/strict";
import { test } from "node:test";

import { backtest, backtestText } from "../js/backtest.js";
import { hasSemesters, readTable } from "../js/columns.js";
import { canTeach, expectedToFail, isUsed, learnFrom, pastSemester, setOf, withSemester } from "../js/learning.js";
import { contextOf } from "../js/periods.js";
import * as log from "../js/records.js";
import { buildRoster, forScoring } from "../js/roster.js";
import { sampleFiles, sampleFinals } from "../js/sample.js";
import { semesterOf } from "../js/schoolyear.js";
import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";

const settings = (recordsDate) => ({ term: "Past", termStarts: "", termEnds: "", recordsDate, passingMark: 60, schoolDays: null });
const SETTINGS = settings("2026-11-10");
const read = (files, date) => buildRoster(files.map((f) => readTable(f.name, f.text)), settings(date));
// A made-up semester at a school where grades go up by 3 points toward the end.
const early = (date, seed) => read(sampleFiles({ earlier: true, count: 400, seed }), date);
const semester = (date, seed) => pastSemester([setOf(early(date, seed))], read(sampleFinals(400, seed), date));
const [spring, fall] = [semester("2026-04-14", 777), semester("2026-11-10")];

test("learning: semesters are told apart by date, and a second test of one replaces the first", () => {
  assert.deepEqual(["2026-07-10", "2026-12-31", "2027-01-25", "2027-01-26", "2027-07-09"].map((d) => semesterOf(d)), ["Fall 2026", "Fall 2026", "Fall 2026", "Spring 2027", "Spring 2027"]);
  const both = withSemester(withSemester([], fall), spring);
  assert.deepEqual(both.map((s) => s.name), ["Spring 2026", "Fall 2026"]);
  const again = semester("2026-10-01");
  assert.deepEqual(withSemester(both, again).map((s) => s.recordsDate), ["2026-04-14", "2026-10-01"]);
});

test("learning: takes two semesters, learns from the older one, and is used when it did better on the newer one", () => {
  assert.equal(learnFrom([fall]), null);
  const learned = learnFrom([spring, fall]);
  assert.deepEqual([learned.from, learned.tested.name, learned.version], [["Spring 2026"], "Fall 2026", RULESET.version]);
  const { before, after, failed, better } = learned.tested;
  assert.ok(learned.higher > 0 && better && learned.used && isUsed(learned, SETTINGS));
  assert.ok(Math.abs(after.expected - failed) < Math.abs(before.expected - failed) / 2);
  assert.ok(after.f1 > before.f1);
  // Turned off, or learned with other rules, it is not used.
  assert.equal(isUsed({ ...learned, used: false }, SETTINGS), false);
  assert.equal(isUsed({ ...learned, version: "0" }, SETTINGS), false);
  assert.equal(isUsed(null, SETTINGS), false);
});

test("learning: is not used when the newer semester went another way", () => {
  // Fewer students did well at the end than before.
  const other = { ...fall, cases: fall.cases.map((c, i) => (i % 6 ? c : { ...c, failed: true })) };
  const learned = learnFrom([spring, other]);
  assert.deepEqual([learned.tested.better, learned.used, isUsed(learned, SETTINGS)], [false, false, false]);
});

test("learning: what was learned before is tried out on a new semester, never on one it knows", () => {
  const learned = learnFrom([spring, fall]);
  const next = semester("2027-04-14", 5);
  const tested = learnFrom([next], learned);
  assert.deepEqual([tested.from, tested.tested.name, tested.higher], [["Spring 2026"], "Spring 2027", learned.higher]);
  assert.equal(learnFrom([fall], learned), null);
  assert.equal(learnFrom([spring], learned), null);
  assert.equal(learnFrom([next], { ...learned, version: "0" }), null);
  assert.deepEqual(learnFrom([spring, fall, next], learned).from, ["Spring 2026", "Fall 2026"]);
});

test("learning: a semester with only a few failing students teaches nothing", () => {
  let kept = 0;
  const few = { ...spring, cases: spring.cases.filter((c) => !c.failed || kept++ < 9) };
  assert.deepEqual([canTeach(spring), canTeach(few), canTeach({ cases: [] })], [true, false, false]);
  assert.equal(learnFrom([few, fall]), null);
});

test("learning: keeps no names, IDs or grades of past students", () => {
  assert.deepEqual([...new Set(spring.cases.flatMap(Object.keys))], ["classes", "failed"]);
  assert.deepEqual([...new Set(spring.cases.flatMap((c) => c.classes.flatMap(Object.keys)))], ["weight", "most", "x"]);
  const roster = early("2026-11-10");
  const score = scoreAll(roster.students.map(forScoring), contextOf(roster.settings), RULESET);
  const text = backtestText(backtest(roster, score, read(sampleFinals(400), "2026-11-10")), roster.settings, roster.has, { learned: learnFrom([spring, fall]) });
  assert.match(text, /Learned from 1 earlier semester: higher 0\.\d+, sharper 1\.\d+, together 0\.\d+\. Tried out on 399 students of a later one, of whom \d+ failed a class: expected \d+ to fail without it and \d+ with it/);
});

test("learning: says how many students to expect to fail, and leaves the order alone", () => {
  const roster = early("2026-11-10");
  const learned = learnFrom([spring, fall]);
  assert.equal(expectedToFail(roster, learned), learned.tested.after.named);
  assert.equal(expectedToFail(roster, { higher: 0, sharper: 1, together: 1 }), learned.tested.before.named);
  // Someone without grades or a GPA is not counted either way.
  const partly = buildRoster([readTable("a.csv", "ID,Course,Score\n1,Art,20\n2,Art,\n3,Art,")], settings("2026-11-10"));
  assert.equal(expectedToFail(partly, learned), 1);
});

test("learning: stays in the work file, and a damaged one is refused", () => {
  const roster = buildRoster([readTable("a.csv", "ID,Course,Score\n1,Art,45")], settings("2026-11-10"));
  const learned = learnFrom([spring, fall]);
  const saved = log.toWorkFile({ roster, records: [], sample: false, perWeek: 10, learned });
  assert.deepEqual(log.fromWorkFile(saved).learned, learned);
  assert.equal(log.fromWorkFile(log.toWorkFile({ roster, records: [], sample: false, perWeek: 10 })).learned, null);
  const old = JSON.parse(saved);
  delete old.learned;
  assert.equal(log.fromWorkFile(JSON.stringify(old)).learned, null, "from before there was learning");
  for (const wrong of [7, {}, { ...learned, sharper: "1" }, { ...learned, from: "Fall" }, { ...learned, tested: { ...learned.tested, before: null } }, { ...learned, used: 1 }]) {
    assert.throws(() => log.fromWorkFile(JSON.stringify({ ...old, learned: wrong })), /damaged/, JSON.stringify(wrong));
  }
});

test("learning: one file can hold both semesters", () => {
  const has = (text) => hasSemesters(readTable("a.csv", text));
  assert.equal(has("ID,Course,Q1,Q2,S1,Q3,Q4,S2\n1,Art,70,72,71,80,82,81"), true);
  assert.equal(has("ID,Course,Q1,Q2,S1,Q3,Q4,S2\n1,Art,70,72,71,,,"), false);
  assert.equal(has("ID,Course,Store Code,Percent\n1,Art,Q1,70\n1,Art,S1,71\n1,Art,Q3,80\n1,Art,S2,81"), true);
  assert.equal(has("ID,Course,Score\n1,Art,70"), false);
});
