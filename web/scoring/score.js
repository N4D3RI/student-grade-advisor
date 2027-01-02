// Applies a rule set to students. Pure functions: no network, no storage.
//
// The cutoffs are not in this file. They arrive as a rule set, which is data,
// so changing what the tool looks for never means changing this code, and
// every stored result can name the exact version that produced it.

import { classesBefore, FACTS, studentFacts } from "./facts.js";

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
  for (const key of ["lowMargin", "closeMargin", "minMarkedShare", "termDays", "listShare", "checkBelow", "fullPeriodDays"]) {
    if (!Number.isFinite(ruleset.settings?.[key])) fail(`settings.${key} must be a number`);
  }
  const { urgency: u } = ruleset.settings;
  for (const key of ["settle", "history", "sameClass", "failedClass", "failedClassMax", "gradeLevel", "middleSchool", "lastAbsence", "lastAbsenceMax", "failedEarlier", "failedEarlierMax", "usualClasses", "noMarkPower", "hardClass", "hardClassSteady", "absence", "absenceFrom", "absenceMax", "absenceDays", "floor", "spread", "sure", "doubt"]) {
    if (!Number.isFinite(u?.[key])) fail(`settings.urgency.${key} must be a number`);
  }
  for (const key of ["settle", "hardClassSteady", "absenceDays", "floor"]) if (u[key] <= 0) fail(`settings.urgency.${key} must be above 0`);
  if (ruleset.settings.fullPeriodDays <= 0) fail("settings.fullPeriodDays must be above 0");
  for (const key of ["sure", "doubt"]) if (u[key] <= 0 || u[key] >= 1) fail(`settings.urgency.${key} must be between 0 and 1`);
  const { share, maxNeeded } = ruleset.settings.oneClass ?? {};
  if (!(share >= 0 && share <= 1)) fail("settings.oneClass.share must be from 0 to 1");
  if (!Number.isFinite(maxNeeded)) fail("settings.oneClass.maxNeeded must be a number");
  const { points, passesAll, beyond } = ruleset.settings.help ?? {};
  if (!(points > 0)) fail("settings.help.points must be above 0");
  if (!(passesAll >= 0)) fail("settings.help.passesAll must be 0 or more");
  if (!(beyond > 0 && beyond < 1)) fail("settings.help.beyond must be between 0 and 1");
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

/**
 * Points to add to what a student's GPA and last marks say about this semester. Among
 * students with the same grades behind them, those in higher grade levels fail less often.
 * Those who missed more of last year, had failed classes before last semester, or bring
 * grades from middle school, fail more often. Last year's absences count for less with every
 * school day whose attendance is known this year. Whatever is not known changes nothing.
 */
function correctionOf({ gradeLevel, absent, failedEarlier, middleSchool }, daysKnown, u) {
  const missed = Math.max(0, Math.min(absent ?? 0, u.lastAbsenceMax) - u.absenceFrom);
  return u.gradeLevel * ((gradeLevel ?? 10.5) - 10.5) - (middleSchool ? u.middleSchool : 0)
    - u.lastAbsence * missed * (u.absenceDays / (daysKnown + u.absenceDays))
    - u.failedEarlier * Math.min(failedEarlier ?? 0, u.failedEarlierMax);
}

