// Turns one student's raw record into facts that rules can test.
//
// A fact is a range, { min, max }. When everything is known the two are equal.
// When something is missing the range covers every value it could still take:
// one failing course plus one with no mark could mean "1 to 2 failing".
// That lets a rule say "yes", "no" or "cannot tell" instead of treating a
// blank as a zero, which would quietly reassure people about students whose
// records are incomplete.

export const FACTS = Object.freeze([
  "days_absent",
  "absence_rate",
  "courses_failing",
  "courses_low",
  "prior_gpa",
  "prior_attendance_rate",
]);

// E is a failing mark in some districts, Seattle among them.
const LETTER = /^([ABCDEF])[+-]?$/i;

function exactly(value) {
  return { min: value, max: value };
}

const UNKNOWN = Object.freeze({ min: -Infinity, max: Infinity });

/** Read a number, or record why it cannot be used and return null. */
function readNumber(raw, field, low, high, missing) {
  if (raw === null || raw === undefined || raw === "") {
    missing.push({ field, reason: "not_given" });
    return null;
  }
  // Number("") and Number(" ") are 0, so blank text is caught here.
  const value = typeof raw === "string" && raw.trim() === "" ? NaN
    : typeof raw === "string" || typeof raw === "number" ? Number(raw) : NaN;
  if (!Number.isFinite(value) || value < low || value > high) {
    missing.push({ field, reason: "not_usable" });
    return null;
  }
  return value;
}

/**
 * Classify one mark as "failing", "low", "fine", or null when unreadable.
 * "low" means passing, but only just: a D, or a percent within lowMargin
 * points of the passing mark.
 */
export function readMark(raw, passingPercent, lowMargin) {
  if (typeof raw === "string") {
    const text = raw.trim();
    const letter = LETTER.exec(text);
    if (letter) {
      const grade = letter[1].toUpperCase();
      return grade === "F" || grade === "E" ? "failing" : grade === "D" ? "low" : "fine";
    }
    raw = /^\d+(\.\d+)?\s*%?$/.test(text) ? parseFloat(text) : null;
  }
  // Extra credit can pass 100. Far beyond that is points, not a percent.
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 120) return null;
  if (typeof passingPercent !== "number" || !Number.isFinite(passingPercent)) return null;
  if (raw < passingPercent) return "failing";
  return raw < passingPercent + lowMargin ? "low" : "fine";
}

/**
 * Count courses with a given standing. A course with no usable mark could be
 * anything, so it widens the range. A stray blank is normal early in a term,
 * so once enough courses have marks the count is taken from those, and the
 * blanks are still listed in `missing` for the counselor to see.
 */
function countRange(courses, standing, minMarkedShare) {
  if (courses.length === 0) return UNKNOWN;
  const count = courses.filter((course) => course.standing === standing).length;
  const blank = courses.filter((course) => course.standing === null).length;
  const enough = (courses.length - blank) / courses.length >= minMarkedShare;
  return { min: count, max: enough ? count : count + blank };
}

const notGiven = (raw) =>
  raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "");

/** Attendance from day counts, or from a percent when that is all there is. */
function readAttendance(student, context, missing) {
  const problems = [];
  const absent = readNumber(student.daysAbsent, "daysAbsent", 0, 400, problems);
  const rate = readNumber(student.attendanceRate, "attendanceRate", 0, 1, problems);
  const elapsed = readNumber(context.schoolDaysElapsed, "schoolDaysElapsed", 0, 400, []);
  const enrolled = notGiven(student.daysEnrolled)
    ? elapsed
    : readNumber(student.daysEnrolled, "daysEnrolled", 0, 400, problems);

  // A value that was given but cannot be used is always worth reporting.
  missing.push(...problems.filter((problem) => problem.reason !== "not_given"));

  if (absent !== null && enrolled !== null && absent <= enrolled) {
    return {
      days: exactly(absent),
      // A student who enrolled today has no attendance rate yet.
      rate: enrolled === 0 ? UNKNOWN : exactly(absent / enrolled),
      values: { rate: enrolled === 0 ? null : absent / enrolled, daysAbsent: absent, daysEnrolled: enrolled },
    };
  }
  if (absent !== null && enrolled !== null) {
    missing.push({ field: "daysAbsent", reason: "more_than_enrolled" });
  }
  if (rate !== null) {
    // Tidy the binary leftovers of 1 - 0.9, so 90% attendance is exactly 10%.
    const missed = Number((1 - rate).toFixed(6));
    return {
      // Exports round the percent, so the day count is rounded back.
      days: enrolled === null ? UNKNOWN : exactly(Math.round(missed * enrolled)),
      rate: exactly(missed),
      values: { rate: missed, daysAbsent: null, daysEnrolled: enrolled },
    };
  }
  if (!missing.some(({ field }) => field === "daysAbsent")) {
    missing.push({ field: "attendance", reason: "not_given" });
  }
  return { days: UNKNOWN, rate: UNKNOWN, values: null };
}

export function studentFacts(student, context, { lowMargin, minMarkedShare }) {
  const missing = [];
  const attendance = readAttendance(student, context, missing);

  const listed = Array.isArray(student.courses) ? student.courses : [];
  if (listed.length === 0) missing.push({ field: "courses", reason: "not_given" });
  const courses = listed.map(({ name = null, mark }) => {
    const standing = readMark(mark, context.passingPercent, lowMargin);
    if (standing === null) {
      missing.push({
        field: "mark", course: name, reason: notGiven(mark) ? "not_given" : "not_usable",
      });
    }
    return { name, mark, standing };
  });

  const prior = student.prior ?? {};
  const gpa = readNumber(prior.gpa, "prior.gpa", 0, 5, missing);
  const priorRate = readNumber(prior.attendanceRate, "prior.attendanceRate", 0, 1, missing);

  const having = (standing) => ({
    courses: courses.filter((c) => c.standing === standing).map(({ name, mark }) => ({ name, mark })),
    graded: courses.filter((c) => c.standing !== null).length,
  });

  return {
    missing,
    facts: {
      days_absent: attendance.days,
      absence_rate: attendance.rate,
      courses_failing: countRange(courses, "failing", minMarkedShare),
      courses_low: countRange(courses, "low", minMarkedShare),
      prior_gpa: gpa === null ? UNKNOWN : exactly(gpa),
      prior_attendance_rate: priorRate === null ? UNKNOWN : exactly(priorRate),
    },
    // What the counselor is shown as the evidence for each fact.
    evidence: {
      days_absent: attendance.values,
      absence_rate: attendance.values,
      courses_failing: having("failing"),
      courses_low: having("low"),
      prior_gpa: { gpa },
      prior_attendance_rate: { attendanceRate: priorRate },
    },
  };
}
