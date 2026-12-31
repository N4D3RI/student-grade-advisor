// Applies a rule set to students. Pure functions: no network, no storage.
//
// The cutoffs are not in this file. They arrive as a rule set, which is data,
// so changing what the tool looks for never means changing this code, and
// every stored result can name the exact version that produced it.

import { FACTS, studentFacts } from "./facts.js";

const OPERATORS = {
  // Each returns true, false, or null for "cannot tell from what is known".
  at_least: ({ min, max }, limit) => (min >= limit ? true : max < limit ? false : null),
  below: ({ min, max }, limit) => (max < limit ? true : min >= limit ? false : null),
};

function fail(message) {
  throw new TypeError(`Rule set: ${message}`);
}

/** Throws on a malformed rule set, so a typo cannot silently disable a rule. */
export function validateRuleset(ruleset) {
  for (const key of ["id", "version", "target"]) {
    if (typeof ruleset?.[key] !== "string" || ruleset[key] === "") fail(`${key} is required`);
  }
  if (!["trial", "active"].includes(ruleset.status)) fail("status must be trial or active");
  for (const key of ["lowMargin", "closeMargin", "minMarkedShare", "termDays", "listShare", "checkBelow"]) {
    if (!Number.isFinite(ruleset.settings?.[key])) fail(`settings.${key} must be a number`);
  }
  for (const key of ["floor", "spread", "absence", "absenceFrom", "failedClass", "failedClassMax"]) {
    if (!Number.isFinite(ruleset.settings.urgency?.[key])) fail(`settings.urgency.${key} must be a number`);
  }
  const { share, maxNeeded } = ruleset.settings.oneClass ?? {};
  if (!(share >= 0 && share <= 1)) fail("settings.oneClass.share must be from 0 to 1");
  if (!Number.isFinite(maxNeeded)) fail("settings.oneClass.maxNeeded must be a number");
  if (ruleset.settings.urgency.floor <= 0) fail("settings.urgency.floor must be above 0");
  if (!Array.isArray(ruleset.rules) || ruleset.rules.length === 0) fail("rules are required");

  const ids = new Set();
  for (const rule of ruleset.rules) {
    if (typeof rule.id !== "string" || rule.id === "") fail("every rule needs an id");
    if (ids.has(rule.id)) fail(`duplicate id ${rule.id}`);
    ids.add(rule.id);
    if (typeof rule.code !== "string" || rule.code === "") fail(`${rule.id}: code is required`);
    if (!["strong", "some"].includes(rule.strength)) fail(`${rule.id}: unknown strength`);
    if (!["grades", "attendance"].includes(rule.list)) fail(`${rule.id}: list must be grades or attendance`);
    if (typeof rule.required !== "boolean") fail(`${rule.id}: required must be true or false`);
    for (const key of ["fromDay", "toDay"]) {
      if (rule[key] !== undefined && !Number.isFinite(rule[key])) fail(`${rule.id}: bad ${key}`);
    }
    if (rule.grades !== undefined && !(Array.isArray(rule.grades) && rule.grades.every(Number.isInteger))) {
      fail(`${rule.id}: grades must be a list of whole numbers`);
    }
    // Where a cutoff came from travels with it, and a guess has to say so.
    if (!["research", "guess"].includes(rule.basis?.kind) || !rule.basis.note) {
      fail(`${rule.id}: basis needs a kind (research or guess) and a note`);
    }
    if (!Array.isArray(rule.when) || rule.when.length === 0) fail(`${rule.id}: when is required`);
    for (const test of rule.when) {
      if (!FACTS.includes(test.fact)) fail(`${rule.id}: unknown fact ${test.fact}`);
      if (!Object.hasOwn(OPERATORS, test.op)) fail(`${rule.id}: unknown op ${test.op}`);
      if (!Number.isFinite(test.value)) fail(`${rule.id}: value must be a number`);
    }
  }
}

