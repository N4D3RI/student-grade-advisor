// What changed between two sets of records for the same student in the same term.
// The cutoffs below are judgment calls. They label a change. They never affect scoring. On real records
// (see README.md) nearly the same share under each label went on to fail with 3 or 8 points instead of 5.

import { readMark } from "../scoring/facts.js";
import { markText } from "./advice.js";
import { marksIn } from "./periods.js";
import { lastBefore } from "./records.js";

const POINTS = 5; // percentage points in one class
const LETTER_STEPS = 2; // for example B to C+
const COMFORTABLE = 15; // points above passing. A fall from 97 to 91 is not a warning.
const NEW_ABSENCES = 2; // one missed day says little either way
const MISSED_RECENTLY = 0.1; // share of the school days since the last records
const DAYS_WITHOUT_ABSENCE = 5;

export const CHANGES = { newly_failing: "Newly failing", slipping: "Slipping", improving: "Improving" };
// A rise is good news and seldom enough by itself: 65 to 83 of 100 who rose and still were failing failed in the end.
export const STILL_FAILING = "A class that rose and is still failing usually needs more than that rise.";

const LETTERS = ["F", "D-", "D", "D+", "C-", "C", "C+", "B-", "B", "B+", "A-", "A", "A+"];
export const isFailing = (mark, passingPercent) => readMark(mark, passingPercent, 0) === "failing";
export const daysOf = (s) => s.daysEnrolled ?? s.schoolDaysElapsed;

const comfortable = (mark, passingPercent) => (typeof mark === "number" ? mark >= passingPercent + COMFORTABLE : /^[AB]/.test(mark));

// 1 for a clear rise, -1 for a clear drop, 0 for neither or when they cannot be compared.
function direction(before, now) {
  if (typeof before !== typeof now) return 0;
  const [difference, enough] =
    typeof now === "number" ? [now - before, POINTS] : [LETTERS.indexOf(now.replace("E", "F")) - LETTERS.indexOf(before.replace("E", "F")), LETTER_STEPS];
  return Math.abs(difference) >= enough ? Math.sign(difference) : 0;
}

// Absences since the earlier records, or null when day counts are not known for both.
export function absencesSince(before, now) {
  if (before.daysAbsent === null || now.daysAbsent === null) return null;
  const days = daysOf(now) - daysOf(before);
  const missed = now.daysAbsent - before.daysAbsent;
  return days > 0 && missed >= 0 && missed <= days ? { missed, days } : null;
}

// `before` and `now` are the inputs stored with a prediction. Returns { kind, notes, stillFailing } or null.
export function compare(before, now, passingPercent) {
  const notes = [];
  let stillFailing = false; // in a class that rose
  const add = (kind, text) => notes.push({ kind, text });

  const marksBefore = marksIn(before);
  for (const { name, mark } of marksIn(now)) {
    if (mark === null) continue;
    const old = marksBefore.find((c) => c.name === name)?.mark ?? null;
    const failing = isFailing(mark, passingPercent);
    if (old === null) {
      if (failing) add("newly_failing", `${name} is now failing at ${markText(mark)}`);
      continue;
    }
    const wasFailing = isFailing(old, passingPercent);
    const moved = direction(old, mark);
    const fromTo = `from ${markText(old)} to ${markText(mark)}`;
    if (failing && !wasFailing) add("newly_failing", `${name} went ${fromTo}`);
    else if (wasFailing && !failing) add("improving", `${name} is passing again, ${fromTo}`);
    else if (moved < 0 && !comfortable(mark, passingPercent)) add("slipping", `${name} fell ${fromTo}`);
    else if (moved > 0 && wasFailing) {
      add("improving", `${name} is still failing but rose ${fromTo}`);
      stillFailing = true;
    }
  }

  const since = absencesSince(before, now);
  if (since) {
    const { missed, days } = since;
    const earlier = before.daysAbsent / daysOf(before);
    // Someone who always misses a tenth has not changed, so it also has to be worse than before.
    if (missed >= NEW_ABSENCES && missed / days >= MISSED_RECENTLY && missed / days > earlier) add("slipping", `Missed ${missed} of the last ${days} school days`);
    else if (missed === 0 && days >= DAYS_WITHOUT_ABSENCE && before.daysAbsent >= NEW_ABSENCES && earlier >= MISSED_RECENTLY) add("improving", `No absences in the last ${days} school days`);
  }

  // With mixed news the worst comes first, and every note is still shown.
  const worstFirst = Object.keys(CHANGES);
  notes.sort((a, b) => worstFirst.indexOf(a.kind) - worstFirst.indexOf(b.kind));
  return notes.length ? { kind: notes[0].kind, notes: notes.map((n) => n.text), stillFailing } : null;
}

// Compares every student with their most recent earlier records in this term.
export function allChanges(records, { students, settings }) {
  const { term, recordsDate, passingMark } = settings;
  const earlier = lastBefore(records, settings);
  const current = new Map(records.filter((r) => r.type === "prediction" && r.term === term && r.recordsDate === recordsDate).map((r) => [r.studentId, r]));
  const byStudent = new Map();
  let since = null;
  for (const { studentId } of students) {
    const before = earlier.get(studentId);
    const now = current.get(studentId);
    if (!before || !now) continue;
    if (!since || before.recordsDate > since) since = before.recordsDate;
    const change = compare(before.inputs, now.inputs, passingMark);
    if (change) byStudent.set(studentId, { ...change, since: before.recordsDate });
  }
  const here = new Set(students.map((s) => s.studentId));
  const newest = [...earlier.values()].reduce((a, r) => (r.recordsDate > a ? r.recordsDate : a), "");
  const gone = [...earlier.values()].filter((r) => r.recordsDate === newest && !here.has(r.studentId)).map((r) => r.studentId);
  return { since, byStudent, gone };
}
