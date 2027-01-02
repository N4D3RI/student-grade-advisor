import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluate } from "./evaluate.js";
import { markMargin, neededToPass, readMark, semesterMark } from "./facts.js";
import { RULESET } from "./rules.js";
import { scoreAll, validateRuleset } from "./score.js";

// Made-up cutoffs that exercise the engine. They are not recommendations.
const guess = { kind: "guess", note: "test only" };
const rule = (id, strength, required, fact, op, value, list = "grades") =>
  ({ id, code: id, list, strength, required, basis: guess, when: [{ fact, op, value }] });
const RULES = {
  id: "test-rules", version: "0", status: "trial", target: "test_target",
  settings: { ...RULESET.settings, minMarkedShare: 1 },
  rules: [
    rule("failing", "strong", true, "courses_failing", "at_least", 1),
    rule("two_low", "some", false, "courses_low", "at_least", 2),
    rule("absent", "some", true, "absence_rate", "at_least", 0.1, "attendance"),
    { ...rule("prior", "some", false, "prior_gpa", "below", 2),
      when: [{ fact: "prior_gpa", op: "below", value: 2 },
        { fact: "prior_attendance_rate", op: "below", value: 0.95 }] },
  ],
};
const CONTEXT = { recordsDate: "2026-10-15", schoolDaysElapsed: 30, termDays: 90, passingPercent: 60, listLength: 25 };

const course = (mark, name = "Course") => ({ name, mark });
const student = (over = {}) => ({
  studentId: "s1", gradeLevel: 9, daysEnrolled: 30, daysAbsent: 0,
  courses: [course(85), course(90)], prior: { gpa: 3, attendanceRate: 0.98, failedClasses: 0 }, ...over,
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
  assert.deepEqual(codes(one({ courses: [course(60), course(90)] }, CONTEXT, RULESET)), ["close_to_failing"]);
  assert.deepEqual(codes(one({ courses: [course(59.9), course(90)] }, CONTEXT, RULESET)), ["failing_courses"]);
  assert.deepEqual(codes(one({ courses: [course(63), course(90)] }, CONTEXT, RULESET)), []);
});

test("marks are read as percents or letters, and anything else is unknown", () => {
  const margin = (raw) => markMargin(raw, 60)?.margin ?? null;
  for (const [raw, expected] of [
    ["85%", 25], [" 59 ", -1], [0, -60], ["F", -10], ["E", -10], ["d", 5], ["D-", 2], ["B-", 22],
    [105, 45], ["", null], [null, null], ["Inc", null], ["-5", null], [450, null],
    ["85 pts", null], [NaN, null],
  ]) assert.equal(margin(raw), expected, String(raw));
  assert.equal(markMargin(85, null), null, "no passing mark given");
  assert.equal(markMargin("F", null).margin, -10, "letters need no passing mark");
  assert.deepEqual([59.9, 60, 69.9, 70, "D+", "F", ""].map((raw) => readMark(raw, 60, 10)),
    ["failing", "low", "low", "fine", "low", "failing", null]);
});

test("what it takes to pass", () => {
  assert.equal(neededToPass(57, 60, 45, 90), 63);
  assert.equal(neededToPass(20, 60, 45, 90), 100);
  assert.equal(neededToPass(19, 60, 45, 90), 101, "out of reach");
  assert.equal(neededToPass(50, 60, 60, 90), 80);
  assert.equal(neededToPass(61, 60, 45, 90), 59, "already passing: what keeps it");
  assert.equal(neededToPass(null, 60, 45, 90), null, "a letter hides the percent");
  assert.equal(neededToPass(57, 60, 90, 90), null, "no work left");
  assert.equal(neededToPass(57, 60, null, 90), null);
  // The definition: that average on the rest really does reach the passing mark.
  for (const mark of [12, 37.5, 48, 59.9]) for (const day of [7, 30, 61]) {
    const end = (n) => (mark * day + n * (90 - day)) / 90;
    const needed = neededToPass(mark, 60, day, 90);
    assert.ok(end(needed) >= 60 - 1e-9 && end(needed - 1) < 60);
  }
});

test("a missing mark is never counted as passing", () => {
  const result = one({ courses: [course(85), course(null, "Math")] });
  assert.equal(result.level, "not_enough_data");
    assert.deepEqual(result.missing, [{ field: "mark", course: "Math", reason: "not_given" }]);
});

test("a sign that is already certain counts despite missing data", () => {
  const result = one({ courses: [course(40), course(null)], daysAbsent: null });
  assert.equal(result.level, "strong_signs");
  assert.deepEqual(result.reasons[0].values, { courses: [{ name: "Course", mark: 40, needed: 70 }], graded: 1 });
  assert.equal(result.missing.length, 2);
});

