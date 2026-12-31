import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluate } from "./evaluate.js";
import { readMark } from "./facts.js";
import { RULESET } from "./rules.js";
import { scoreAll, validateRuleset } from "./score.js";

// Made-up cutoffs that exercise the engine. They are not recommendations.
const guess = { kind: "guess", note: "test only" };
const rule = (id, strength, required, fact, op, value) =>
  ({ id, code: id, strength, required, basis: guess, when: [{ fact, op, value }] });
const RULES = {
  id: "test-rules", version: "0", status: "trial", target: "test_target",
  settings: { lowMargin: 10, minMarkedShare: 1 },
  rules: [
    rule("failing", "strong", true, "courses_failing", "at_least", 1),
    rule("two_low", "some", false, "courses_low", "at_least", 2),
    rule("absent", "some", true, "absence_rate", "at_least", 0.1),
    { ...rule("prior", "some", false, "prior_gpa", "below", 2),
      when: [{ fact: "prior_gpa", op: "below", value: 2 },
        { fact: "prior_attendance_rate", op: "below", value: 0.95 }] },
  ],
};
const CONTEXT = { recordsDate: "2026-10-15", schoolDaysElapsed: 30, passingPercent: 60 };

const course = (mark, name = "Course") => ({ name, mark });
const student = (over = {}) => ({
  studentId: "s1", gradeLevel: 9, daysEnrolled: 30, daysAbsent: 0,
  courses: [course(85), course(90)], prior: { gpa: 3, attendanceRate: 0.98 }, ...over,
});
const one = (over, context = CONTEXT, rules = RULES) =>
  scoreAll([student(over)], context, rules).results[0];
const codes = (result) => result.reasons.map((reason) => reason.code);

test("a complete record with nothing wrong shows no signs", () => {
  const result = one();
  assert.equal(result.level, "no_signs");
  assert.equal(result.flagged, false);
  assert.equal(result.order, null);
  assert.equal(result.risk, null);
  assert.deepEqual(result.missing, []);
});

test("cutoffs are exact at the edge", () => {
  assert.deepEqual(codes(one({ daysAbsent: 3 })), ["absent"]);
  assert.deepEqual(codes(one({ daysAbsent: 2 })), []);
  assert.equal(readMark(60, 60, 10), "low");
  assert.equal(readMark(59.9, 60, 10), "failing");
  assert.equal(readMark(70, 60, 10), "fine");
});

test("marks are read as percents or letters, and anything else is unknown", () => {
  for (const [raw, expected] of [
    ["85%", "fine"], [" 59 ", "failing"], [0, "failing"], ["F", "failing"], ["E", "failing"], ["d+", "low"],
    ["B-", "fine"], [105, "fine"], ["", null], [null, null], ["Inc", null], ["-5", null],
    [450, null], ["85 pts", null], [NaN, null],
  ]) assert.equal(readMark(raw, 60, 10), expected, String(raw));
  assert.equal(readMark(85, null, 10), null, "no passing mark given");
  assert.equal(readMark("F", null, 10), "failing", "letters need no passing mark");
});

test("a missing mark is never counted as passing", () => {
  const result = one({ courses: [course(85), course(null, "Math")] });
  assert.equal(result.level, "not_enough_data");
  assert.equal(result.score, null);
  assert.deepEqual(result.missing, [{ field: "mark", course: "Math", reason: "not_given" }]);
});

test("a sign that is already certain counts despite missing data", () => {
  const result = one({ courses: [course(40), course(null)], daysAbsent: null });
  assert.equal(result.level, "strong_signs");
  assert.deepEqual(result.reasons[0].values, { courses: [{ name: "Course", mark: 40 }], graded: 1 });
  assert.equal(result.missing.length, 2);
});

test("missing optional data does not block a no signs result", () => {
  const result = one({ prior: null });
  assert.equal(result.level, "no_signs");
  assert.equal(result.missing.length, 2);
});

test("every condition of a rule must hold", () => {
  assert.deepEqual(codes(one({ prior: { gpa: 1.5, attendanceRate: 0.9 } })), ["prior"]);
  assert.deepEqual(codes(one({ prior: { gpa: 1.5, attendanceRate: 0.99 } })), []);
  assert.deepEqual(codes(one({ prior: { gpa: 1.5, attendanceRate: null } })), []);
});

