// The first rule set: will this student fail any class this semester?
//
// Status is "trial". The order of the list has been tested on past records from
// schools in China, Portugal and Brazil, and for the first day of a semester on
// transcripts from US high schools (see README.md). Nothing here has been tested at a
// US school once there are marks. Most of the evidence for the rules is about ninth
// graders in large US districts before the pandemic, and no study was found
// that tested early-term cutoffs in grades 10 to 12. basis.kind is "guess"
// wherever a number is a judgement.
//
// Any change to a cutoff needs a new version, because stored predictions refer
// to it.

const SEATTLE = "https://www.seattleschools.org/wp-content/uploads/2021/07/9th-Grade-On-Track-Goal-EWIS-Research-Report.pdf";
const AIR = "https://www.air.org/sites/default/files/2021-06/District-Guide-for-Creating-Indicators-for-Early-Warning-Systems-2016.pdf";
const PITTSBURGH = "https://files.eric.ed.gov/fulltext/ED614901.pdf";
const US_TRANSCRIPTS = "https://www.nlsinfo.org/content/cohorts/nlsy97";
const CHILE = "https://datosabiertos.mineduc.cl/rendimiento-por-estudiante-2/";
const CHICAGO = "https://www.attendanceworks.org/wp-content/uploads/2015/01/5-Key-Findings-MG-Final.pdf";