test("missing optional data does not block a no signs result", () => {
  const result = one({ prior: null });
  assert.equal(result.level, "no_signs");
  assert.equal(result.missing.length, 3);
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
  const rules = { ...RULES, settings: RULESET.settings };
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

const both = (students, context = {}, rules = RULESET) =>
  scoreAll(students.map((over, i) => student({ studentId: `s${i}`, ...over })), { ...CONTEXT, ...context }, rules);
const orders = (students, context) => both(students, context).results.map((r) => r.order);

test("those a check-in can help the most come first, ties share a place, and input order is kept", () => {
  const { results, scorer, target } = scoreAll([
    student({ studentId: "fine" }),
    student({ studentId: "absent", daysAbsent: 6 }),
    student({ studentId: "both", daysAbsent: 6, courses: [course(30)] }),
    student({ studentId: "tieA", courses: [course(50)] }),
    student({ studentId: "tieB", courses: [course(50)] }),
  ], CONTEXT, RULES);
  assert.deepEqual(results.map((r) => [r.studentId, r.order]),
    [["fine", null], ["absent", null], ["both", 3], ["tieA", 1], ["tieB", 1]]);
  assert.deepEqual(scorer, { id: "test-rules", version: "0", status: "trial" });
  assert.equal(target, "test_target");
  assert.deepEqual(scoreAll([], CONTEXT, RULES).rules, RULES);
});

test("failing many classes outranks failing one, whatever the absences", () => {
  const six = [35, 42, 50, 47, 51, 39].map((mark) => course(mark));
  const one59 = [59, 80, 85, 90, 88, 79].map((mark) => course(mark));
  assert.deepEqual(orders([{ courses: one59, daysAbsent: 5 }, { courses: six, daysAbsent: 3 }]), [2, 1]);
});

test("the same mark is more urgent with less time to fix it, and close calls less so", () => {
  const score = (mark, day) =>
    one({ courses: [course(mark)], daysEnrolled: day }, { ...CONTEXT, schoolDaysElapsed: day }, RULESET).score;
  assert.ok(score(50, 80) > score(50, 20));
  assert.ok(score(68, 80) < score(68, 20));
});

test("a worse record never lowers urgency", () => {
  const score = (over) => one({ courses: [course(66), course(74)], gradeLevel: null, ...over }, CONTEXT, RULESET).score;
  let last = 0;
  for (let mark = 100; mark >= 0; mark -= 5) {
    const now = score({ courses: [course(mark), course(74)] });
    assert.ok(now >= last, `mark ${mark}`);
    last = now;
  }
  last = 0;
  for (let daysAbsent = 0; daysAbsent <= 30; daysAbsent++) {
    const now = score({ daysAbsent });
    assert.ok(now >= last, `${daysAbsent} days absent`);
    last = now;
  }
  assert.ok(score({ prior: { failedClasses: 1 } }) > score({ prior: { failedClasses: 0 } }));
  assert.equal(score({ prior: null }), score({ prior: { failedClasses: 0 } }), "unknown adds nothing");
  assert.ok(score({ prior: { gpa: 1.5 } }) > score({ prior: { gpa: 1.6 } }));
  const past = (more) => score({ prior: { gpa: 3, ...more } });
  assert.ok(past({ failedEarlier: 1 }) > past({ failedEarlier: 0 }));
  assert.ok(past({ attendanceRate: 0.8 }) > past({ attendanceRate: 0.9 }));
  for (const same of [{ failedEarlier: 0 }, { attendanceRate: 0.95 }, { attendanceRate: null }]) assert.equal(past(same), past({}), "unknown adds nothing");
  assert.equal(score({ prior: null }), score({ prior: { gpa: 1.5 } }), "70 on average, and a GPA of 1.5, say the same");
});

test("a worse record never lowers urgency, for any mix of marks, day, absences and history", () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 16807) % 2147483647) % n;
  for (let i = 0; i < 4000; i++) {
    // From 20 up, so that no mark is waiting to be checked.
    const marks = Array.from({ length: 1 + random(8) }, () => 20 + random(81));
    const day = 1 + random(89);
    // Some classes have no mark yet, and some were not taken last semester.
    for (let blanks = random(4) === 0 ? 1 + random(marks.length) : 0; blanks > 0; blanks--) marks[random(marks.length)] = null;
    const last = marks.map(() => (random(3) === 0 ? null : random(101)));
    // In half of them marks started over, and for some classes the marks before that are known.
    const earlier = marks.map(() => (random(2) ? 20 + random(81) : null));
    const periodDays = random(2) ? 1 + random(day) : null;
    const record = {
      marks, earlier, last, absent: random(day), gpa: random(2) ? random(40) / 10 : null, failedClasses: random(2) ? random(4) : null,
      attendanceRate: random(2) ? random(101) / 100 : null, failedEarlier: random(2) ? random(8) : null,
    };
    const gradeLevel = [null, 9, 10, 11, 12][random(5)];
    const named = (list) => list.map((mark, k) => course(mark, `Class ${k}`));
    // Some others on the roster, who may have failed the same classes last semester.
    const others = Array.from({ length: random(6) }, (_, k) => student({ studentId: `other ${k}`, prior: { courses: named(marks.map(() => 30 + random(71))) } }));
    const score = ({ marks, earlier, last, absent, gpa, failedClasses, attendanceRate, failedEarlier }) => scoreAll([student({
      gradeLevel,
      courses: named(marks).map((c, k) => (periodDays && earlier[k] !== null ? { ...c, earlier: [earlier[k]] } : c)),
      daysAbsent: absent, daysEnrolled: day, prior: { gpa, failedClasses, attendanceRate, failedEarlier, courses: named(last) },
    }), ...others], { ...CONTEXT, schoolDaysElapsed: day, periodDays }, RULESET).results[0].score;
    const before = score(record);
    const which = random(marks.length);
    const lower = (list, least) => list.map((mark, k) => (k === which && mark !== null ? least + random(mark - least + 1) : mark));
    for (const worse of [
      { marks: lower(marks, 20) }, { earlier: lower(earlier, 20) }, { last: lower(last, 0) }, { absent: record.absent + 1 },
      record.gpa !== null && { gpa: Math.max(0, record.gpa - 0.5) }, record.failedClasses !== null && { failedClasses: record.failedClasses + 1 },
      record.attendanceRate !== null && { attendanceRate: Math.max(0, record.attendanceRate - 0.1) }, record.failedEarlier !== null && { failedEarlier: record.failedEarlier + 1 },
    ]) assert.ok(score({ ...record, ...worse }) >= before, JSON.stringify([record, day, periodDays, worse]));
  }
});

