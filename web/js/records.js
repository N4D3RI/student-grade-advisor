// What the tool said, what the counselor thought of it, what help was given, and how the term
// ended. Kept so a later version can learn when it was right or wrong. Nothing learns from it yet.
// The format is described in web/README.md.

import { FileProblem } from "./csv.js";
import { earlierMarks, marksIn, periodDays, restartsOf } from "./periods.js";
import { absenceRate, forScoring } from "./roster.js";

export const FORMAT = "student-grade-advisor-work";
// Version 1 repeated the rules in every prediction, which made files too large to open again.
export const FORMAT_VERSION = 2;

export const HELP_KINDS = {
  talked: "Talked with the student",
  family: "Contacted family",
  teacher: "Talked with a teacher",
  tutoring: "Arranged tutoring",
  referral: "Referred to other support",
  other: "Something else",
  // Without this, "no help" and "nobody wrote it down" would look the same.
  none: "No help given this term",
};

export const HELP_STATUS = { completed: "Done", started: "Started", planned: "Planned", declined: "Declined" };

export const RESULTS = {
  passed_all: "Passed every class",
  failed_any: "Failed one or more classes",
  left_school: "Left the school",
  unknown: "Not known",
};

export const VERDICTS = {
  agree: "Yes, this is right",
  already_known: "I already knew",
  not_a_concern: "Not a concern",
  missed_student: "This student needs help",
};

// What the counselor found out about a grade far below the student's others.
export const CHECKS = { right: "It is right", mistake: "It is a mistake", undone: "Not checked" };

// How many students a counselor sees in a week, until they say otherwise.
export const PER_WEEK = 10;
export const validPerWeek = (n) => Number.isInteger(n) && n >= 1 && n <= 200;

const now = () => new Date().toISOString();
// Not crypto.randomUUID, which is missing when a school serves its copy over plain http.
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
const stamp = (type) => ({ type, id: newId(), recordedOn: now() });
const latest = (records, type, studentId, term) =>
  records.findLast((r) => r.type === type && r.studentId === studentId && r.term === term) ?? null;

export const predictionFor = (records, studentId, term) => latest(records, "prediction", studentId, term);
export const reviewFor = (records, predictionId) => records.findLast((r) => r.type === "review" && r.predictionId === predictionId) ?? null;
export const outcomeFor = (records, studentId, term) => latest(records, "outcome", studentId, term);
export const helpFor = (records, studentId) =>
  records.filter((r) => r.type === "help" && r.studentId === studentId).sort((a, b) => b.startedOn.localeCompare(a.startedOn));

function helpAlreadyActive(records, studentId, term) {
  const help = records.filter((r) => r.type === "help" && r.studentId === studentId && r.term === term);
  if (help.some((h) => h.kind !== "none" && ["started", "completed"].includes(h.status))) return true;
  return help.some((h) => h.kind === "none") ? false : null;
}

const classKey = (studentId, course) => JSON.stringify([studentId, course]);

// The newest answer for each class that has one. Look one up with checkOf.
export function checksIn(records, term) {
  return new Map(records.filter((r) => r.type === "check" && r.term === term).map((r) => [classKey(r.studentId, r.course), r]));
}

// "Right" holds for that class for the rest of the term. "Mistake" holds only for that exact
// grade, so a new one is read as usual.
export function checkOf(checks, studentId, { name, mark }) {
  const check = checks.get(classKey(studentId, name));
  return check?.verdict === "right" || (check?.verdict === "mistake" && check.mark === mark) ? check.verdict : null;
}

// Each student's newest records from the term before. They have to be from the last 120 days
// before this term's first records, so that a few grades from its first weeks do not count.
export function lastTermIn(records, { term, recordsDate }) {
  const predictions = records.filter((r) => r.type === "prediction");
  const start = predictions.reduce((first, r) => (r.term === term && r.recordsDate < first ? r.recordsDate : first), recordsDate);
  const oldest = new Date(Date.parse(`${start}T12:00Z`) - 120 * 864e5).toISOString().slice(0, 10);
  const newest = new Map();
  for (const r of predictions) {
    if (r.term === term || r.recordsDate >= start || r.recordsDate < oldest) continue;
    if (!(newest.get(r.studentId)?.recordsDate > r.recordsDate)) newest.set(r.studentId, r);
  }
  return newest;
}