/**
 * Where each class is likely to end, and how far it can still move from there.
 *
 * Each mark is first moved to where it is likely to end. Early in a term a mark
 * rests on little work, so it is pulled toward the student's usual level: the
 * average of their other marks, last year's GPA or last semester's marks, and
 * the classes they failed last semester. correctionOf() corrects the part from
 * before this semester. For a class they also had last semester, its own mark
 * then counts for half. Absences this semester lower the usual level, more so the
 * more school days they rest on. What they already did to a mark is in the mark.
 * All of this fades as the term runs out. What is left is compared with how far
 * marks still tend to move, which gives a chance of failing.
 *
 * A class with no mark yet is taken to stand at the usual level. There, last
 * year's GPA and last semester's marks count for half each, since the class
 * itself says nothing yet. It stands lower where more students than usual failed
 * that class last semester, and never higher. It counts for less as the term
 * goes on, because a class still without a mark then is probably not one that
 * gets graded. That is its weight. Several such classes all rest on the same
 * guess, so they don't add up like classes with a mark: four count for two. A
 * student whose classes nobody listed is taken to have the usual number of them.
 *
 * Where marks started over and the ones from before are not known, a mark only
 * rests on the days since then. It is treated like a mark that early in a term.
 *
 * null when there is neither a mark nor any history to go on.
 */
function outlook({ classes: listed, remaining, facts, history, daysKnown }, u) {
  const classes = listed.length > 0 ? listed
    : Array.from({ length: u.usualClasses }, () => ({ margin: null, check: false, last: null, past: null, gone: 1 - remaining }));
  const mean = (list) => (list.length === 0 ? null : list.reduce((sum, margin) => sum + margin, 0) / list.length);
  const average = mean(classes.filter(({ margin, check }) => margin !== null && !check).map(({ margin }) => margin));
  const before = mean([history.gpa, history.last].filter((level) => level !== null));
  if (average === null && before === null) return null;
  const failed = Math.min(Math.max(facts.prior_failed_classes.min, 0), u.failedClassMax);
  const more = correctionOf(history, daysKnown, u);
  const usualFrom = (past) => {
    const level = past === null ? average : past + more;
    return (average === null ? level : average + u.history * (level - average)) - u.failedClass * failed;
  };
  const [usual, withoutMark] = [usualFrom(history.gpa ?? history.last), usualFrom(before)];
  // One day missed in the first week is a high rate, but says little yet.
  const missed = Math.max(0, Math.min(facts.absence_rate.min, u.absenceMax) - u.absenceFrom);
  const strain = u.absence * missed * (daysKnown / (daysKnown + u.absenceDays));
  const noMark = classes.filter(({ margin }) => margin === null).length;
  const share = noMark === 0 ? 1 : noMark ** u.noMarkPower / noMark;
  const harder = (past) => (past === null ? 0
    : u.hardClass * Math.max(0, Math.log((past.failed + u.hardClassSteady) / (past.expected + u.hardClassSteady))));
  return classes.map(({ margin, check, last, past, gone }) => {
    const pull = (1 - gone) / (1 + gone / u.settle);
    const level = last !== null ? usual + u.sameClass * (last - usual) : margin === null ? withoutMark - harder(past) : usual;
    const usualHere = level - strain;
    return {
      weight: margin === null ? pull * share : 1,
      most: check ? u.doubt : u.sure, // the chance of failing never goes above this
      end: margin === null ? usualHere : margin + pull * (usualHere - margin), // points above passing
      move: u.floor + u.spread * (1 - gone),
    };
  });
}

/** The chance of failing a class, with `extra` points added to where it ends. */
const chanceOf = ({ most, end, move }, extra = 0) =>
  // 1.7 makes this curve match a normal one with `move` as its deviation.
  most / (1 + Math.exp((1.7 * (end + extra)) / move));

/** A context that also says how often each class was failed last semester. scoreAll() adds this by itself. */
export const withClasses = (students, context) => ({ ...context, classesBefore: classesBefore(students, context.passingPercent) });

/** What learn.js needs to know about a student, or null when there is nothing to go on. Takes a context from withClasses(). */
export function outlookOf(student, context, ruleset) {
  const read = studentFacts(student, context, ruleset.settings);
  return outlook(read, ruleset.settings.urgency)?.map(({ weight, most, end, move }) => ({ weight, most, x: (1.7 * end) / move })) ?? null;
}