test("urgency matches a hand count", () => {
  const at = (courses, over = {}, day = 45) =>
    one({ courses, daysEnrolled: day, prior: null, gradeLevel: null, ...over }, { ...CONTEXT, schoolDaysElapsed: day }, RULESET).score;
  const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-4, `${value} is not ${expected}`);
  // At the passing mark the chance of failing is half of 98%.
  near(at([course(60)]), -Math.log(1 - 0.49));
  near(at([course(60), course(60)]), -2 * Math.log(1 - 0.49));
  // Midterm: a pull of 0.5 / (1 + 0.5 / 0.3) = 0.1875 toward the average of 70, and 7.5 points of movement.
  const chance = (expected) => 0.98 / (1 + Math.exp((1.7 * expected) / 7.5));
  near(at([course(50), course(90)]), -Math.log(1 - chance(-10 + 0.1875 * 20)) - Math.log(1 - chance(30 - 0.1875 * 20)));
  // A GPA of 3.0 stands for 85, or 25 above passing, and is 40% of the usual level. One failed class takes off 5.
  near(at([course(60)], { prior: { gpa: 3, failedClasses: 1 } }), -Math.log(1 - chance(0.1875 * (0.4 * 25 - 5))));
  // Missing a quarter of 45 days takes 40 * 0.2 off the usual level, times 45 / 65 for how many days that rests on.
  const absent = (40 * 0.2 * 45) / 65;
  near(at([course(60)], { daysAbsent: 11.25 }), -Math.log(1 - chance(0.1875 * -absent)));
  // Last semester's average of 70 stands in for the GPA. The class itself had 80, which is half of what is usual there.
  const last = (...marks) => ({ prior: { courses: marks.map((mark, k) => course(mark, k === 0 ? "Course" : "Another")) } });
  near(at([course(60)], last(80, 60)), -Math.log(1 - chance(0.1875 * (0.4 * 10 + 20) / 2)));
  // A class failed then also takes 5 off, once: usual is 0.4 * -10 - 5, and the class's own mark was -10.
  near(at([course(60)], last(50)), -Math.log(1 - chance(0.1875 * (-9 - 10) / 2)));
  // A class with no mark yet stands at the usual level, and counts for as much as the pull.
  near(at([course(64), course(null)]), -Math.log(1 - chance(4)) - 0.1875 * Math.log(1 - chance(4)));
  // With no marks at all, a GPA of 2.0 (75, or 15 above passing) is all there is.
  near(at([course(null)], { prior: { gpa: 2 } }), -0.1875 * Math.log(1 - chance(15)));
  // Last semester's average of 65 then counts for as much as the GPA, unless the class has its own mark from then.
  const both = (...marks) => ({ prior: { gpa: 2, ...last(...marks).prior } });
  near(at([course(null, "New")], both(80, 50)), -0.1875 * Math.log(1 - chance((15 + 5) / 2 - 5)));
  near(at([course(null)], both(80, 50)), -0.1875 * Math.log(1 - chance((15 - 5 + 20) / 2)));
  // Once there is a mark, the GPA alone does as well.
  near(at([course(60, "New")], both(80, 50)), at([course(60, "New")], { prior: { gpa: 2, failedClasses: 1 } }));
  // Several classes without a mark count for the square root of how many there are.
  const blank = (n, ...marked) => at([...marked, ...Array.from({ length: n }, (_, k) => course(null, `New ${k}`))], { prior: { gpa: 2 } });
  for (const [n, counted] of [[1, 1], [2, Math.SQRT2], [4, 2], [9, 3]]) near(blank(n), -counted * 0.1875 * Math.log(1 - chance(15)));
  // Three marks of 75 leave the usual level where it was, and each of them counts in full.
  near(blank(4, course(75), course(75), course(75)), -(3 + 2 * 0.1875) * Math.log(1 - chance(15)));
  // What the past says moves by 2 points for each grade level from the middle of 9 to 12,
  const past = (over, more) => at([course(null)], { daysAbsent: null, ...over, prior: { gpa: 2, ...more } });
  for (const [gradeLevel, points] of [[9, -3], [10, -1], [11, 1], [12, 3], [8, 0], [null, 0]]) near(past({ gradeLevel }), -0.1875 * Math.log(1 - chance(15 + points)));
  // by 20 times last year's absences above 5%, counted up to 40%,
  for (const [attendanceRate, points] of [[1, 0], [0.95, 0], [0.85, 2], [0.6, 7], [0, 7]]) near(past({}, { attendanceRate }), -0.1875 * Math.log(1 - chance(15 - points)));
  // and by 1 for each class failed before last semester, at most 4. Together they add up.
  for (const [failedEarlier, points] of [[0, 0], [3, 3], [4, 4], [9, 4]]) near(past({}, { failedEarlier }), -0.1875 * Math.log(1 - chance(15 - points)));
  near(past({ gradeLevel: 9 }, { attendanceRate: 0.85, failedEarlier: 3 }), -0.1875 * Math.log(1 - chance(15 - 3 - 2 - 3)));
  // A GPA from middle school counts 3 points lower, and so do marks from there.
  near(past({ gradeLevel: 9 }, { fromMiddleSchool: true }), -0.1875 * Math.log(1 - chance(15 - 3 - 3)));
  near(at([course(null, "New")], { prior: { ...last(80, 60).prior, fromMiddleSchool: true } }), -0.1875 * Math.log(1 - chance(10 - 3)));
  // This semester's absences take all of it off a class without a mark, and no more than half of the days count.
  near(past({ daysAbsent: 11.25 }), -0.1875 * Math.log(1 - chance(15 - absent)));
  for (const daysAbsent of [22.5, 30, 45]) near(past({ daysAbsent }), -0.1875 * Math.log(1 - chance(15 - (40 * 0.45 * 45) / 65)));
  // Last year's count for less with every day known this year, here 20 / 65.
  near(past({ daysAbsent: 0 }, { attendanceRate: 0.85 }), -0.1875 * Math.log(1 - chance(15 - (2 * 20) / 65)));
  // A percent of days present does the same. Half a semester is assumed when nobody says how many days it rests on.
  near(past({ attendanceRate: 0.75 }), past({ daysAbsent: 11.25 }));
  const undated = scoreAll([{ studentId: "x", gradeLevel: null, courses: [course(null)], attendanceRate: 0.75, prior: { gpa: 2 } }], { passingPercent: 60 }, RULESET);
  near(undated.results[0].score, past({ daysAbsent: 11.25 }));
  // Once there are marks they count for as little as the past does, and without a past for nothing.
  near(at([course(60)], { gradeLevel: 9, prior: { gpa: 3, failedEarlier: 2 } }), -Math.log(1 - chance(0.1875 * 0.4 * (25 - 3 - 2))));
  near(at([course(60)], { gradeLevel: 9, prior: { failedEarlier: 2 } }), -Math.log(1 - 0.49));
});