test("impossible attendance is reported, not scored", () => {
  for (const over of [
    { daysAbsent: 31 }, { daysAbsent: -1 }, { daysAbsent: " " }, { daysAbsent: "a few" },
    { daysEnrolled: 0 }, { daysEnrolled: "x" },
  ]) assert.equal(one(over).level, "not_enough_data", JSON.stringify(over));
  assert.equal(one({ daysAbsent: 31 }).missing[0].reason, "more_than_enrolled");
});

test("an attendance percent works when there are no day counts", () => {
  const absent = (over) => codes(one({ daysAbsent: null, daysEnrolled: null, ...over }));
  assert.deepEqual(absent({ attendanceRate: 0.9 }), ["absent"], "90% is exactly 10% missed");
  assert.deepEqual(absent({ attendanceRate: 0.91 }), []);
  assert.equal(one({ daysAbsent: null, attendanceRate: 90 }).missing[0].reason, "not_usable");
  assert.deepEqual(codes(one({ daysAbsent: 0, attendanceRate: 0.5 })), [], "counts win");
  assert.deepEqual(one({ daysAbsent: 3, daysEnrolled: null }).reasons[0].values,
    { rate: 0.1, daysAbsent: 3, daysEnrolled: 30 }, "falls back to days elapsed");
});

test("a few blank marks can be tolerated when the rule set says so", () => {
  const rules = { ...RULES, settings: { lowMargin: 10, minMarkedShare: 0.75 } };
  const marks = (...list) => one({ courses: list.map((mark) => course(mark)) }, CONTEXT, rules);
  assert.equal(marks(90, 90, 90, null).level, "no_signs");
  assert.equal(marks(90, 90, 90, null).missing.length, 1, "the blank is still reported");
  assert.equal(marks(90, 90, null, null).level, "not_enough_data");
});

test("rules can be limited to part of the term", () => {
  const rules = structuredClone(RULES);
  rules.rules = [{ ...rules.rules[2], fromDay: 20, toDay: 40 }];
  const at = (day) => one({ daysAbsent: 9 }, { ...CONTEXT, schoolDaysElapsed: day }, rules).level;
  assert.equal(at(30), "some_signs");
  assert.equal(at(10), "not_enough_data", "nothing could be checked yet");
  assert.equal(at(null), "not_enough_data");
});

test("order ranks flagged students, ties share a rank, and input order is kept", () => {
  const { results, scorer, target } = scoreAll([
    student({ studentId: "fine" }),
    student({ studentId: "absent", daysAbsent: 6 }),
    student({ studentId: "both", daysAbsent: 6, courses: [course(30)] }),
    student({ studentId: "tieA", courses: [course(30)] }),
    student({ studentId: "tieB", courses: [course(30)] }),
  ], CONTEXT, RULES);
  assert.deepEqual(results.map((r) => [r.studentId, r.order]),
    [["fine", null], ["absent", 4], ["both", 1], ["tieA", 2], ["tieB", 2]]);
  assert.deepEqual(scorer, { id: "test-rules", version: "0", status: "trial" });
  assert.equal(target, "test_target");
  assert.deepEqual(scoreAll([], CONTEXT, RULES).rules, RULES);
});

test("inputs are not changed, and repeated or absent ids are refused", () => {
  const input = [student()];
  const before = structuredClone(input);
  scoreAll(input, CONTEXT, RULES);
  assert.deepEqual(input, before);
  assert.throws(() => scoreAll([student(), student()], CONTEXT, RULES), /more than once/);
  assert.throws(() => scoreAll([student({ studentId: "" })], CONTEXT, RULES), /needs a studentId/);
});

test("a malformed rule set is refused", () => {
  const broken = [
    (r) => { r.rules[0].when[0].fact = "absense_rate"; },
    (r) => { r.rules[0].when[0].op = "toString"; },
    (r) => { r.rules[0].when[0].value = "1"; },
    (r) => { r.rules[1].id = "failing"; },
    (r) => { delete r.rules[0].basis; },
    (r) => { delete r.rules[0].required; },
    (r) => { r.rules[0].grades = ["9"]; },
    (r) => { delete r.settings; },
    (r) => { r.rules = []; },
    (r) => { r.status = "live"; },
  ];
  for (const change of broken) {
    const rules = structuredClone(RULES);
    change(rules);
    assert.throws(() => validateRuleset(rules), /Rule set/, String(change));
  }
});