/**
 * Two different questions, both for putting students in order. Neither is a
 * tested probability.
 *
 * score: how likely is the student to fail something? This is -ln(chance of
 * passing every class). A worse record never lowers it, with one exception: a
 * mark low enough to be a mistake counts for less until someone has checked it.
 *
 * reach: how much could help still change? It is the number of classes that
 * some more points on the work still to come would turn from failed to passed,
 * plus the chance that this is what gets the student through all of them. It is
 * small for a student who is fine and for one who is too far behind, so a
 * check-in goes where it can make a difference. Those who would probably still
 * fail something are marked `beyond`. They need more than a check-in, and must
 * be shown.
 */
function judge(read, { urgency: u, help }) {
  const classes = outlook(read, u);
  if (classes === null) return { score: null, reach: null, beyond: false };
  const at = (extra) => classes.map((c) => ({ weight: c.weight, chance: chanceOf(c, extra) }));
  const urgency = (list) => list.reduce((sum, { weight, chance }) => sum - weight * Math.log(1 - chance), 0);
  const [now, helped] = [at(0), at(help.points * read.remaining)];
  const [score, after] = [urgency(now), urgency(helped)];
  const saved = now.reduce((sum, { weight, chance }, i) => sum + weight * (chance - helped[i].chance), 0);
  return {
    score: Number(score.toFixed(4)),
    reach: Number((saved + help.passesAll * (Math.exp(-after) - Math.exp(-score))).toFixed(4)),
    beyond: 1 - Math.exp(-after) >= help.beyond,
  };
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
  const onGrades = kept.length > absences.length;
  const { score, reach, beyond } = judge(read, ruleset.settings);

  return {
    onGrades,
    onAttendance: absences.length > 0,
    oneClass: !beyond && failsOnePassable(read, ruleset.settings.oneClass),
    rate: Math.max(read.facts.absence_rate.min, 0),
    result: {
      studentId: student.studentId,
      // A warning sign counts even if other data is missing. "No signs" is
      // only said when every required rule could actually be checked.
      level: levelOf(reasons) ?? (blocked || checked === 0 ? "not_enough_data" : "no_signs"),
      order: null,
      flagged: false,
      keptPlace: false,
      score,
      reach,
      beyond: onGrades && beyond,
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
 * Who comes first on the check-in list: the highest `reach`, and between equals
 * the highest `score`. Students marked `beyond` come after everyone else, those
 * with the highest `score` first. A check-in is not enough for them, so a page
 * has to show them in a place of their own.
 */
const compareCheckIns = ({ result: a }, { result: b }) =>
  a.beyond - b.beyond || (a.beyond ? 0 : (b.reach ?? 0) - (a.reach ?? 0)) || (b.score ?? 0) - (a.score ?? 0);

/**
 * The check-in list. At least `share` of the places, counted from the top, go
 * to students failing one class they can still pass. It holds however far down
 * the list a counselor gets, so the list can be cut anywhere. Those already
 * high enough count toward it.
 */
function rankCheckIns(entries, { oneClass: { share } }, length) {
  let waiting = [...entries].sort(compareCheckIns);
  let placed = 0;
  let oneClass = 0;
  while (waiting.length > 0) {
    // The small addition keeps 0.3 * 10 from landing just under 3.
    const due = oneClass < Math.floor(share * (placed + 1) + 1e-9);
    const next = (due && waiting.find((entry) => entry.oneClass)) || waiting[0];
    const kept = next !== waiting[0] && compareCheckIns(waiting[0], next) !== 0;
    // Exact ties are placed together, as in rank().
    const group = waiting.filter((entry) => compareCheckIns(entry, next) === 0 && (!kept || entry.oneClass));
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
 * grades, now or last semester. Those help could still change the most for come
 * first, some places are kept for students failing just one class, and those
 * who need more than a check-in come last. The attendance list holds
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

  const known = withClasses(students, context);
  const scored = students.map((student) => scoreOne(student, known, ruleset));
  rankCheckIns(scored.filter((s) => s.onGrades), ruleset.settings, listLength);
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