test("a class that many failed last semester is taken to be harder, until there is a mark", () => {
  // 40 others. 15 of 20 failed Biology and 1 of 20 Art. Everyone had English too, and 4 of 40 failed that: 20 of 80 marks in all.
  const others = Array.from({ length: 40 }, (_, k) => student({
    studentId: `other ${k}`, prior: { courses: [k < 20 ? course(k < 15 ? 50 : 75, "Biology A") : course(k < 21 ? 50 : 75, "Art"), course(k % 10 === 0 ? 50 : 75, "English 9")] },
  }));
  const score = (courses, prior = { gpa: 2 }, roster = others) =>
    scoreAll([student({ courses, prior, gradeLevel: null }), ...roster], { ...CONTEXT, schoolDaysElapsed: 0 }, RULESET).results[0].score;
  // On the first day a mark can still move 12 points. 15 failed where 20 * 20 / 80 = 5 would have been usual.
  const chance = (expected) => 0.98 / (1 + Math.exp((1.7 * expected) / 12));
  const hard = score([course(null, "Biology B")]);
  assert.ok(Math.abs(hard + Math.log(1 - chance(15 - 8 * Math.log((15 + 2) / (5 + 2))))) < 1e-4);
  // An easy class and one that nobody knows are both taken to be like the others.
  const unknown = score([course(null, "Drama")]);
  assert.ok(hard > unknown);
  assert.equal(score([course(null, "Art")]), unknown);
  assert.equal(score([course(null, "")]), unknown);
  assert.equal(score([course(null, "Biology B")], { gpa: 2 }, []), unknown, "no one to compare with");
  // A failing mark of the student's own never makes the other classes look easier than before.
  const own = (mark) => score([course(null, "Biology B")], { gpa: 2, failedClasses: 1, courses: [course(mark, "Band")] });
  assert.ok(own(59.9) > own(60));
  // A mark in the class says more, and so does the student's own mark from last semester.
  assert.equal(score([course(70, "Biology B")]), score([course(70, "Drama")]));
  const before = (name) => ({ gpa: 2, courses: [course(75, name)] });
  assert.equal(score([course(null, "Biology B")], before("Biology A")), score([course(null, "Drama")], before("Drama")));
});

test("last semester's marks are matched by class, and stand in for what was not given", () => {
  const score = (name, last, prior = {}) =>
    one({ courses: [course(60, name), course(75, "Art")], prior: { courses: last, ...prior } }, CONTEXT, RULESET);
  const urgency = (...args) => score(...args).score;
  // The same average last semester, with the low mark in this class or in another one.
  const matches = (now, then) => urgency(now, [course(50, then), course(90, "Band")]) > urgency(now, [course(90, then), course(50, "Band")]);
  for (const [now, then] of [
    ["Algebra 1", "ALGEBRA 1 "], ["Algebra 1B", "Algebra 1A"], ["English 9 S2", "English 9 Sem 1"],
    ["Biology B", "Biology A"], ["U.S. History", "U S History"], ["数学", "数学"], ["Español 1", "español 1"],
  ]) assert.ok(matches(now, then), `${now} and ${then}`);
  for (const [now, then] of [["Algebra 2", "Algebra 1"], ["English 10", "English 9"], ["数学", "物理"], ["", ""]]) assert.ok(!matches(now, then), `${now} and ${then}`);

  // Classes failed are counted from the marks, unless a number was given.
  const failed = score("Biology", [course(40, "Biology"), course("F", "Civics"), course(80, "Band")]);
  const reason = ({ reasons }) => reasons.find((r) => r.code === "failed_last_term")?.values;
  assert.deepEqual(reason(failed), { failedClasses: 2, classes: [course(40, "Biology"), course("F", "Civics")] });
  assert.deepEqual(reason(score("Biology", [course(40, "Biology")], { failedClasses: 3 })), { failedClasses: 3 });
  assert.equal(reason(score("Biology", [course(40, "Biology")], { failedClasses: 0 })), undefined);
  assert.equal(urgency("Biology", []), urgency("Biology", null), "nothing given adds nothing");
  assert.equal(urgency("Biology", [course(null, "Biology"), course("Inc", "Civics")]), urgency("Biology", null), "nor do blanks");
  assert.deepEqual(failed.missing, score("Biology", null).missing, "optional, so never reported as missing");
});