test("evaluation matches a hand count", () => {
  const rows = (n, flagged, struggled, helped, level = "no_signs") =>
    Array.from({ length: n }, () => ({ flagged, struggled, helped, level }));
  const report = evaluate([
    ...rows(3, true, true, false), ...rows(1, true, false, false), ...rows(4, true, false, true),
    ...rows(1, false, true, false, "not_enough_data"), ...rows(10, false, false, null),
    ...rows(2, true, null, true),
  ]);
  assert.equal(report.all.falseAlarms, 1);
  assert.equal(report.all.unclear, 4, "helped, then passed");
  assert.equal(report.all.precision.low.value, 3 / 8);
  assert.equal(report.all.precision.high.value, 7 / 8);
  assert.equal(report.all.recall.value, 3 / 4);
  assert.equal(report.all.f1.low, 6 / 12);
  assert.equal(report.all.f1.high, 14 / 16);
  assert.equal(report.all.baseRate.value, 4 / 19);
  assert.deepEqual(report.notHelped.precision.low, report.notHelped.precision.high);
  assert.equal(report.notHelped.precision.low.value, 3 / 4);
  const passed = { flagged: true, struggled: false };
  assert.equal(evaluate([{ ...passed, helped: null }]).all.unclear, 1, "unknown help is unclear");
  assert.equal(report.outcomeUnknown, 2);
  assert.equal(report.helpUnknown, 10);
  assert.equal(report.missedForLackOfData, 1);
  assert.deepEqual(Object.keys(report.byGrade), ["unknown"]);
  const row = (gradeLevel, flagged) => ({ gradeLevel, flagged, struggled: true, helped: false });
  const { byGrade } = evaluate([row(9, true), row(12, false)]);
  assert.deepEqual([byGrade[9].recall.value, byGrade[12].recall.value], [1, 0]);
  // Wilson interval for 3 of 4, from the closed form.
  assert.ok(Math.abs(report.all.recall.low - 0.3006) < 1e-3);
  assert.ok(Math.abs(report.all.recall.high - 0.9544) < 1e-3);
});

test("evaluation with nothing to measure returns null, not zero", () => {
  const { all } = evaluate([]);
  assert.equal(all.precision.low.value, null);
  assert.equal(all.f1.low, null);
  assert.throws(() => evaluate([{ struggled: true }]), /flagged/);
});

// The rules that ship.
const real = (over, day = 45) =>
  one({ daysEnrolled: day, ...over }, { ...CONTEXT, schoolDaysElapsed: day }, RULESET);
const strengths = (result) => result.reasons.map((r) => `${r.code}:${r.strength}`);

test("shipped rules: marks", () => {
  assert.deepEqual(strengths(real({ courses: [course("F"), course("A")] })), ["failing_courses:strong"]);
  assert.deepEqual(strengths(real({ courses: [course("D"), course("A")] })), []);
  assert.deepEqual(strengths(real({ courses: [course("D"), course(65)] })), ["close_to_failing:some"]);
});

test("shipped rules: absences through the term", () => {
  const missed = (daysAbsent, day, gradeLevel = 9) => strengths(real({ daysAbsent, gradeLevel }, day));
  assert.deepEqual(missed(1, 5), [], "one day in week one is not a pattern");
  assert.deepEqual(missed(2, 20), ["missed_days:some"]);
  assert.deepEqual(missed(3, 30), ["missed_days:some"]);
  assert.deepEqual(missed(4, 30), ["missed_days:strong"]);
  assert.deepEqual(missed(4, 60), []);
  assert.deepEqual(missed(6, 60), ["missed_days:strong"]);
  assert.deepEqual(missed(6, 60, 12), ["missed_days:some"], "seniors rank lower at 10%");
  assert.deepEqual(missed(12, 60, 12), ["missed_days:strong"]);
  assert.deepEqual(missed(6, 60, null), ["missed_days:some"], "an unknown grade still shows");
});

test("shipped rules: last year counts only until this year's marks settle", () => {
  const prior = { gpa: 1.9, attendanceRate: 0.94 };
  assert.deepEqual(strengths(real({ prior }, 20)), ["low_start:some"]);
  assert.deepEqual(strengths(real({ prior }, 60)), []);
  assert.deepEqual(strengths(real({ prior: { gpa: 2, attendanceRate: 0.94 } }, 20)), []);
});

test("shipped rules: a file with only this term's basics is enough", () => {
  assert.equal(real({ prior: null, gradeLevel: null }).level, "no_signs");
  assert.equal(RULESET.status, "trial");
});
