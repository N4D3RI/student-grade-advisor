// Some schools start grades from zero every quarter or six weeks, and average them at the end of the
// semester. This works out when that happened and what each class stood at before, so that a few days
// of new grades are not taken for the whole semester.

import { markMargin, semesterMark } from "../scoring/facts.js";
import { RULESET } from "../scoring/rules.js";
import { guessSchoolDays, termLength, weekdaysAfter } from "./schoolyear.js";

// When newer grades cannot be the earlier ones with more work added. From made-up schools: grades for
// the whole semester move by a median of 0 to 4 points between two files. After starting over they
// move by 8 to 9, and many are blank for some days.
const FIRST_DAY = 28; // school days. Grading periods that count toward a semester are not shorter.
const FEWEST = 30; // grades to compare
const BLANK = 0.1; // share of the earlier grades that are blank now
const MOVED = 4; // points, for the grade in the middle
const MOVED_PER_SHARE = 12; // the same, for each share of the time that is new
const SAME_RESTART = 20; // school days. A date closer than this to another one corrects it.
const LEAST = 10; // school days, see guessRestart

const day = 864e5;
const isoDay = (time) => new Date(time).toISOString().slice(0, 10);
const noon = (iso) => Date.parse(`${iso}T12:00Z`);

export const restartsOf = (settings) => settings.restarts ?? [];

// School days since grades last started over, or null when they cover the whole semester.
export function periodDays(settings) {
  const last = restartsOf(settings).at(-1);
  return last ? Math.max(1, weekdaysAfter(isoDay(noon(last) - day), settings.recordsDate)) : null;
}

export const withRestart = (dates, date) => (date ? [...dates.filter((d) => d < date && weekdaysAfter(d, date) >= SAME_RESTART), date] : []);

// A guess at the day the newest grading period began, when the files say which one it is. Never less
// than ten school days ago: new grades that count too little do more harm than ones that count too much.
export function guessRestart({ part, parts }, settings) {
  const passed = settings.recordsDate && (settings.schoolDays || guessSchoolDays(settings));
  if (!(part > 1) || !passed) return null;
  const each = termLength(settings) / parts;
  const days = Math.round(Math.max(LEAST, Math.min(each, passed - each * (part - 1))));
  let time = noon(settings.recordsDate);
  while (weekdaysAfter(isoDay(time - day), settings.recordsDate) < days) time -= day;
  return isoDay(time);
}

// Whether the newest grades are from a grading period that is over. Its grades are final, so a very low
// one is not work that still has to be entered. By date, when the file does not show it.
export function periodOver({ part, parts, ended }, settings) {
  const passed = settings.recordsDate && (settings.schoolDays || guessSchoolDays(settings));
  return part > 0 && (ended || passed >= (termLength(settings) / parts) * part);
}

// How long the term is when nobody said when it ends. null leaves it to scoring, which takes a semester.
export const usualTermDays = ({ wholeYear, trimester }) => (wholeYear ? 2 * RULESET.settings.termDays : trimester ? (2 / 3) * RULESET.settings.termDays : null);

// What scoring has to know about the records as a whole.
export const contextOf = (settings) => ({
  recordsDate: settings.recordsDate,
  schoolDaysElapsed: settings.schoolDays,
  termDays: settings.termDays ?? usualTermDays(settings),
  periodDays: periodDays(settings),
  periodOver: settings.periodOver === true,
  passingPercent: settings.passingMark,
});

// Each class with one mark for the semester so far. `inputs` are those stored with a prediction.
export const marksIn = (inputs) => inputs.courses.map((course) => ({ name: course.name, mark: semesterMark(course, inputs, RULESET.settings) }));

// A likely date grades started over, or null. `before` has each student's last earlier records.
export function restartSince(before, { students, settings }) {
  const { recordsDate, schoolDays, passingMark } = settings;
  const last = [...before.values()].reduce((date, r) => (r.recordsDate > date ? r.recordsDate : date), "");
  const soFar = periodDays(settings) ?? schoolDays;
  // Nothing to find when a restart since then is already known.
  if (!last || !(soFar >= FIRST_DAY) || restartsOf(settings).at(-1) > last) return null;

  const moves = [];
  let blank = 0;
  for (const { studentId, courses } of students) {
    const old = new Map(before.get(studentId)?.inputs.courses.map((c) => [c.name, markMargin(c.mark, passingMark)]));
    for (const { name, mark } of courses) {
      if (!old.get(name)) continue;
      const now = markMargin(mark, passingMark);
      if (now) moves.push(Math.abs(now.margin - old.get(name).margin));
      else blank++;
    }
  }
  const compared = moves.length + blank;
  if (compared < FEWEST) return null;
  const middle = moves.sort((a, b) => a - b)[Math.floor(moves.length / 2)] ?? 0;
  const newShare = Math.min(1, weekdaysAfter(last, recordsDate) / soFar);
  const found = blank / compared >= BLANK || (middle >= MOVED && middle >= MOVED_PER_SHARE * newShare);
  return found ? isoDay((noon(last) + noon(recordsDate)) / 2) : null;
}

// Blank grades this far into a semester can mean the same thing, when there are no earlier records.
export function mayHaveStartedOver({ students, settings }) {
  const courses = students.flatMap((s) => s.courses);
  return settings.schoolDays >= FIRST_DAY && courses.length >= FEWEST && courses.filter((c) => c.mark === null).length / courses.length >= BLANK;
}

// What each student's classes stood at in the grading periods of this term that are over, oldest first.
// The last records of a period stand for how it ended.
export function earlierMarks(records, settings) {
  const restarts = restartsOf(settings);
  const periods = restarts.map((end, i) => {
    const newest = new Map();
    for (const r of records) {
      if (r.type !== "prediction" || r.term !== settings.term || r.recordsDate >= end || r.recordsDate < (restarts[i - 1] ?? "")) continue;
      if (!(newest.get(r.studentId)?.recordsDate > r.recordsDate)) newest.set(r.studentId, r);
    }
    return newest;
  });
  return (studentId, name) => periods.map((newest) => newest.get(studentId)?.inputs.courses.find((c) => c.name === name)?.mark ?? null).filter((mark) => mark !== null);
}