/** true, false, or null for unknown. undefined when the rule does not apply. */
function applyRule(rule, facts, grade, day) {
  if (rule.grades && !Number.isInteger(grade)) return null;
  if (rule.grades && !rule.grades.includes(grade)) return undefined;
  if (rule.fromDay !== undefined || rule.toDay !== undefined) {
    if (typeof day !== "number" || !Number.isFinite(day)) return null;
    if (day < (rule.fromDay ?? -Infinity) || day > (rule.toDay ?? Infinity)) return undefined;
  }
  const answers = rule.when.map((test) => OPERATORS[test.op](facts[test.fact], test.value));
  if (answers.includes(false)) return false;
  return answers.includes(null) ? null : true;
}

/** Chance that a normally distributed value falls below z (Abramowitz-Stegun 26.2.17). */
function normalBelow(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail = 0.3989422804 * Math.exp((-z * z) / 2) * t
    * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - tail : tail;
}

/**
 * How urgent a check-in is: roughly, how many classes look likely to be failed.
 *
 * Each mark is compared with how far marks still tend to move in the time left.
 * Three points above passing is precarious in week 3 and fairly safe in the
 * last week. Absences and classes failed last semester lower the room a
 * student has, gradually, and matter less as the term runs out.
 *
 * It is for putting students in order. It is not a tested probability.
 */
function urgency({ margins, remaining, facts }, u) {
  const left = Math.sqrt(remaining);
  const rate = Math.max(facts.absence_rate.min, 0);
  const failed = Math.min(Math.max(facts.prior_failed_classes.min, 0), u.failedClassMax);
  const strain = left * (u.absence * Math.max(0, rate - u.absenceFrom) + u.failedClass * failed);
  const total = margins.reduce(
    (sum, margin) => sum + normalBelow((strain - margin) / (u.floor + u.spread * left)), 0,
  );
  return Number(total.toFixed(4));
}

/** Failing exactly one class, and as far as anyone can tell it can still be passed. */
function failsOnePassable(read, { maxNeeded }) {
  const { courses } = read.evidence.courses_failing;
  // Letter marks give no average to work with, so they get the benefit of the doubt.
  return courses.length === 1 && (courses[0].needed === null || courses[0].needed <= maxNeeded);
}

const levelOf = (reasons) => (reasons.some((r) => r.strength === "strong") ? "strong_signs"
  : reasons.length > 0 ? "some_signs" : null);

function scoreOne(student, context, ruleset) {
  const read = studentFacts(student, context, ruleset.settings);
  const met = [];
  let checked = 0;
  let blocked = false;

  for (const rule of ruleset.rules) {
    const answer = applyRule(rule, read.facts, student.gradeLevel, context.schoolDaysElapsed);
    if (rule.required && answer === null) blocked = true;
    if (rule.required && typeof answer === "boolean") checked += 1;
    if (answer === true) met.push(rule);
  }

  // Rules that share a code describe one sign at different strengths. Only the
  // strongest is kept, so the same thing is never listed twice.
  met.sort((a, b) => (b.strength === "strong") - (a.strength === "strong"));
  const kept = met.filter((rule, i) => met.findIndex(({ code }) => code === rule.code) === i);
  const reasons = kept.map(({ id, code, strength, when }) => ({
    code,
    rule: id,
    strength,
    values: Object.assign({}, ...when.map(({ fact }) => read.evidence[fact])),
  }));
  const absences = kept.filter(({ list }) => list === "attendance");

  return {
    onGrades: kept.length > absences.length,
    onAttendance: absences.length > 0,
    oneClass: failsOnePassable(read, ruleset.settings.oneClass),
    rate: Math.max(read.facts.absence_rate.min, 0),
    result: {
      studentId: student.studentId,
      // A warning sign counts even if other data is missing. "No signs" is
      // only said when every required rule could actually be checked.
      level: levelOf(reasons) ?? (blocked || checked === 0 ? "not_enough_data" : "no_signs"),
      order: null,
      flagged: false,
      keptPlace: false,
      score: read.margins.length === 0 ? null : urgency(read, ruleset.settings.urgency),
      // Not a probability until a version has been tested on real outcomes.
      risk: null,
      attendance: { level: levelOf(absences), order: null, flagged: false },
      reasons,
      missing: read.missing,
      checkMarks: read.checkMarks,
    },
  };
}