test("a class with no mark yet counts for less as the semester goes on", () => {
  const added = (day, prior) => {
    const at = (...courses) => one({ courses, daysEnrolled: day, prior }, { ...CONTEXT, schoolDaysElapsed: day }, RULESET).score;
    return at(course(65), course(null)) - at(course(65));
  };
  assert.ok(added(5, null) > added(30, null) && added(30, null) > added(60, null) && added(60, null) > 0);
  assert.equal(added(90, null), 0);
  assert.ok(added(5, { gpa: 1.5 }) > added(5, { gpa: 3.5 }), "at the student's usual level");
  const none = (prior) => one({ courses: [course(null), course("")], prior }, CONTEXT, RULESET);
  assert.equal(none(null).score, null, "nothing to go on");
  assert.ok(none({ gpa: 1.5 }).score > none({ gpa: 3.5 }).score);
  assert.equal(none({ gpa: 2.5 }).level, "not_enough_data", "history alone does not rule anything out");
});

test("a student whose classes are not in the files is taken to have the usual number", () => {
  const listed = (courses, prior) => one({ courses, prior }, { ...CONTEXT, schoolDaysElapsed: 1 }, RULESET);
  const six = Array.from({ length: 6 }, (_, i) => course(null, `Class ${i}`));
  for (const prior of [{ gpa: 1.5 }, { gpa: 3.5, attendanceRate: 0.8 }, { courses: [course("D"), course("B", "Art")] }]) {
    const [none, all] = [listed([], prior), listed(six, prior)];
    assert.ok(none.score > 0);
    assert.deepEqual([none.score, none.reach, none.beyond], [all.score, all.reach, all.beyond]);
  }
  assert.ok(listed([], { gpa: 1.2 }).score > listed([], { gpa: 1.8 }).score, "a list by GPA alone has an order");
  assert.equal(listed([], null).score, null, "nothing to go on");
  assert.equal(listed([], { failedClasses: 1 }).score, null);
});

test("where marks start over, finished grading periods count as much as the current one", () => {
  const soFar = (mark, earlier, periodDays = 20) => semesterMark({ mark, earlier }, { periodDays, passingPercent: 60 }, RULESET.settings);
  assert.equal(soFar(52, undefined), 52);
  assert.equal(soFar(52, [null, "Inc"]), 52, "nothing usable from before");
  assert.equal(soFar(52, [76]), 64);
  assert.equal(soFar(80, [50, "61%"]), 64, "two finished six-week periods and the current one");
  assert.equal(soFar(52, [76], 3), 72, "after 3 of 15 days the new marks count for a fifth");
  assert.equal(soFar(52, [76], null), 64, "in full when nobody said how long it has been");
  assert.equal(soFar(null, [76], 1), 76);
  assert.equal(soFar("B", ["F"]), "D+", "letters stay letters");
  assert.equal(soFar("B", [40]), 63, "a B stands for 85");

  // Day 55 of 90 and 10 days after starting over: 40 in the first quarter, 90 since.
  const context = { ...CONTEXT, schoolDaysElapsed: 55, periodDays: 10 };
  const algebra = (mark, ...earlier) => [{ ...course(mark, "Algebra"), earlier }, course(85, "Art"), course(88, "Band")];
  const result = (courses, over = context) => one({ courses, daysEnrolled: 55 }, over, RULESET);
  assert.deepEqual(result(algebra(90, 40)).reasons[0].values.courses, [{ name: "Algebra", mark: 60, periods: [40, 90], needed: 78 }]);
  assert.equal(neededToPass((40 * 45 + 90 * 10) / 55, 60, 55, 90), 78, "every school day counts the same toward what is needed");
  assert.deepEqual(result(algebra(null, 50)).reasons[0].values.courses, [{ name: "Algebra", mark: 50, periods: [50], needed: 76 }]);
  assert.deepEqual(result(algebra(null, 50)).missing, [], "no mark yet this quarter is normal");
  assert.equal(result(algebra("x", 50)).missing[0].reason, "not_usable");
  assert.equal(result(algebra("F", "D")).reasons[0].values.courses[0].needed, null);

  // A zero in the first days hardly moves the semester, so there is nothing to check yet.
  assert.deepEqual(result(algebra(0, 80), { ...context, periodDays: 3 }).checkMarks, []);
  assert.deepEqual(result(algebra(0, 80)).checkMarks, [course(0, "Algebra")]);
});

test("a mark that started over, with nothing known from before, is treated like an early one", () => {
  const courses = [course(45, "Algebra"), course(85, "Art"), course(null, "Band")];
  const at = (day, periodDays, over = {}) => one({ courses, daysEnrolled: day, prior: null, ...over }, { ...CONTEXT, schoolDaysElapsed: day, periodDays }, RULESET);
  assert.ok(at(55, 10).score < at(55, 40).score && at(55, 40).score < at(55, null).score);
  assert.equal(at(55, 10).score, at(10, null).score, "as if the semester were 10 days old");
  assert.equal(at(55, 10).reasons[0].values.courses[0].needed, null, "what is banked from before is not known");
  // Nothing changes when marks cover the whole semester.
  for (const periodDays of [undefined, 55, 60, -1, "soon"]) assert.deepEqual(at(55, periodDays), at(55, null));
  // A class without any mark is only expected to get one if the others are new too.
  const known = courses.slice(0, 2).map((c) => ({ ...c, earlier: [c.mark] }));
  const added = (...list) => at(55, 10, { courses: [...list, course(null, "Band")] }).score - at(55, 10, { courses: list }).score;
  assert.ok(added(...known) < added(...courses.slice(0, 2)));
});

