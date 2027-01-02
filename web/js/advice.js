// Turns reason codes into plain words, and suggests a next step. The steps come from what has helped high
// school students in trials of other programs ("What to do next" in web/README.md). A check-in by itself
// has not been shown to help, so every step leads to something else.

const classes = (n) => `${n} ${n === 1 ? "class" : "classes"}`;
export const markText = (mark) => (mark === null ? "No grade" : typeof mark === "number" ? `${mark}%` : mark);
// A GPA always shows a decimal, and no more than two: 2.0, 2.3, 2.33. At a school where it is out of 100
// it reads as it does there, down to the 55 that stands for a 0.
export const gpaText = (gpa, outOf100 = false) =>
  outOf100 ? (gpa > 0 ? String(Math.round((55 + 10 * gpa) * 10) / 10) : "55 or lower") : String(Math.round(gpa * 100) / 100).replace(/^\d+$/, "$&.0");
// Where grades start over each quarter, the mark is the semester so far, and `periods` has its parts.
const classText = ({ name, mark, periods }) => `${name} (${markText(mark)}${periods?.some((p) => p !== mark) ? `, from ${periods.map(markText).join(" and ")}` : ""})`;
const list = (courses) => courses.map(classText).join(", ");
export const listed = (names) => [names.slice(0, -1).join(", "), names.at(-1)].filter(Boolean).join(" and ");

export function absenceText({ rate, daysAbsent, daysEnrolled }) {
  if (rate === null) return "No attendance in these records";
  const percent = `${Math.round(rate * 1000) / 10}%`;
  return daysAbsent === null ? `Missed ${percent} of school days` : `Missed ${daysAbsent} of ${daysEnrolled} school days (${percent})`;
}

const WORDING = {
  failing_courses: (v) => `Failing ${v.courses.length} of ${classes(v.graded)}: ${list(v.courses)}`,
  missed_days: absenceText,
  close_to_failing: (v) => `Close to failing ${v.courses.length} of ${classes(v.graded)}: ${list(v.courses)}`,
  failed_last_term: (v, span) => (v.classes ? `Failing ${v.classes.length === 1 ? "grade" : "grades"} in ${classes(v.classes.length)} last ${span}: ${list(v.classes)}` : `Failed ${classes(v.failedClasses)} last ${span}`),
  low_start: (v, span, outOf100) => `${v.fromMiddleSchool ? "In middle school" : `Before this ${span}`}: ${gpaText(v.gpa, outOf100)} GPA${v.attendanceRate === undefined ? "" : ` and ${Math.round(v.attendanceRate * 1000) / 10}% attendance`}`,
};

// `span` is what a final grade covers, a semester, a trimester or a school year.
export const reasonText = (reason, span = "semester", gpaOutOf100 = false) =>
  Object.hasOwn(WORDING, reason.code) ? WORDING[reason.code](reason.values, span, gpaOutOf100) : "Another warning sign in these records";

// Before there are grades, new 9th graders without earlier ones can't be placed on the list. Returns
// what to do about it, or "" when that is a few at most.
export function unknownNewcomers(students) {
  const ninth = students.filter((s) => s.gradeLevel === 9);
  const unknown = ninth.filter(({ prior: p }) => p.gpa === null && p.failedClasses === null && !p.courses.length).length;
  if (unknown < 5 || unknown < ninth.length / 4) return "";
  return `There are no earlier grades for ${unknown === ninth.length ? `the ${unknown}` : `${unknown} of the ${ninth.length}`} students in grade 9, so the list can't place them yet. Ask their middle schools for last year's GPA and attendance, and open that file as well. On records from Chile, the first fifth of a list made from these two held 58% of the 9th graders who later failed the year.`;
}

// One line for each class that is failing or close to it. Scoring assumes work is spread
// evenly over the semester, so these are rough.
export function neededToPass(result) {
  const courses = result.reasons.flatMap((r) => r.values.courses ?? []);
  return courses
    .filter((c) => Number.isFinite(c.needed))
    .map((c) =>
      c.needed > 100
        ? `${c.name}: likely out of reach on the remaining work alone. Ask the teacher about make-up work or other options.`
        : `${c.name}: about ${c.needed}% on the remaining work`,
    );
}

// A mark that may be a mistake. It counts for less until someone says it is right.
export const checkText = ({ checkMarks }) =>
  checkMarks.length ? `Check with the teacher first: ${list(checkMarks)} ${checkMarks.length > 1 ? "are" : "is"} far below the other grades. This may be a mistake or work not entered yet.` : "";

