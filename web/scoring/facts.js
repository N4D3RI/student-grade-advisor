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
  "courses_close",
  "prior_gpa",
  "middle_school_gpa",
  "prior_attendance_rate",
  "prior_failed_classes",
  "marked_share",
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

// How far a letter sits above the passing mark, for ranking only. Letters hide
// the exact percent, so these are the middle of the usual ten-point bands.
const LETTER_MARGIN = { A: 35, B: 25, C: 15, D: 5, E: -10, F: -10 };

/** Last year's GPA, up to 5, as the percent it usually stands for: 3.0 is 85, 2.0 is 75. */
const gpaPercent = (gpa) => 55 + 10 * gpa;

/**
 * Read one mark. Returns { margin, percent }, or null when it is unusable.
 * margin is points above passing, negative when failing. percent is null for
 * letters.
 */
export function markMargin(raw, passingPercent) {
  if (typeof raw === "string") {
    const text = raw.trim();
    const letter = LETTER.exec(text);
    if (letter) {
      const grade = letter[1].toUpperCase();
      const sign = grade === "F" || grade === "E" ? 0 : text.endsWith("+") ? 3 : text.endsWith("-") ? -3 : 0;
      return { margin: LETTER_MARGIN[grade] + sign, percent: null };
    }
    raw = /^\d+(\.\d+)?\s*%?$/.test(text) ? parseFloat(text) : null;
  }
  // Extra credit can pass 100. Far beyond that is points, not a percent.
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 120) return null;
  if (typeof passingPercent !== "number" || !Number.isFinite(passingPercent)) return null;
  return { margin: raw - passingPercent, percent: raw };
}

const LETTERS = Object.entries(LETTER_MARGIN).filter(([letter]) => letter !== "E").flatMap(([letter, margin]) =>
  (letter === "F" ? [["F", margin]] : [[`${letter}-`, margin - 3], [letter, margin], [`${letter}+`, margin + 3]]));
const closestLetter = (margin) =>
  LETTERS.reduce((a, b) => (Math.abs(b[1] - margin) < Math.abs(a[1] - margin) ? b : a))[0];

const usableMarks = (marks, passingPercent) =>
  (Array.isArray(marks) ? marks : []).filter((mark) => markMargin(mark, passingPercent));

/**
 * One mark for the semester so far. Some schools start marks over every quarter
 * or six weeks and average them at the end, so each finished one counts once.
 * The current one counts for less until it has enough school days behind it, or
 * its grading period is over. Without finished ones this is the mark itself.
 */
export function semesterMark({ mark, earlier }, { periodDays, periodOver, passingPercent }, { fullPeriodDays }) {
  const finished = usableMarks(earlier, passingPercent);
  if (finished.length === 0) return mark;
  const parts = finished.map((m) => ({ ...markMargin(m, passingPercent), weight: 1 }));
  const now = markMargin(mark, passingPercent);
  if (now) parts.push({ ...now, weight: periodOver === true ? 1 : Math.min(1, (periodDays ?? fullPeriodDays) / fullPeriodDays) });
  const total = (value) => parts.reduce((sum, part) => sum + part.weight * value(part), 0);
  const margin = total((part) => part.margin) / total(() => 1);
  return parts.every(({ percent }) => percent === null) ? closestLetter(margin) : Math.round(margin + passingPercent);
}

/**
 * Classify one mark as "failing", "low", "fine", or null when unreadable.
 * "low" means passing, but within lowMargin points of the passing mark.
 */
export function readMark(raw, passingPercent, lowMargin) {
  const read = markMargin(raw, passingPercent);
  if (!read) return null;
  return read.margin < 0 ? "failing" : read.margin < lowMargin ? "low" : "fine";
}

/**
 * The average percent needed on the rest of the term's work to end at the
 * passing mark, rounded up. Over 100 means it is out of reach on averages
 * alone. Assumes graded work is spread evenly over the term, which is only
 * roughly true, so it is a talking point and not a promise.
 */
export function neededToPass(percent, passingPercent, elapsed, termDays) {
  if (percent === null || elapsed === null || elapsed <= 0 || elapsed >= termDays) return null;
  const needed = (passingPercent * termDays - percent * elapsed) / (termDays - elapsed);
  // Trim binary leftovers first, so exactly 63 does not round up to 64.
  return Math.max(0, Math.ceil(Number(needed.toFixed(6))));
}

/**
 * Count courses whose margin passes a test. A course with no usable mark could be
 * anything, so it widens the range. A stray blank is normal early in a term,
 * so once enough courses have marks the count is taken from those, and the
 * blanks are still listed in `missing` for the counselor to see.
 */
