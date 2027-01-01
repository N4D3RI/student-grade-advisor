// Turns reason codes into plain words, and suggests a next step.
// The suggestions are PLACEHOLDERS until the research on what helps is in. The one for students
// far behind follows the federal guide on dropout prevention (see web/README.md), which found
// moderate evidence for one adult who follows a student closely.

const classes = (n) => `${n} ${n === 1 ? "class" : "classes"}`;
export const markText = (mark) => (mark === null ? "No grade" : typeof mark === "number" ? `${mark}%` : mark);
// A GPA always shows a decimal, and no more than two: 2.0, 2.3, 2.33. At a school where it is out of 100
// it reads as it does there, down to the 55 that stands for a 0.
export const gpaText = (gpa, outOf100 = false) =>
  outOf100 ? (gpa > 0 ? String(Math.round((55 + 10 * gpa) * 10) / 10) : "55 or lower") : String(Math.round(gpa * 100) / 100).replace(/^\d+$/, "$&.0");
// Where grades start over each quarter, the mark is the semester so far, and `periods` has its parts.
const classText = ({ name, mark, periods }) => `${name} (${markText(mark)}${periods?.some((p) => p !== mark) ? `, from ${periods.map(markText).join(" and ")}` : ""})`;
const list = (courses) => courses.map(classText).join(", ");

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
  low_start: (v, span, outOf100) => `Before this ${span}: ${gpaText(v.gpa, outOf100)} GPA${v.attendanceRate === undefined ? "" : ` and ${Math.round(v.attendanceRate * 1000) / 10}% attendance`}`,
};

// `span` is what a final grade covers, a semester or a school year.
export const reasonText = (reason, span = "semester", gpaOutOf100 = false) =>
  Object.hasOwn(WORDING, reason.code) ? WORDING[reason.code](reason.values, span, gpaOutOf100) : "Another warning sign in these records";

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

export function nextStep(result, has = ALL) {
  const codes = new Set(result.reasons.map((r) => r.code));
  // Two or three days missed are no reason to start with attendance when there are grades to talk about.
  const absentOften = result.reasons.some((r) => r.code === "missed_days" && r.strength === "strong");
  if (result.beyond) {
    return `Plan more than a check-in. Meet with the student, family and teachers${absentOften ? ", starting with what gets in the way of coming to school" : ""}. Choose one adult to follow up every week, and agree on which classes can still be passed and how to make up the others.`;
  }
  if (codes.has("failing_courses")) {
    return absentOften
      ? "Meet with the student and start with attendance. Ask what has been getting in the way of coming to school, then pick one class to catch up in first."
      : "Ask the teacher what is behind the grade, such as missing work or test scores. Then agree on one thing the student can finish this week.";
  }
  if (codes.has("close_to_failing") && !absentOften) {
    return "Ask the teacher what would move the grade up, and check in with the student before the next grades are posted.";
  }
  if (codes.has("missed_days")) {
    return "Ask the student what has been getting in the way of coming to school, and whether family should be part of the conversation.";
  }
  if (result.reasons.length) return "Look through the records below and check in with the student.";
  if (result.level === "not_enough_data") {
    const missing = missingText(result, has);
    return missing ? `Find out why there is no usable ${missing} for this student. New or transferring students are often missing from exports.`
      : `There is too little to go on without ${has.grades ? "attendance" : "grades"}. Open newer records when you have them.`;
  }
  return "Nothing in these records calls for a check-in. You may know something they do not show.";
}