// For example "attendance or grade in Art". `has` says what the files hold. What nobody has is said once above the list.
const ALL = { grades: true, attendance: true };
export function missingText({ missing }, has = ALL) {
  const ungraded = missing.filter((m) => m.course).map((m) => m.course);
  const parts = [];
  if (has.attendance && missing.some((m) => /absen|attend|enrolled|schoolDays/i.test(m.field) && !m.field.startsWith("prior"))) parts.push("attendance");
  if (has.grades && ungraded.length) parts.push(`grade in ${ungraded.join(", ")}`);
  else if (has.grades && missing.some((m) => m.field === "courses")) parts.push("class grades");
  return parts.join(" or ");
}

// For students too far behind for a check-in alone.
export const BEYOND = "Even much better work from here on would probably not be enough to pass every class.";

// The page never leads to another site, so a trial is named here and linked in the README.
const TRIALS = {
  family: "In a trial at 22 schools in West Virginia, students failed 27% fewer classes when their families got a text every week about missing work and missed classes (Bergman and Chan, 2021).",
  absences: "In a trial with 28,080 students, at least 10% fewer were chronically absent when their families were told how many days they had missed (Rogers and Feller, 2018).",
  team: "In a trial at 11 high schools, 29% of ninth graders failed a class where their teachers met about each of them and kept in touch with families, and 41% elsewhere (American Institutes for Research, 2019).",
};

const dueText = (due) => new Date(`${due}T12:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
// For example "4 in Algebra 1 and 1 in Art", and for one class "Algebra 1: 4, the newest are Quiz 2 and Essay".
export const missingWorkText = (work) => listed(work.map((w) => `${w.count}${w.course ? ` in ${w.course}` : ""}`));
export const missingWorkLine = ({ course, count, newest }) => {
  const names = newest.map(({ name, due }) => `${name}${due ? ` (due ${dueText(due)})` : ""}`);
  return `${course || "All classes"}: ${count === names.length ? listed(names) : `${count}${names.length ? `, the newest are ${listed(names)}` : ""}`}`;
};

// What to do next. Returns { text, why }, where `why` is the trial it rests on, if any. `span` is what a
// final grade covers, and `shown` says that the page shows which work is missing.
export function nextStep(result, has = ALL, span = "semester", shown = false) {
  const codes = new Set(result.reasons.map((r) => r.code));
  // Two or three days missed are no reason to start with attendance when there are grades to talk about.
  const absentOften = result.reasons.some((r) => r.code === "missed_days" && r.strength === "strong");
  const step = (text, why) => ({ text, why: TRIALS[why] ?? null });
  if (result.beyond) {
    return step(`Plan more than a check-in. Bring the student, the family and the teachers together${absentOften ? ", and start with what gets in the way of coming to school" : ""}. Choose one adult who follows up every week, and agree on which classes can still be passed and how to make up the others.`, "team");
  }
  if (codes.has("failing_courses")) {
    return absentOften
      ? step("Start with attendance. Ask the student what gets in the way of coming to school, and tell the family which days and classes were missed. Then pick one class to catch up in first.", "family")
      : step(`${shown ? "Go through the missing work with the student" : "Ask the teachers which work is missing"}. Tell ${shown ? "" : "the student and "}the family this week, and agree on what to hand in first.`, "family");
  }
  if (codes.has("close_to_failing") && !absentOften) {
    return step(shown ? "Go through the missing work with the student, and agree on what to hand in first. Tell the family before the next grades are posted."
      : "Ask the teacher what would move the grade up, and tell the student and the family before the next grades are posted.", "family");
  }
  if (codes.has("missed_days")) {
    return step("Ask the student what gets in the way of coming to school, and tell the family how many days were missed.", "absences");
  }
  // Signs from before this semester only.
  if (result.reasons.length) {
    return step(`Ask what got in the way last ${span} and how it is going now. Agree with the student and the family on how they will hear about missing work.`, "family");
  }
  if (result.level === "not_enough_data") {
    const missing = missingText(result, has);
    return step(missing ? `Find out why there is no usable ${missing} for this student. New or transferring students are often missing from exports.`
      : `There is too little to go on without ${has.grades ? "attendance" : "grades"}. Open newer records when you have them.`);
  }
  return step("Nothing in these records calls for a check-in. You may know something they do not show.");
}