export const RULESET = {
  id: "attendance-and-grades",
  version: "15",
  status: "trial",
  target: "fails_any_course_v1",
  settings: {
    // Guess: within this many points of passing counts as a low mark, like a D.
    lowMargin: 10,
    // Guess: within this many points, one class alone is worth a check-in.
    closeMargin: 3,
    // Guess: "no signs" needs marks in at least this share of courses.
    minMarkedShare: 0.75,
    // Used when the school's own semester length is not given.
    termDays: 90,
    // Guess: list this share of students when the counselor has not chosen.
    listShare: 0.1,
    // Guess: a mark this low, when the student's other marks mostly pass, may
    // be a typing mistake or missing work entered as zero. The counselor is
    // asked to check it, and until then it counts for less (see doubt below).
    checkBelow: 20,
    // Where marks start over every quarter or six weeks, the current mark counts
    // as much as a finished one after this many school days, and less before.
    // From made-up schools, where 10 to 20 did about equally well.
    fullPeriodDays: 15,
    // Places on the check-in list kept for students failing exactly one class
    // they can still pass, who are otherwise crowded out by students failing
    // three or more. The share was chosen by the project's owner from tests on
    // made-up schools. "Can still pass" means needing no more than this
    // average on the remaining work, which is a guess.
    oneClass: { share: 0.3, maxNeeded: 95 },
    // How `reach` and `beyond` are worked out, see judge() in score.js. The
    // check-in list goes by these two: it starts with the students help could
    // still change the most for, which the project's owner chose over starting
    // with those most likely to fail. README.md compares the two.
    help: {
      // Points added to all work still to come when asking which classes could
      // still be passed. Not a measured effect of a check-in. 15 to 30 gave
      // similar lists, on real records and in made-up schools.
      points: 25,
      // Each class help would save counts 1, and getting through all of them
      // counts this much on top. A choice: 0 names fewer students who are close
      // to passing everything, 2 fewer who would fail without help.
      passesAll: 1,
      // From this chance of failing something even with that help, a student is
      // marked as needing more than a check-in.
      beyond: 0.9,
    },
    // How likely each class is to be failed. outlook() in score.js uses these.
    // They were set on made-up US schools together with half of the real records
    // described in README.md, then checked on the other half. Moving any one
    // of them by a quarter changes the results by less than half a point. In
    // grade points unless it says otherwise.
    urgency: {
      // Early marks drift toward the student's usual level. The pull toward it
      // is left / (1 + gone / settle), both as shares of the term, so 0.68
      // after a tenth, 0.32 after a third and 0.19 at midterm. A compromise: it
      // measured 0.36 at midterm in China and 0.12 to 0.13 in Brazil, and only
      // 0.12 to 0.15 after a third in Portugal and at a British university.
      settle: 0.3,
      history: 0.4, // share of the usual level from last year's GPA, or else last semester's marks
      // For a class the student also had last semester, the share of its usual
      // level that comes from its own mark then. In the Chinese records a class
      // moved toward that mark by 0.30 of the distance after a spring midterm,
      // and toward the student's other classes and GPA by 0.14 together.
      sameClass: 0.5,
      failedClass: 5, // off the usual level for each class failed last semester
      failedClassMax: 2, // and no more than this many are counted
      // Three things that move the level from GPA and last semester's marks, set on
      // half of the US high school transcripts described in README.md and checked on
      // the other half. One grade level, up or down from the middle of 9 to 12, was
      // worth 1.9 points there and 2.0 in Chile, where the same students were followed
      // for three years.
      gradeLevel: 2,
      // Off a GPA or marks from middle school, for a new ninth grader. Measured: 2.2 to
      // 2.3 in Chile, where 2 to 3 gave the best order. In Chicago grades in core classes
      // fell by a third of a grade point from eighth to ninth grade, and by twice that in
      // the other classes, which is 3 to 8 points here and includes the grade level above.
      middleSchool: 3,
      // Off it if all of last year was missed. Measured: 19 to 30 in the US. In Chile
      // 10 to 25 gave the best order. It counts for half once absenceDays school days of
      // this year are known, and for less after that. absenceFrom below applies here too.
      lastAbsence: 20,
      lastAbsenceMax: 0.4, // no more than this share counts
      // Off it for each class failed before last semester. Measured: 0.8 to 1.2 at US
      // schools with semesters, close to 0 at those with one grade a year.
      failedEarlier: 1,
      failedEarlierMax: 4, // and no more than this many are counted
      // For a student whose classes are not in the files: the median in the US high
      // school transcripts.
      usualClasses: 6,
      // Classes without a mark count for their number to this power: four for two,
      // nine for three. In the US college records, students with 3 to 8 classes
      // who were equally likely to fail each one failed something equally often,
      // which asks for 0. In the Chinese records more classes meant more risk,
      // and 0.5 did best.
      noMarkPower: 0.5,
      // Off a class without a mark, for a class that e times as many students as
      // usual failed last semester. It was set on the same records, where 6 did
      // nearly as well. A few failed classes are added to both counts, so that
      // one or two in a small class say little.
      hardClass: 8,
      hardClassSteady: 2,
      // Off the usual level if all days so far were missed, once many days are known. Set in
      // Chile, where 20 school days of absences were worth 12 to 14 points, 40 days 20 to 22
      // and 90 days 28 to 32, next to last year's average and with no marks known. Once
      // there are marks it only counts through the pull above. That fits Brazil, where
      // absences were worth 13 points beside the marks after a quarter of the year, 4 at
      // the middle and nothing after three quarters.
      absence: 40,
      absenceFrom: 0.05, // absences up to this share cost nothing
      absenceMax: 0.5, // no more than this share counts
      absenceDays: 20, // a rate counts for half after this many school days, and for more with every day after
      // How far a mark still moves: 3 points at the end, 12 at the start. At
      // midterm that is 7.5. Measured: 5.2 in China, 6.4 to 8.7 in Brazil, 9 at
      // a British university.
      floor: 3,
      spread: 9,
      // No class is ever more than this sure to be failed, so that one hopeless
      // class cannot outweigh two or three others.
      sure: 0.98,
      // Guess: nor is a mark that should be checked first. In the Chinese
      // records only about one in eight midterm zeros ended in a failed class.
      // In a US gradebook a very low mark is more likely to be real. Not used
      // when the grading period is over: in the Brazilian records 97% of such
      // marks at the end of a quarter ended in a failed class.
      doubt: 0.4,
    },
  },
  rules: [
    {
      id: "failing_now",
      code: "failing_courses",
      list: "grades",
      strength: "strong",
      required: true,
      when: [{ fact: "courses_failing", op: "at_least", value: 1 }],
      basis: {
        kind: "research",
        url: SEATTLE,
        note: "46% of ninth graders who ended off track had a failing mark or two Ds at the first quarter, against 7% of those on track. AIR's guide also uses one failure in any course for grades 9 to 12. Marks before the first quarter were not studied.",
      },
    },
    {
      id: "two_low_marks",
      code: "close_to_failing",
      list: "grades",
      strength: "some",
      required: false,
      when: [{ fact: "courses_low", op: "at_least", value: 2 }],
      basis: {
        kind: "research",
        url: SEATTLE,
        note: "Two or more Ds is the other half of the Seattle first-quarter measure. Ranking it below a failing mark is a judgement.",
      },
    },
    {
      id: "one_close_mark",
      code: "close_to_failing",
      list: "grades",
      strength: "some",
      required: false,
      when: [{ fact: "courses_close", op: "at_least", value: 1 }],
      basis: {
        kind: "guess",
        note: "No study was found for one mark just above passing. Without this, a student at 61% in one class is missed until they fail it.",
      },
    },
    {
      id: "failed_last_term",
      code: "failed_last_term",
      list: "grades",
      strength: "some",
      required: false,
      when: [{ fact: "prior_failed_classes", op: "at_least", value: 1 }],
      basis: {
        kind: "research",
        url: PITTSBURGH,
        note: "In Pittsburgh high schools, failing a course in the previous quarter caught 62% of students who failed one, and 66% of those flagged did fail. Machine learning did about the same. This rule uses the previous semester, which was not studied.",
      },
    },
    {
      id: "absent_twentieth",
      code: "missed_days",
      list: "attendance",
      strength: "some",
      required: true,
      when: [
        { fact: "absence_rate", op: "at_least", value: 0.05 },
        { fact: "days_absent", op: "at_least", value: 2 },
      ],
      basis: {
        kind: "guess",
        note: "Starts the attendance list well below the usual 10%, because a large California study found harm building steadily with no jump at a cutoff. The list is ordered by share of days missed, so the exact start matters little.",
      },
    },
    {
      id: "absent_tenth",
      code: "missed_days",
      list: "attendance",
      strength: "strong",
      required: false,
      grades: [9, 10, 11],
      when: [
        { fact: "absence_rate", op: "at_least", value: 0.1 },
        { fact: "days_absent", op: "at_least", value: 4 },
      ],
      basis: {
        kind: "research",
        url: AIR,
        note: "AIR's guide uses 10% of instructional time for grades 9 to 12. The four-day minimum comes from Seattle, where half of ninth graders with 4 or more absences in the first six weeks ended off track, against 8% of the rest. Seniors are left out because they miss far more school, which is a judgement.",
      },
    },
    {
      id: "absent_fifth",
      code: "missed_days",
      list: "attendance",
      strength: "strong",
      required: false,
      when: [
        { fact: "absence_rate", op: "at_least", value: 0.2 },
        { fact: "days_absent", op: "at_least", value: 4 },
      ],
      basis: {
        kind: "guess",
        note: "Lets a senior, or a student whose grade is unknown, still reach a strong sign. No study was found for this number.",
      },
    },
    {
      id: "low_start",
      code: "low_start",
      list: "grades",
      strength: "some",
      required: false,
      // Guess: about one quarter, after which this year's marks say more.
      toDay: 45,
      when: [
        { fact: "prior_gpa", op: "below", value: 2 },
        { fact: "prior_attendance_rate", op: "below", value: 0.95 },
      ],
      basis: {
        kind: "research",
        url: CHICAGO,
        note: "Eighth graders with a GPA below 2.0 and attendance below 95% had less than an even chance of being on track in ninth grade. Older grades were not studied.",
      },
    },
    {
      id: "low_gpa",
      code: "low_start",
      list: "grades",
      strength: "some",
      required: false,
      when: [
        { fact: "prior_gpa", op: "below", value: 2 },
        // Guess: once half of the classes have a mark, those say more. In the Chinese
        // records a low GPA still mattered with a third of them, and hardly with half.
        { fact: "marked_share", op: "below", value: 0.5 },
      ],
      basis: {
        kind: "research",
        url: US_TRANSCRIPTS,
        note: "On US high school transcripts 41% of the students with a GPA below 2.0 who had failed nothing the semester before went on to fail a class, against 27% of all students. With nothing but the GPA known it was 63%. Last year's attendance made little difference next to it.",
      },
    },
    {
      id: "low_middle_school_gpa",
      code: "low_start",
      list: "grades",
      strength: "some",
      required: false,
      when: [
        { fact: "middle_school_gpa", op: "below", value: 2.5 },
        // As above.
        { fact: "marked_share", op: "below", value: 0.5 },
      ],
      basis: {
        kind: "research",
        url: CHILE,
        note: "Grades fall from middle to high school. In Chile new ninth graders whose average in eighth grade stood for a GPA of 2.3 to 2.6 failed the year about as often as older students with one of 1.7 to 2.0.",
      },
    },
  ],
};