// How many classes each student failed in the terms before the last one, for those with a result.
function failedBefore(records, lastTerm) {
  const newest = new Map(); // the date of the newest records in each term
  for (const r of records) if (r.type === "prediction" && !(newest.get(r.term) > r.recordsDate)) newest.set(r.term, r.recordsDate);
  const failed = new Map();
  for (const r of records) {
    const last = lastTerm.get(r.studentId);
    if (r.type !== "outcome" || !last || !(newest.get(r.term) < newest.get(last.term))) continue;
    if (!failed.has(r.studentId)) failed.set(r.studentId, new Map());
    failed.get(r.studentId).set(r.term, r.coursesFailed); // the newest answer comes last
  }
  return (studentId) => {
    const known = [...(failed.get(studentId)?.values() ?? [])].filter((n) => n !== null);
    return known.length ? known.reduce((sum, n) => sum + n, 0) : null;
  };
}

// Each student's last records from before these, in the same term.
export function lastBefore(records, { term, recordsDate }) {
  const last = new Map();
  for (const r of records) {
    if (r.type !== "prediction" || r.term !== term || r.recordsDate >= recordsDate) continue;
    if (!(last.get(r.studentId)?.recordsDate > r.recordsDate)) last.set(r.studentId, r);
  }
  return last;
}

// The roster as scoring should see it: with the counselor's answers about very low grades, with
// grades from before they started over, and with what the work file has from last term. Whatever
// the files opened say themselves comes first.
// The roster read from the files is left as it was.
export function forThisTerm(roster, records) {
  const checks = checksIn(records, roster.settings.term);
  const lastTerm = lastTermIn(records, roster.settings);
  const failedEarlier = failedBefore(records, lastTerm);
  const earlierOf = earlierMarks(records, roster.settings);
  const inFiles = roster.students.some((s) => s.courses.some((c) => c.earlier));
  const checked = (studentId) => (course) => {
    const earlier = inFiles ? (course.earlier ?? []) : earlierOf(studentId, course.name);
    const known = { right: { ...course, confirmed: true }, mistake: { ...course, mark: null } }[checkOf(checks, studentId, course)] ?? course;
    return earlier.length ? { ...known, earlier } : known;
  };
  const history = ({ studentId, prior }) => {
    const last = lastTerm.get(studentId);
    if (!last) return prior;
    const outcome = outcomeFor(records, studentId, last.term);
    const missed = absenceRate(last.inputs, last.inputs.schoolDaysElapsed);
    const before = failedEarlier(studentId);
    return {
      ...prior,
      // A 9th grader who was here last term repeats the grade, or came during the year.
      ...(prior.fromMiddleSchool && last.inputs.gradeLevel >= 9 && { fromMiddleSchool: false }),
      ...(before !== null && { failedEarlier: prior.failedEarlier ?? before }),
      attendanceRate: prior.attendanceRate ?? (missed === null ? null : Number((1 - missed).toFixed(4))),
      failedClasses: prior.failedClasses ?? outcome?.coursesFailed ?? null,
      courses: prior.courses?.length ? prior.courses : (outcome?.courses ?? marksIn(last.inputs).filter((c) => c.mark !== null)),
    };
  };
  return { ...roster, students: roster.students.map((s) => ({ ...s, courses: s.courses.map(checked(s.studentId)), prior: history(s) })) };
}

export function addCheck(records, { studentId, term, course, mark, verdict }) {
  records.push({ ...stamp("check"), term, studentId, course, mark, verdict });
}

