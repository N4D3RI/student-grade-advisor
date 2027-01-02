// Who to see this week. Scoring decides the order. This decides how far down it the week reaches,
// and when a student who has been seen gets another turn.

import { isFailing } from "./cells.js";
import { marksIn } from "./periods.js";

const SEEN = ["started", "completed", "declined"];

// The Monday of the week that holds this date, as YYYY-MM-DD.
export function weekStart(date) {
  const d = new Date(`${date}T12:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

// Scoring ranks two lists: signs in grades, and days missed. Those who need more than a check-in
// are left out of the first here, because the page has a list of their own for them.
export const byGrades = (result) => (result.beyond ? null : result.order);
export const byAttendance = (result) => result.attendance.order;
const compareBy = (rank) => (a, b) => (rank(a.result) ?? Infinity) - (rank(b.result) ?? Infinity);

export const inOrder = (a, b) => compareBy((r) => r.order)(a, b) || compareBy(byAttendance)(a, b) || a.student.name.localeCompare(b.student.name);

// How long a student steps aside after a check-in. A guess, picked with made-up schools: when students
// came back with every new file, ten check-ins a week went to the same few names all semester.
export const WEEKS_ASIDE = 6;

// From how many days on, and how many of 10 students on a list from records this old would no longer be
// on one from new records. Tests in scoring/README.md.
const OUTDATED = [[42, 7], [28, 6], [14, 5], [7, 3]];
export function outdated(recordsDate, today) {
  const days = (Date.parse(today) - Date.parse(recordsDate)) / 864e5;
  const [, others] = OUTDATED.find(([from]) => days >= from) ?? [];
  return others ? { weeks: Math.floor(days / 7), others } : null;
}

// True when the newest records show a class failing that was not failing when the student was seen.
function failsAnotherClass(before, now) {
  const failing = ({ inputs }) => marksIn(inputs).filter((c) => isFailing(c.mark, inputs.passingPercent)).map((c) => c.name);
  const then = new Set(failing(before));
  return failing(now).some((name) => !then.has(name));
}

// `entries` are { student, result }. Returns the entries for this week with `seenOn` filled in.
// A student seen in an earlier week steps aside so the next one gets a turn. With newer records,
// they come back after six weeks, sooner if they are failing another class, and also sooner
// if places are left over, those seen longest ago first.
export function weeklyPlan(entries, records, { recordsDate, term, perWeek, today, rank = byGrades }) {
  const monday = weekStart(today);
  const predictions = new Map();
  const newest = new Map();
  for (const r of records) {
    if (r.type !== "prediction" || r.term !== term) continue;
    predictions.set(r.id, r);
    newest.set(r.studentId, r);
  }
  const lastVisit = new Map();
  for (const r of records) {
    if (r.type !== "help" || r.term !== term || r.kind === "none" || !SEEN.includes(r.status) || r.startedOn > today) continue;
    if (!(lastVisit.get(r.studentId)?.startedOn > r.startedOn)) lastVisit.set(r.studentId, r);
  }
  const seenThisWeek = new Map([...lastVisit.values()].filter((r) => r.startedOn >= monday).map((r) => [r.studentId, r.startedOn]));
  const aside = new Map(); // students stepping aside, with the date they were seen
  for (const { studentId, startedOn, predictionId } of lastVisit.values()) {
    if (startedOn >= monday) continue;
    const weeks = (Date.parse(monday) - Date.parse(weekStart(startedOn))) / (7 * 864e5);
    const [before, now] = [predictions.get(predictionId), newest.get(studentId)];
    const back = startedOn < recordsDate && (weeks >= WEEKS_ASIDE || (before && now && failsAnotherClass(before, now)));
    if (!back) aside.set(studentId, startedOn);
  }

  // Everyone scoring has ranked, not only those it flagged, so the list can move on past students already seen.
  const ranked = entries.filter((e) => rank(e.result) !== null).sort((a, b) => compareBy(rank)(a, b) || inOrder(a, b));
  const visit = (e) => aside.get(e.student.studentId);
  const due = ranked.filter((e) => !visit(e));
  const early = ranked.filter((e) => visit(e) < recordsDate).sort((a, b) => visit(a).localeCompare(visit(b))).slice(0, Math.max(0, perWeek - due.length));
  const chosen = [...due.slice(0, perWeek), ...early].map((e) => ({ ...e, seenOn: seenThisWeek.get(e.student.studentId) ?? null }));
  const waiting = due.slice(perWeek);
  const last = waiting.length ? rank(chosen.at(-1).result) : null;
  return {
    chosen,
    waiting: waiting.length,
    // The cut between equal students is only alphabetical, so the page says so.
    tied: waiting.filter((e) => rank(e.result) === last).length,
    aside: ranked.length - due.length - early.length,
  };
}
