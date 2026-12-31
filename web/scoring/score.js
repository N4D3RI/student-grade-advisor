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
  for (const key of ["lowMargin", "minMarkedShare"]) {
    if (!Number.isFinite(ruleset.settings?.[key])) fail(`settings.${key} must be a number`);
  }
  if (!Array.isArray(ruleset.rules) || ruleset.rules.length === 0) fail("rules are required");

  const ids = new Set();
  for (const rule of ruleset.rules) {
    if (typeof rule.id !== "string" || rule.id === "") fail("every rule needs an id");
    if (ids.has(rule.id)) fail(`duplicate id ${rule.id}`);
    ids.add(rule.id);
    if (typeof rule.code !== "string" || rule.code === "") fail(`${rule.id}: code is required`);
    if (!["strong", "some"].includes(rule.strength)) fail(`${rule.id}: unknown strength`);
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

function scoreOne(student, context, ruleset) {
  const { facts, evidence, missing } = studentFacts(student, context, ruleset.settings);
  const met = [];
  let checked = 0;
  let blocked = false;

  for (const rule of ruleset.rules) {
    const answer = applyRule(rule, facts, student.gradeLevel, context.schoolDaysElapsed);
    if (rule.required && answer === null) blocked = true;
    if (rule.required && typeof answer === "boolean") checked += 1;
    if (answer === true) met.push(rule);
  }

  // Rules that share a code describe one sign at different strengths. Only the
  // strongest is kept, so the same absences are never counted twice.
  met.sort((a, b) => (b.strength === "strong") - (a.strength === "strong"));
  const reasons = met
    .filter((rule, i) => met.findIndex(({ code }) => code === rule.code) === i)
    .map(({ id, code, strength, when }) => ({
      code, rule: id, strength, values: Object.assign({}, ...when.map(({ fact }) => evidence[fact])),
    }));

  const strong = reasons.filter((reason) => reason.strength === "strong").length;
  // A warning sign counts even if other data is missing. "No signs" is only
  // said when every required rule could actually be checked.
  const level = strong > 0 ? "strong_signs"
    : reasons.length > 0 ? "some_signs"
      : blocked || checked === 0 ? "not_enough_data" : "no_signs";

  return {
    result: {
      studentId: student.studentId,
      level,
      order: null,
      flagged: reasons.length > 0,
      score: level === "not_enough_data" ? null : reasons.length,
      // Not a probability until a version has been tested on real outcomes.
      risk: null,
      reasons,
      missing,
    },
    sortKey: [
      strong,
      reasons.length,
      Math.max(facts.courses_failing.min, 0),
      Math.max(facts.absence_rate.min, 0),
    ],
  };
}

/**
 * Score every student. Results keep the input order. `order` ranks the flagged
 * students from 1, by strong signs, then all signs, then failing courses, then
 * absence rate. Exact ties share a rank, so file order never looks like a
 * judgement. It is null for students who are not flagged.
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

  const scored = students.map((student) => scoreOne(student, context, ruleset));
  const compare = (a, b) => {
    const at = a.sortKey.findIndex((value, i) => value !== b.sortKey[i]);
    return at === -1 ? 0 : b.sortKey[at] - a.sortKey[at];
  };
  const flagged = scored.filter(({ result }) => result.flagged).sort(compare);
  flagged.forEach((entry, i) => {
    const tied = i > 0 && compare(flagged[i - 1], entry) === 0;
    entry.result.order = tied ? flagged[i - 1].result.order : i + 1;
  });

  return {
    scorer: { id: ruleset.id, version: ruleset.version, status: ruleset.status },
    target: ruleset.target,
    // The cutoffs in force, so a stored prediction can always be explained.
    rules: structuredClone(ruleset),
    results: scored.map(({ result }) => result),
  };
}
