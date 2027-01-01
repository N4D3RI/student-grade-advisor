import assert from "node:assert/strict";
import { test } from "node:test";

import { chanceOfFailing, learn, NOTHING_LEARNED, tryOut } from "./learn.js";
import { RULESET } from "./rules.js";
import { outlookOf, scoreAll, withClasses } from "./score.js";

// The same numbers every time, spread evenly from 0 to 1.
function dice(seed) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

// Students at a school where classes end the way `truth` says.
function school(truth, count, seed) {
  const random = dice(seed);
  return Array.from({ length: count }, () => {
    const level = random() * 9 - 1;
    const classes = Array.from({ length: 5 }, () => ({ weight: 1, most: 0.99, x: level + random() * 4 - 2 }));
    return { classes, failed: random() < chanceOfFailing(classes, truth) };
  });
}
const near = (actual, expected, margin) => assert.ok(Math.abs(actual - expected) <= margin, `${actual} is not within ${margin} of ${expected}`);
const one = (x, more) => ({ weight: 1, most: 1, x, ...more });

test("learning: the chance of failing a class, counted by hand", () => {
  assert.equal(chanceOfFailing([one(0)]), 0.5);
  assert.equal(chanceOfFailing([one(0), one(0)]), 0.75);
  near(chanceOfFailing([one(0, { most: 0.4 })]), 0.2, 1e-12);
  near(chanceOfFailing([one(0, { weight: 0.5 })]), 1 - Math.sqrt(0.5), 1e-12);
  // Marks that end higher help everyone. Marks that move less only make it more certain.
  near(chanceOfFailing([one(0)], { higher: Math.log(3), sharper: 1, together: 1 }), 0.25, 1e-12);
  near(chanceOfFailing([one(Math.log(3) / 2)], { higher: 0, sharper: 2, together: 1 }), 0.25, 1e-12);
  // Two classes that go together completely are like one.
  near(chanceOfFailing([one(0), one(0)], { higher: 0, sharper: 1, together: 0.5 }), 0.5, 1e-12);
});

test("learning: with nothing learned it is the chance behind the score", () => {
  const context = { recordsDate: "2026-10-15", schoolDaysElapsed: 30, termDays: 90, passingPercent: 60, listLength: null };
  const student = { studentId: "s1", gradeLevel: 9, daysEnrolled: 30, daysAbsent: 5, courses: [{ name: "Art", mark: 58 }, { name: "Biology", mark: 71 }, { name: "Chemistry", mark: null }, { name: "Drama", mark: 4 }] };
  const { score } = scoreAll([student], context, RULESET).results[0];
  near(-Math.log(1 - chanceOfFailing(outlookOf(student, context, RULESET))), score, 1e-4);
  assert.equal(outlookOf({ studentId: "s2", courses: [] }, context, RULESET), null);
  // The same with a class that others failed last semester, which is why the context comes from withClasses().
  const others = [50, 50, 90].map((mark, k) => ({ studentId: `o${k}`, courses: [], prior: { courses: [{ name: "Chemistry", mark }, { name: "Art", mark: 90 }] } }));
  const harder = scoreAll([student, ...others], context, RULESET).results[0].score;
  assert.ok(harder > score);
  near(-Math.log(1 - chanceOfFailing(outlookOf(student, withClasses([student, ...others], context), RULESET))), harder, 1e-4);
});

test("learning: finds how a school differs, and small schools need clear evidence", () => {
  const truth = { higher: 1, sharper: 1.4, together: 0.7 };
  const found = learn(school(truth, 6000, 1));
  near(found.higher, truth.higher, 0.25);
  near(found.sharper, truth.sharper, 0.15);
  near(found.together, truth.together, 0.1);
  const small = learn(school(truth, 40, 1));
  assert.ok(Math.abs(small.higher) < 1 && small.sharper < 1.4 && small.together > 0.7, JSON.stringify(small));
  assert.deepEqual(learn([]), NOTHING_LEARNED);
  for (const failed of [true, false]) {
    const extreme = Object.values(learn(school(truth, 300, 2).map((c) => ({ ...c, failed }))));
    assert.ok(extreme.every(Number.isFinite), "also when everyone or no one failed");
  }
});

test("learning: what was learned is only better when it does better on another semester", () => {
  const truth = { higher: 1, sharper: 1.4, together: 0.7 };
  const learned = learn(school(truth, 500, 3));
  const next = tryOut(school(truth, 500, 4), learned);
  assert.equal(next.better, true);
  assert.ok(Math.abs(next.after.expected - next.failed) < Math.abs(next.before.expected - next.failed) / 2);
  assert.ok(next.after.f1 > next.before.f1);
  // A semester that went the other way, and one like the usual school.
  assert.equal(tryOut(school({ higher: -1, sharper: 1, together: 1 }, 500, 5), learned).better, false);
  assert.equal(tryOut(school(NOTHING_LEARNED, 500, 6), learned).better, false);
  // Nothing learned is never better than nothing learned.
  assert.equal(tryOut(school(truth, 500, 4), NOTHING_LEARNED).better, false);
});

test("learning: names as many as it expects, and counts how many of them failed", () => {
  const seen = (x, failed) => ({ classes: [one(x)], failed });
  const [sure, safe] = [-9, 9];
  // Names 4, of whom 3 fail, and misses 1.
  const { students, failed, before } = tryOut([seen(sure, true), seen(sure, true), seen(sure, true), seen(-8, false), seen(safe, true), seen(safe, false), seen(safe, false)], NOTHING_LEARNED);
  assert.deepEqual([students, failed, before.named, before.right], [7, 4, 4, 3]);
  assert.equal(before.f1, 0.75);
  near(before.expected, 4, 0.01);
  // Four students with an even chance: it names 2 of them, and cannot say which.
  const even = tryOut([seen(0, true), seen(0, false), seen(0, false), seen(0, false)], NOTHING_LEARNED).before;
  assert.deepEqual([even.named, even.right], [2, 0.5]);
  assert.equal(tryOut([seen(safe, false), seen(safe, false)], NOTHING_LEARNED).before.f1, null);
});