test("once a grading period is over its marks are final, and a very low one counts in full", () => {
  const courses = [course(5, "Algebra"), course(85, "Art"), course(88, "Band")];
  const at = (periodOver, first = courses[0]) =>
    one({ courses: [first, ...courses.slice(1)], daysEnrolled: 45, prior: null }, { ...CONTEXT, schoolDaysElapsed: 45, periodOver }, RULESET);
  assert.deepEqual(at(undefined).checkMarks, [courses[0]]);
  assert.deepEqual(at(true).checkMarks, []);
  assert.ok(at(true).score > at(undefined).score);
  assert.equal(at(true).score, at(undefined, { ...courses[0], confirmed: true }).score, "as if someone had checked it");
  assert.deepEqual(at("yes"), at(undefined), "only true counts");
  const soFar = (periodOver) => semesterMark({ mark: 40, earlier: [80] }, { periodDays: 3, periodOver, passingPercent: 60 }, RULESET.settings);
  assert.deepEqual([soFar(false), soFar(true)], [73, 60], "a finished period counts as a whole one");
});

test("the counselor sets the list length", () => {
  const many = [45, 50, 40, 55].map((mark) => ({ courses: [course(mark)] }));
  const flagged = (listLength) => both(many, { listLength }).results.map((r) => r.flagged);
  assert.deepEqual(flagged(2), [true, true, false, false]);
  assert.deepEqual(flagged(99), [true, true, true, true]);
  assert.deepEqual(flagged(null), [true, false, false, false], "a tenth of the file, rounded up");
  assert.deepEqual(both([many[0], many[0], many[3]], { listLength: 1 }).results.map((r) => r.flagged),
    [true, true, false], "a tie at the cut keeps both");
  for (const bad of [0, -1, 2.5, "10"]) assert.throws(() => both(many, { listLength: bad }), /listLength/);
});

const many = (n, marks) => Array.from({ length: n }, (_, i) => ({ courses: marks(i).map((mark) => course(mark)) }));
// Failing three classes, all within reach. Without kept places they would fill the list.
const three = (n) => many(n, (i) => [46 + i / 2, 52, 54]);

test("3 of every 10 places go to students failing one class they can still pass", () => {
  const single = many(10, (i) => [50 + i / 2, 90, 92]);
  const { results } = both([...three(20), ...single], { listLength: 10 });
  const place = new Map(results.map((r, i) => [r.order, i]));
  assert.equal(place.size, 30, "every place is used once");
  for (let cut = 1; cut <= 30; cut++) {
    const singles = Array.from({ length: cut }, (_, k) => place.get(k + 1)).filter((i) => i >= 20).length;
    assert.ok(singles >= Math.min(10, Math.floor(0.3 * cut + 1e-9)), `first ${cut}`);
  }
  assert.equal(results.filter((r) => r.flagged).length, 10);
  assert.deepEqual(results.filter((r) => r.flagged && r.keptPlace).map((r) => r.order), [4, 7, 10]);
  // Within each group, those help could change the most for still come first.
  for (const group of [results.slice(0, 20), results.slice(20)]) {
    const byOrder = [...group].sort((a, b) => a.order - b.order).map((r) => r.reach);
    assert.deepEqual(byOrder, [...byOrder].sort((a, b) => b - a));
  }
});