// One prediction for every student, including those with no signs and those with too little
// data. Without them, nobody could later count the students the tool missed.
export function addPredictions(records, roster, scored) {
  const { term, termEnds, recordsDate, schoolDays, passingMark, periodOver, wholeYear, trimester } = roster.settings;
  const period = periodDays(roster.settings);
  const byId = new Map(records.filter((r) => r.type === "prediction").map((r) => [r.id, r]));
  const { scorer, target, rules, listLength } = scored;

  roster.students.forEach((student, i) => {
    const { level, order, flagged, keptPlace, score, reach, beyond, risk, attendance, reasons, missing, checkMarks } = scored.results[i];
    const inputs = { ...forScoring(student), schoolDaysElapsed: schoolDays, ...(period !== null && { periodDays: period }), ...(periodOver && { periodOver }), ...(wholeYear && { wholeYear }), ...(trimester && { trimester }), passingPercent: passingMark };
    const same = (r) => JSON.stringify([r.term, r.inputs, r.rules]) === JSON.stringify([term, inputs, rules]);

    // The id is built from its contents, so opening the same file again adds nothing.
    // A corrected file for the same date is kept as a new version.
    const base = JSON.stringify([student.studentId, recordsDate, scorer.id, scorer.version]);
    let id = base;
    let supersedes = null;
    for (let n = 2; byId.has(id); n++) {
      if (same(byId.get(id)) && !byId.has(`${base}#${n}`)) return;
      supersedes = id;
      id = `${base}#${n}`;
    }
    records.push({
      type: "prediction",
      id,
      supersedes,
      madeOn: now(),
      recordsDate,
      term,
      studentId: student.studentId,
      scorer,
      target,
      outcomeDue: termEnds || null,
      rules,
      // How long the list was when `flagged` was decided.
      listLength,
      inputs,
      output: { level, order, flagged, keptPlace, score, reach, beyond, risk, attendance, reasons: reasons.map((r) => r.code), missing, checkMarks },
      shownOn: null, // see markShown
      helpAlreadyActive: helpAlreadyActive(records, student.studentId, term),
    });
  });
}

// Filled in when the student is first listed on the page for the week or opened.
export function markShown(prediction) {
  if (prediction) prediction.shownOn ??= now();
}

export function addHelp(records, { studentId, term, startedOn, kind, status, note }) {
  const predictionId = predictionFor(records, studentId, term)?.id ?? null;
  records.push({ ...stamp("help"), startedOn, term, studentId, kind, status: kind === "none" ? null : status, note, predictionId });
}

export function addReview(records, { studentId, term, verdict }) {
  const predictionId = predictionFor(records, studentId, term)?.id ?? null;
  records.push({ ...stamp("review"), term, studentId, predictionId, verdict, note: "" });
}

// A changed answer is added, not overwritten. The newest one counts. `courses` has the final grades
// when they came from a file.
export function addOutcome(records, { studentId, term, termEnds, result, coursesFailed, coursesTaken, courses, source = "counselor" }) {
  const prediction = predictionFor(records, studentId, term);
  const supersedes = outcomeFor(records, studentId, term)?.id ?? null;
  records.push({ ...stamp("outcome"), supersedes, term, periodEnd: termEnds || null, studentId, target: prediction?.target ?? null, result, coursesFailed, coursesTaken, ...(courses && { courses }), source });
}

// `lock` is the password's key, null for a counselor who wants no password, or undefined while nobody was asked.
export function toWorkFile({ roster, records, sample, perWeek, learned = null, lock }) {
  // Each set of rules is written once, and predictions give its position in the list.
  const rules = [];
  const position = new Map();
  const place = (set) => {
    if (!position.has(set)) {
      const text = JSON.stringify(set);
      const same = rules.findIndex((r) => JSON.stringify(r) === text);
      position.set(set, same >= 0 ? same : rules.push(set) - 1);
    }
    return position.get(set);
  };
  const lean = records.map((r) => (r.type === "prediction" ? { ...r, rules: place(r.rules) } : r));
  return JSON.stringify({ format: FORMAT, formatVersion: FORMAT_VERSION, savedAt: now(), ...(lock === null && { withoutPassword: true }), sample, perWeek, learned, roster, rules, records: lean });
}

export function fromWorkFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new FileProblem("This saved work file is damaged and could not be opened.");
  }
  if (data?.format !== FORMAT) throw new FileProblem("This is not a work file saved from this site.");
  if (data.formatVersion !== FORMAT_VERSION && data.formatVersion !== 1) throw new FileProblem("This work file was saved by a different version of the site and cannot be opened here.");
  const learned = data.learned ?? null;
  if (!validRoster(data.roster) || !Array.isArray(data.records) || !data.records.every(validRecord) || !(learned === null || validLearned(learned))) {
    throw new FileProblem("This saved work file is damaged and could not be opened.");
  }
  for (const r of data.records) {
    if (typeof r.rules !== "number") continue;
    r.rules = data.rules?.[r.rules];
    if (!r.rules) throw new FileProblem("This saved work file is damaged and could not be opened.");
  }
  const work = { roster: data.roster, records: data.records, sample: data.sample === true, perWeek: validPerWeek(data.perWeek) ? data.perWeek : PER_WEEK, learned };
  return data.withoutPassword === true ? { ...work, lock: null } : work;
}

