// Learns from semesters that are over how many students at a school end up failing a class.
// ../scoring/learn.js does the counting. This chooses which semesters to learn from and which one
// to try that out on. It never changes who comes first.

import { chanceOfFailing, learn, tryOut } from "../scoring/learn.js";
import { RULESET } from "../scoring/rules.js";
import { outlookOf } from "../scoring/score.js";
import { finalMarks } from "./backtest.js";
import { isFailing } from "./changes.js";
import { contextOf } from "./periods.js";
import { forScoring } from "./roster.js";
import { semesterOf } from "./schoolyear.js";

const FEWEST = 10; // students who failed, and who did not, before a semester can teach anything

// Where the classes of each student were heading, or null when there was too little to go on.
const headings = ({ students, settings }) => students.map((s) => outlookOf(forScoring(s), contextOf(settings), RULESET));

// A semester that is over, from the records partway through it and the final grades. It keeps no
// names, IDs or grades, only where each class seemed to be heading and whether the student failed one.
export function pastSemester(roster, finals) {
  const { recordsDate, passingMark } = roster.settings;
  const ended = finalMarks(finals);
  const heading = headings(roster);
  const cases = roster.students.flatMap(({ studentId }, i) => {
    const marks = ended.get(studentId);
    return heading[i] && marks ? [{ classes: heading[i], failed: marks.some((mark) => isFailing(mark, passingMark)) }] : [];
  });
  return { name: semesterOf(recordsDate), recordsDate, cases };
}

export function canTeach({ cases }) {
  const failed = cases.filter((c) => c.failed).length;
  return Math.min(failed, cases.length - failed) >= FEWEST;
}

// A second test of the same semester takes the place of the first.
export const withSemester = (semesters, semester) => [...semesters.filter((s) => s.name !== semester.name), semester].sort((a, b) => a.recordsDate.localeCompare(b.recordsDate));

// Learns from all semesters but the newest and tries that out on the newest. With only one, it tries
// out what was learned before, unless that came from the same semester. It is used only when it did
// better. Returns null when there is nothing to try out.
export function learnFrom(semesters, before = null) {
  const usable = semesters.filter(canTeach);
  const [newest, older] = [usable.at(-1), usable.slice(0, -1)];
  const known = before?.version === RULESET.version && newest && ![...before.from, before.tested.name].includes(newest.name) ? before : null;
  if (!older.length && !known) return null;
  const { higher, sharper, together } = older.length ? learn(older.flatMap((s) => s.cases)) : known;
  const tested = tryOut(newest.cases, { higher, sharper, together });
  return { version: RULESET.version, from: older.length ? older.map((s) => s.name) : known.from, higher, sharper, together, tested: { name: newest.name, ...tested }, used: tested.better };
}

export const isUsed = (learned) => learned?.used === true && learned.version === RULESET.version;

// How many of these students to expect to fail a class.
export function expectedToFail(roster, learned) {
  const known = headings(roster).filter(Boolean);
  return Math.round(known.reduce((sum, classes) => sum + chanceOfFailing(classes, learned), 0));
}