test("kept places skip classes out of reach, and are not used when not needed", () => {
  const late = { schoolDaysElapsed: 75, listLength: 10 };
  const last = (mark) => both([...many(12, (i) => [57, 58, 58 + i / 10]), { daysEnrolled: 75, courses: [mark, 80, 80, 80].map((m) => course(m)) }], late).results.at(-1);
  assert.deepEqual([last(52).reasons[0].values.courses[0].needed, last(52).beyond], [100, false]);
  assert.deepEqual([last(52).order, last(52).keptPlace], [13, false]);
  assert.deepEqual([last(56).order, last(56).keptPlace], [4, true], "80 on the rest is still possible");
  const letters = both([...three(12), { courses: [course("F"), course("A")] }], { listLength: 10 }).results.at(-1);
  assert.equal(letters.order, 4, "a letter cannot show it is out of reach");
  const onlySingles = both(many(10, (i) => [50 + i / 2, 90])).results;
  assert.deepEqual(onlySingles.map((r) => r.order), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(onlySingles.every((r) => !r.keptPlace));
});

test("students tied for a kept place get it together", () => {
  const { results } = both([...three(12), ...many(2, () => [55, 90])], { listLength: 4 });
  assert.deepEqual(results.slice(-2).map((r) => [r.order, r.flagged, r.keptPlace]), [[4, true, true], [4, true, true]]);
});

test("those who need more than a check-in come after everyone else, and nobody is left out", () => {
  const students = [
    ...many(8, (i) => [12 + i, 25, 18, 30, 80]), // far behind in four classes
    ...many(8, (i) => [50 + i, 55, 62, 71]), // near the line in a few
    ...many(8, (i) => [52 + i, 90, 92]), // one class
    ...many(4, () => [95, 97]),
    { courses: [course(55)] }, { courses: [course(55)] },
  ];
  const { results } = both(students, { listLength: 10 });
  assert.deepEqual(results.map((r) => r.order === null), students.map((_, i) => i >= 24 && i < 28), "everyone with a sign has a place");
  const listed = results.map((r, i) => ({ ...r, i })).filter((r) => r.order !== null).sort((a, b) => a.order - b.order);
  const [near, far] = [listed.slice(0, 18), listed.slice(18)];
  assert.deepEqual([near.some((r) => r.beyond), far.every((r) => r.beyond && r.i < 8)], [false, true]);
  // First those help could still change the most for, apart from the kept places. The others by urgency.
  const falling = (values) => assert.deepEqual(values, [...values].sort((a, b) => b - a));
  falling(near.filter((r) => !r.keptPlace).map((r) => r.reach));
  falling(far.map((r) => r.score));
  assert.ok(far[0].score > Math.max(...near.map((r) => r.score)), "they are the most likely to fail");
  assert.equal(results[28].order, results[29].order, "equals share a place");
  for (let cut = 1; cut <= 18; cut++) {
    const singles = near.filter((r) => r.order <= cut && r.i >= 16).length;
    assert.ok(singles >= Math.min(10, Math.floor(0.3 * cut + 1e-9)), `first ${cut}`);
  }
});

test("a student who falls too far behind moves from the top to those who need more than a check-in", () => {
  const place = (mark) => both([...many(6, () => [55, 90, 92]), { courses: [course(mark), course(mark - 4), course(75)] }]).results.at(-1);
  const [now, worse] = [place(52), place(22)];
  assert.deepEqual([now.order, now.beyond, worse.order, worse.beyond], [1, false, 7, true]);
  assert.ok(worse.score > now.score);
});

test("reach is how much help could still change, and matches a hand count", () => {
  const at = (courses, day = 45, over = {}) => one({ courses, daysEnrolled: day, prior: null, ...over }, { ...CONTEXT, schoolDaysElapsed: day }, RULESET);
  const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-4, `${value} is not ${expected}`);
  // At midterm 25 points more on the rest are 12.5 in the end. With one class, saving it is passing everything.
  const chance = (expected) => 0.98 / (1 + Math.exp((1.7 * expected) / 7.5));
  near(at([course(60)]).reach, 2 * (chance(0) - chance(12.5)));
  // Two classes at 50 and 90. The pull toward their average of 70 is worth 3.75 points each.
  const [low, high] = [-10 + 3.75, 30 - 3.75];
  const passes = (help) => (1 - chance(low + help)) * (1 - chance(high + help));
  near(at([course(50), course(90)]).reach, chance(low) - chance(low + 12.5) + chance(high) - chance(high + 12.5) + passes(12.5) - passes(0));

  // Little for a student who is fine, and little for one too far behind.
  const reach = (mark, day) => at([course(mark), course(mark)], day).reach;
  assert.ok(reach(50) > 5 * reach(90) && reach(50) > 5 * reach(20));
  assert.ok(reach(45, 30) > reach(45, 60) && reach(45, 60) > reach(45, 80), "less as time runs out");
  assert.equal(at([course(45)], 90).reach, 0, "and nothing on the last day");
  assert.equal(one({ courses: [course(null)], prior: null }, CONTEXT, RULESET).reach, null, "nothing to go on");
});

test("a student too far behind for a check-in alone is marked", () => {
  const beyond = (marks, day = 45, over = {}) => one({ courses: marks.map((m) => course(m)), daysEnrolled: day, prior: null, ...over }, { ...CONTEXT, schoolDaysElapsed: day }, RULESET).beyond;
  assert.equal(beyond([30, 35, 80]), true);
  assert.equal(beyond([30, 35, 80], 5), false, "early on there is time");
  assert.equal(beyond([55, 58, 80]), false);
  assert.equal(beyond([55, 58, 80], 88), true, "and at the end there is none");
  assert.equal(beyond([95, 90, 80]), false);
  assert.equal(beyond([null, null]), false, "nothing to go on");
  // A very low mark that may be a mistake is not enough, until someone has checked it.
  assert.equal(beyond([5, 85, 90]), false);
  assert.equal(one({ courses: [{ ...course(5), confirmed: true }, course(85), course(90)], daysEnrolled: 45 }, { ...CONTEXT, schoolDaysElapsed: 45 }, RULESET).beyond, true);
  // Another point of help never makes it harder, so nobody is marked who is not also likely to fail.
  const { score } = one({ courses: [course(30), course(35), course(80)], daysEnrolled: 45 }, { ...CONTEXT, schoolDaysElapsed: 45 }, RULESET);
  assert.ok(1 - Math.exp(-score) >= RULESET.settings.help.beyond);
});

test("a mark far below the rest is pointed out, and counts for less until it is checked", () => {
  const check = (...marks) => one({ courses: marks.map((mark) => course(mark)) }, CONTEXT, RULESET).checkMarks.map((c) => c.mark);
  assert.deepEqual(check(0, 85, 90), [0]);
  assert.deepEqual(check(8, 85, 90, 55), [8]);
  assert.deepEqual(check(20, 85, 90), [], "20 is not below 20");
  assert.deepEqual(check(0, 40, 45), [], "in keeping with the other marks");
  assert.deepEqual(check(0, 90), [], "too few marks to compare");
  assert.deepEqual(check("F", "A", "B"), [], "a letter does not say how low");
  assert.deepEqual(check(null, 85, 90), [], "blank is reported as missing instead");

  const result = (first) => one({ courses: [first, course(85), course(90)] }, CONTEXT, RULESET);
  const waiting = result(course(0));
  assert.equal(waiting.level, "strong_signs", "still a failing class");
  assert.ok(waiting.score > result(course(62)).score, "still ahead of a class just above passing");
  assert.ok(waiting.score < result(course(45)).score, "but behind a class that is clearly being failed");
  const confirmed = result({ ...course(0), confirmed: true });
  assert.deepEqual(confirmed.checkMarks, []);
  assert.ok(confirmed.score > result(course(20)).score, "and in full once confirmed");
  assert.equal(result({ ...course(0), confirmed: "no" }).checkMarks.length, 1, "only true confirms");
});