function countRange(courses, isOne, minMarkedShare) {
  if (courses.length === 0) return UNKNOWN;
  const count = courses.filter((course) => course.read && isOne(course.read.margin)).length;
  const blank = courses.filter((course) => !course.read).length;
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

/** One class can be "Algebra 1A" in the fall and "ALGEBRA 1B" or "Algebra 1 S2" in the spring. */
const sameClass = (name) => String(name ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
  .replace(/ (s|sem|semester|term) ?[12]$/, "").replace(/(?<=[0-9 ])[ab]$/, "").trim();

/**
 * Last semester's marks: what is usual for the student, each class's own mark,
 * and the classes failed. They are optional, so blanks are not reported.
 */
function readLastTerm(listed, passingPercent) {
  const marked = (Array.isArray(listed) ? listed : [])
    .map(({ name = null, mark }) => ({ name, mark, margin: markMargin(mark, passingPercent)?.margin }))
    .filter(({ margin }) => margin !== undefined);
  const byClass = new Map(marked.map(({ name, margin }) => [sameClass(name), margin]));
  byClass.delete("");
  return {
    marked,
    average: marked.length === 0 ? null : marked.reduce((sum, { margin }) => sum + margin, 0) / marked.length,
    marginIn: (name) => byClass.get(sameClass(name)) ?? null,
    failed: marked.filter(({ margin }) => margin < 0).sort((a, b) => a.margin - b.margin).map(({ name, mark }) => ({ name, mark })),
  };
}

/**
 * How often each class was failed last semester, by everyone on the roster.
 * Some classes are harder than others, and that is all there is to go on for a
 * student who is new to one and has no mark in it yet.
 */
export function classesBefore(students, passingPercent) {
  const all = { marked: 0, failed: 0 };
  const classes = new Map();
  for (const { prior } of students) {
    for (const { name, margin } of readLastTerm(prior?.courses, passingPercent).marked) {
      const key = sameClass(name);
      if (!classes.has(key)) classes.set(key, { marked: 0, failed: 0 });
      for (const count of [all, classes.get(key)]) {
        count.marked += 1;
        count.failed += Number(margin < 0);
      }
    }
  }
  classes.delete("");
  return { all, classes };
}

/**
 * Marks worth checking before anyone acts on them: very low, while most of the
 * student's other marks pass. Two others are needed to compare with. A real
 * zero looks the same, so the counselor is asked, and `confirmed` settles it.
 */
function marksToCheck(courses, checkBelow) {
  const read = courses.filter((course) => course.read);
  return read.filter((course) => {
    if (course.confirmed || (course.now?.percent ?? checkBelow) >= checkBelow || course.read.margin >= 0) return false;
    const others = read.filter((other) => other !== course);
    return others.length >= 2 && others.filter((o) => o.read.margin >= 0).length > others.length / 2;
  });
}

/** The average so far with every school day counted the same, or null when part of it is not known. */
function averageSoFar({ now, read, finished }, elapsed, periodDays, passingPercent) {
  if (periodDays === null) return finished.length === 0 ? read.percent : null;
  const percents = finished.map((mark) => markMargin(mark, passingPercent).percent);
  if (elapsed === null || percents.length === 0 || percents.includes(null) || now?.percent === null) return null;
  const before = percents.reduce((sum, percent) => sum + percent, 0) / percents.length;
  return (before * (elapsed - periodDays) + (now?.percent ?? before) * periodDays) / elapsed;
}

export function studentFacts(student, context, settings) {
  const { lowMargin, closeMargin, minMarkedShare } = settings;
  const missing = [];
  const attendance = readAttendance(student, context, missing);
  const elapsed = readNumber(context.schoolDaysElapsed, "schoolDaysElapsed", 0, 400, []);
  const termDays = readNumber(context.termDays, "termDays", 1, 400, []) ?? settings.termDays;
  // Only a number when marks started over after the semester began.
  const given = readNumber(context.periodDays, "periodDays", 0, 400, []);
  const periodDays = given !== null && given < (elapsed ?? Infinity) ? given : null;

  const listed = Array.isArray(student.courses) ? student.courses : [];
  if (listed.length === 0) missing.push({ field: "courses", reason: "not_given" });
  const courses = listed.map(({ name = null, mark, confirmed = false, earlier }) => {
    const now = markMargin(mark, context.passingPercent);
    const finished = usableMarks(earlier, context.passingPercent);
    // No mark yet this quarter is normal, as long as there is one from before.
    if (!now && !(notGiven(mark) && finished.length > 0)) {
      missing.push({
        field: "mark", course: name, reason: notGiven(mark) ? "not_given" : "not_usable",
      });
    }
    const soFar = semesterMark({ mark, earlier }, { periodDays, periodOver: context.periodOver, passingPercent: context.passingPercent }, settings);
    return { name, mark, soFar, now, finished, read: markMargin(soFar, context.passingPercent), confirmed: confirmed === true };
  });
  // Once a grading period is over its marks are final, and a very low one is there to stay.
  const doubtful = context.periodOver === true ? [] : marksToCheck(courses, settings.checkBelow);

  const prior = student.prior ?? {};
  const gpa = readNumber(prior.gpa, "prior.gpa", 0, 5, missing);
  const priorRate = readNumber(prior.attendanceRate, "prior.attendanceRate", 0, 1, missing);
  const failedClasses = readNumber(prior.failedClasses, "prior.failedClasses", 0, 20, missing);
  // Few schools have this one at hand, so it is not reported as missing.
  const failedEarlier = readNumber(prior.failedEarlier, "prior.failedEarlier", 0, 80, []);
  const lastTerm = readLastTerm(prior.courses, context.passingPercent);
  // A number that was given wins over counting last semester's failing marks.
  const failedBefore = failedClasses !== null || lastTerm.average === null
    ? { failedClasses } : { failedClasses: lastTerm.failed.length, classes: lastTerm.failed };

  // How many failed a class last semester, and how many would have if it were like
  // the others. What is usual comes from everyone else's marks, so that a worse
  // record never makes a student's own classes look easier.
  const { all, classes: before } = context.classesBefore ?? {};
  const pastOf = (name) => {
    const past = before?.get(sameClass(name));
    const others = past ? all.marked - lastTerm.marked.length : 0;
    return others > 0 ? { failed: past.failed, expected: (past.marked * (all.failed - lastTerm.failed.length)) / others } : null;
  };

  const failing = (margin) => margin < 0;
  const low = (margin) => margin >= 0 && margin < lowMargin;
  const close = (margin) => margin >= 0 && margin < closeMargin;
  const count = (isOne) => countRange(courses, isOne, minMarkedShare);
  const having = (isOne) => ({
    courses: courses
      .filter(({ read }) => read && isOne(read.margin))
      .sort((a, b) => a.read.margin - b.read.margin)
      .map((course) => ({
        name: course.name,
        mark: course.soFar,
        // Where marks start over: the finished ones, then the current one.
        ...(course.finished.length > 0 && { periods: [...course.finished, ...(course.now ? [course.mark] : [])] }),
        needed: neededToPass(averageSoFar(course, elapsed, periodDays, context.passingPercent), context.passingPercent, elapsed, termDays),
      })),
    graded: courses.filter(({ read }) => read).length,
  });
  const known = (value) => (value === null ? UNKNOWN : exactly(value));
  const middleSchool = prior.fromMiddleSchool === true;

  // The share of the semester's work behind a mark. Half is assumed when nobody said how
  // far along it is. A mark that started over, with nothing from before, rests on little.
  const gone = elapsed === null ? 0.5 : Math.min(1, elapsed / termDays);
  const earlierKnown = courses.some(({ finished }) => finished.length > 0);
  const restsOn = ({ read, finished }) =>
    (periodDays === null || finished.length > 0 || (!read && earlierKnown) ? gone : Math.min(gone, periodDays / termDays));

  return {
    missing,
    checkMarks: doubtful.map(({ name, mark }) => ({ name, mark })),
    // One entry for every class, as points above passing. null where there is no mark.
    classes: courses.map((course) => ({
      margin: course.read?.margin ?? null, check: doubtful.includes(course), last: lastTerm.marginIn(course.name),
      past: pastOf(course.name), gone: restsOn(course),
    })),
    // What is usual for the student from before this semester, as points above passing, and
    // what else says how this one tends to go. null where it is not known.
    history: {
      gpa: gpa === null ? null : gpaPercent(gpa) - (Number.isFinite(context.passingPercent) ? context.passingPercent : 60),
      last: lastTerm.average,
      gradeLevel: [9, 10, 11, 12].includes(student.gradeLevel) ? student.gradeLevel : null,
      absent: priorRate === null ? null : 1 - priorRate, // the share of last year's days that were missed
      failedEarlier, // classes failed before last semester
      middleSchool, // whether the GPA and marks above are from middle school
    },
    // Share of the term still to come.
    remaining: 1 - gone,
    // The school days this semester's absence rate rests on: none when it is not known, and
    // half a semester when nobody said.
    daysKnown: attendance.values === null ? 0 : attendance.values.daysEnrolled ?? termDays / 2,
    facts: {
      days_absent: attendance.days,
      absence_rate: attendance.rate,
      courses_failing: count(failing),
      courses_low: count(low),
      courses_close: count(close),
      prior_gpa: known(gpa),
      middle_school_gpa: middleSchool ? known(gpa) : UNKNOWN,
      prior_attendance_rate: known(priorRate),
      prior_failed_classes: known(failedBefore.failedClasses),
      // The share of this semester's classes that have a mark, 0 when no class is known.
      marked_share: exactly(courses.length > 0 ? courses.filter(({ read }) => read).length / courses.length : 0),
    },
    // What the counselor is shown as the evidence for each fact.
    evidence: {
      days_absent: attendance.values,
      absence_rate: attendance.values,
      courses_failing: having(failing),
      courses_low: having(low),
      courses_close: having(low),
      prior_gpa: { gpa, ...(middleSchool && { fromMiddleSchool: true }) },
      middle_school_gpa: { gpa, fromMiddleSchool: true },
      prior_attendance_rate: { attendanceRate: priorRate },
      prior_failed_classes: failedBefore,
    },
  };
}
