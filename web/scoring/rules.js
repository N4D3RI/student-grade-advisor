// The first rule set: will this student fail any class this semester?
//
// Status is "trial". No version of these rules has been tested on real student
// records. Most of the evidence is about ninth graders in large US districts
// before the pandemic, and no study was found that tested early-term cutoffs
// in grades 10 to 12. basis.kind is "guess" wherever a number is a judgement.
//
// Any change to a cutoff needs a new version, because stored predictions refer
// to it.

const SEATTLE = "https://www.seattleschools.org/wp-content/uploads/2021/07/9th-Grade-On-Track-Goal-EWIS-Research-Report.pdf";
const AIR = "https://www.air.org/sites/default/files/2021-06/District-Guide-for-Creating-Indicators-for-Early-Warning-Systems-2016.pdf";
const CHICAGO = "https://www.attendanceworks.org/wp-content/uploads/2015/01/5-Key-Findings-MG-Final.pdf";

export const RULESET = {
  id: "attendance-and-grades",
  version: "1",
  status: "trial",
  target: "fails_any_course_v1",
  settings: {
    // Guess: a percent mark this close above passing is treated like a D.
    lowMargin: 10,
    // Guess: "no signs" needs marks in at least this share of courses.
    minMarkedShare: 0.75,
  },
  rules: [
    {
      id: "failing_now",
      code: "failing_courses",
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
      id: "absent_tenth",
      code: "missed_days",
      strength: "some",
      required: true,
      when: [
        { fact: "absence_rate", op: "at_least", value: 0.1 },
        // Guess: one absence in the first days is not a pattern.
        { fact: "days_absent", op: "at_least", value: 2 },
      ],
      basis: {
        kind: "research",
        url: AIR,
        note: "AIR's guide uses 10% of instructional time for grades 9 to 12 and tells districts to check it on their own data. The two-day minimum is a guess.",
      },
    },
    {
      id: "absent_four_early",
      code: "missed_days",
      strength: "strong",
      required: false,
      grades: [9, 10, 11],
      toDay: 30,
      when: [{ fact: "days_absent", op: "at_least", value: 4 }],
      basis: {
        kind: "research",
        url: SEATTLE,
        note: "Half of ninth graders with 4 or more absences in the first six weeks ended off track, against 8% of the rest. Only ninth grade was studied, so grades 10 and 11 are provisional.",
      },
    },
    {
      id: "absent_tenth_later",
      code: "missed_days",
      strength: "strong",
      required: false,
      grades: [9, 10, 11],
      fromDay: 31,
      when: [{ fact: "absence_rate", op: "at_least", value: 0.1 }],
      basis: {
        kind: "guess",
        note: "The 10% cutoff is AIR's. Treating it as a strong sign after six weeks, and leaving seniors out because they miss far more school, are judgements.",
      },
    },
    {
      id: "absent_fifth",
      code: "missed_days",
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
  ],
};