/**
 * Number entries from 1, highest value first, and mark those within the list
 * length. Exact ties share a number, so file order never looks like a
 * judgement, and a tie at the end of the list keeps everyone in it.
 */
function rank(entries, valueOf, slotOf, length) {
  const sorted = [...entries].sort((a, b) => valueOf(b) - valueOf(a));
  sorted.forEach((entry, i) => {
    const slot = slotOf(entry);
    const tied = i > 0 && valueOf(sorted[i - 1]) === valueOf(entry);
    slot.order = tied ? slotOf(sorted[i - 1]).order : i + 1;
    slot.flagged = slot.order <= length;
  });
}

/**
 * The check-in list: most urgent first, except that at least `share` of the
 * places, counted from the top, go to students failing one class they can
 * still pass. It holds however far down the list a counselor gets, so the list
 * can be cut anywhere. Those already high enough on urgency count toward it.
 */
function rankCheckIns(entries, share, length) {
  const score = (entry) => entry.result.score ?? 0;
  let waiting = [...entries].sort((a, b) => score(b) - score(a));
  let placed = 0;
  let oneClass = 0;
  while (waiting.length > 0) {
    // The small addition keeps 0.3 * 10 from landing just under 3.
    const due = oneClass < Math.floor(share * (placed + 1) + 1e-9);
    const next = (due && waiting.find((entry) => entry.oneClass)) || waiting[0];
    const kept = next !== waiting[0] && score(next) < score(waiting[0]);
    // Exact ties are placed together, as in rank().
    const group = waiting.filter((entry) => score(entry) === score(next) && (!kept || entry.oneClass));
    for (const { result } of group) {
      result.order = placed + 1;
      result.flagged = result.order <= length;
      result.keptPlace = kept;
    }
    placed += group.length;
    oneClass += group.filter((entry) => entry.oneClass).length;
    const done = new Set(group);
    waiting = waiting.filter((entry) => !done.has(entry));
  }
}

/**
 * Score every student. Results keep the input order.
 *
 * There are two lists. The check-in list holds students with a sign in their
 * grades, now or last semester, most urgent first, with some places kept for
 * students failing just one class. The attendance list holds
 * students missing school, by share of days missed. A student can be on both.
 * Each is cut to context.listLength.
 */
export function scoreAll(students, context, ruleset) {
  validateRuleset(ruleset);
  const seen = new Set();
  for (const { studentId } of students) {
    if (studentId === null || studentId === undefined || studentId === "") {
      throw new TypeError("Every student needs a studentId");
    }
    if (seen.has(studentId)) throw new TypeError("The same studentId appears more than once");
    seen.add(studentId);
  }

  const chosen = context.listLength;
  if (chosen !== null && chosen !== undefined && !(Number.isInteger(chosen) && chosen > 0)) {
    throw new TypeError("listLength must be a whole number above 0, or null");
  }
  const listLength = chosen ?? Math.ceil(students.length * ruleset.settings.listShare);

  const scored = students.map((student) => scoreOne(student, context, ruleset));
  rankCheckIns(scored.filter((s) => s.onGrades), ruleset.settings.oneClass.share, listLength);
  rank(scored.filter((s) => s.onAttendance), (s) => s.rate, (s) => s.result.attendance, listLength);

  return {
    scorer: { id: ruleset.id, version: ruleset.version, status: ruleset.status },
    target: ruleset.target,
    listLength,
    // The cutoffs in force, so a stored prediction can always be explained.
    rules: structuredClone(ruleset),
    results: scored.map(({ result }) => result),
  };
}