test("attendance is its own list", () => {
  const { results } = both([
    { daysAbsent: 6 }, { daysAbsent: 9, courses: [course(40)] }, { daysAbsent: 0, courses: [course(45)] },
  ], { listLength: 1 });
  assert.deepEqual(results.map((r) => [r.order, r.flagged]), [[null, false], [2, false], [1, true]]);
  assert.deepEqual(results.map((r) => r.attendance), [
    { level: "strong_signs", order: 2, flagged: false },
    { level: "strong_signs", order: 1, flagged: true },
    { level: null, order: null, flagged: false },
  ]);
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
    (r) => { delete r.settings.urgency.spread; },
    (r) => { r.settings.fullPeriodDays = 0; },
    (r) => { r.settings.urgency.settle = 0; },
    (r) => { r.settings.urgency.sure = 1; },
    (r) => { r.settings.urgency.hardClassSteady = 0; },
    (r) => { delete r.settings.urgency.hardClass; },
    (r) => { delete r.settings.help; },
    (r) => { r.settings.help.points = 0; },
    (r) => { r.settings.help.passesAll = -1; },
    (r) => { r.settings.help.beyond = 1; },
    (r) => { r.rules[0].list = "both"; },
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
  const marks = (...list) => strengths(real({ courses: list.map((mark) => course(mark)) }));
  assert.deepEqual(marks("F", "A"), ["failing_courses:strong"]);
  assert.deepEqual(marks("D", "A"), []);
  assert.deepEqual(marks(68, 95), []);
  assert.deepEqual(marks(61, 95), ["close_to_failing:some"], "one class just above passing");
  assert.deepEqual(marks("D", 65), ["close_to_failing:some"]);
});

test("shipped rules: absences through the term", () => {
  const missed = (daysAbsent, day, gradeLevel = 9) => strengths(real({ daysAbsent, gradeLevel }, day));
  assert.deepEqual(missed(1, 5), [], "one day in week one is not a pattern");
  assert.deepEqual(missed(2, 20), ["missed_days:some"]);
  assert.deepEqual(missed(4, 30), ["missed_days:strong"]);
  assert.deepEqual(missed(4, 41), ["missed_days:some"], "fades instead of vanishing");
  assert.deepEqual(missed(6, 60), ["missed_days:strong"]);
  assert.deepEqual(missed(6, 60, 12), ["missed_days:some"], "seniors rank lower at 10%");
  assert.deepEqual(missed(12, 60, 12), ["missed_days:strong"]);
  assert.deepEqual(missed(6, 60, null), ["missed_days:some"], "an unknown grade still shows");
});

test("shipped rules: last year", () => {
  const prior = { gpa: 1.9, attendanceRate: 0.94, failedClasses: null };
  assert.deepEqual(strengths(real({ prior }, 20)), ["low_start:some"]);
  assert.deepEqual(strengths(real({ prior }, 60)), [], "this year's marks say more by now");
  assert.deepEqual(strengths(real({ prior: { ...prior, gpa: 2 } }, 20)), []);
  assert.deepEqual(strengths(real({ prior: { failedClasses: 1 } }, 60)), ["failed_last_term:some"]);
});

test("shipped rules: a low GPA is a sign until half of the classes have a mark", () => {
  const prior = { gpa: 1.9, attendanceRate: 0.98, failedClasses: null };
  const marks = (...list) => real({ prior, courses: list.map((mark, i) => course(mark, `Class ${i}`)) }, 60);
  assert.deepEqual(strengths(real({ prior, courses: [] }, 60)), ["low_start:some"], "a file with nothing but a GPA");
  assert.deepEqual(strengths(marks(null, null)), ["low_start:some"]);
  assert.deepEqual(strengths(marks(null, null, 85)), ["low_start:some"]);
  assert.deepEqual(strengths(marks(null, 85)), []);
  assert.deepEqual(marks(null).reasons[0].values, { gpa: 1.9 });
  // Only one of the two rules about a low start is shown, the one that says more.
  const both = real({ prior: { ...prior, attendanceRate: 0.9 }, courses: [course(null)] }, 20);
  assert.deepEqual(both.reasons.map((r) => [r.rule, r.values]), [["low_start", { gpa: 1.9, attendanceRate: 0.9 }]]);
  assert.deepEqual(strengths(real({ prior: { ...prior, gpa: 2 }, courses: [course(null)] }, 1)), []);
  assert.deepEqual(strengths(real({ prior: { ...prior, gpa: null }, courses: [course(null)] }, 1)), [], "an unknown GPA is no sign");
});

test("shipped rules: a GPA from middle school is a sign below 2.5", () => {
  const signs = (gpa, fromMiddleSchool, ...list) => real({ prior: { gpa, attendanceRate: 0.98, failedClasses: null, fromMiddleSchool }, courses: list.map((mark, i) => course(mark, `Class ${i}`)) }, 1).reasons.map((r) => [r.code, r.values]);
  assert.deepEqual(signs(2.4, true, null, null, 85), [["low_start", { gpa: 2.4, fromMiddleSchool: true }]]);
  assert.deepEqual(signs(1.9, true, null), [["low_start", { gpa: 1.9, fromMiddleSchool: true }]], "once, though two rules fit");
  for (const other of [signs(2.5, true, null), signs(2.4, false, null), signs(2.4, undefined, null), signs(null, true, null), signs(2.4, true, null, 85)]) assert.deepEqual(other, []);
});

test("shipped rules: a file with only this term's basics is enough", () => {
  assert.equal(real({ prior: null, gradeLevel: null }).level, "no_signs");
  assert.equal(RULESET.status, "trial");
});