const text = (...values) => values.every((v) => typeof v === "string");
const number = (...values) => values.every(Number.isFinite);
const numberOrNull = (...values) => values.every((v) => v === null || Number.isFinite(v));
const yesOrNo = (value) => value === undefined || typeof value === "boolean";
const validTrimester = (value) => [undefined, null, 1, 2, 3].includes(value);
const validMark = (mark) => text(mark) || numberOrNull(mark);
const validCourse = (c) => text(c?.name) && validMark(c.mark) && (c.earlier === undefined || (Array.isArray(c.earlier) && c.earlier.every(validMark)));
const validFacts = (s) =>
  text(s?.studentId) && numberOrNull(s.gradeLevel, s.daysEnrolled, s.daysAbsent, s.attendanceRate) && Array.isArray(s.courses) && s.courses.every(validCourse);

const validMissing = (w) => text(w?.course) && number(w.count) && Array.isArray(w.newest) && w.newest.every((n) => text(n?.name, n.due ?? ""));

// What learnFrom() in learning.js returned.
function validLearned({ version, wholeYear, trimester, from, higher, sharper, together, tested: t, used }) {
  return (
    text(version, t?.name) &&
    Array.isArray(from) &&
    text(...from) &&
    number(higher, sharper, together, t.students, t.failed, t.gain, t.error) &&
    [t.before, t.after].every((x) => number(x?.expected, x?.named, x?.right) && numberOrNull(x.f1)) &&
    yesOrNo(wholeYear) &&
    validTrimester(trimester) &&
    typeof used === "boolean" &&
    typeof t.better === "boolean"
  );
}

function validRoster(r) {
  const s = r?.settings;
  return (
    text(s?.term, s?.termStarts ?? "", s?.termEnds, s?.recordsDate) &&
    [s.absentCodes, s.failCodes].every((codes) => Object.values(codes ?? {}).every((v) => typeof v === "boolean")) &&
    Number.isFinite(s.passingMark) &&
    yesOrNo(s.wholeYear) &&
    validTrimester(s.trimester) &&
    yesOrNo(s.gpaOutOf100) &&
    (s.begun === false || text(s.begun ?? "")) &&
    numberOrNull(s.schoolDays, s.termDays ?? null) &&
    Array.isArray(restartsOf(s)) &&
    text(...restartsOf(s)) &&
    typeof r.has?.grades === "boolean" &&
    typeof r.has.attendance === "boolean" &&
    Array.isArray(r.issues) &&
    text(...r.issues) &&
    Array.isArray(r.students) &&
    r.students.length > 0 &&
    r.students.every((x) => text(x?.name) && validFacts(x) && (x.missingWork === undefined || (Array.isArray(x.missingWork) && x.missingWork.every(validMissing))))
  );
}

function validRecord(r) {
  if (!text(r?.id, r?.studentId, r?.term)) return false;
  if (r.type === "help") return text(r.startedOn, r.note) && Object.hasOwn(HELP_KINDS, r.kind) && (r.status === null || Object.hasOwn(HELP_STATUS, r.status));
  if (r.type === "outcome") return Object.hasOwn(RESULTS, r.result) && numberOrNull(r.coursesFailed, r.coursesTaken) && (r.courses === undefined || (Array.isArray(r.courses) && r.courses.every(validCourse)));
  if (r.type === "review") return Object.hasOwn(VERDICTS, r.verdict);
  if (r.type === "check") return validCourse({ name: r.course, mark: r.mark }) && Object.hasOwn(CHECKS, r.verdict);
  return r.type === "prediction" && text(r.recordsDate, r.scorer?.id, r.scorer?.version, r.output?.level) && validFacts(r.inputs) && Number.isFinite(r.inputs.passingPercent) && validTrimester(r.inputs.trimester) && numberOrNull(r.inputs.schoolDaysElapsed, r.inputs.periodDays ?? null);
}
