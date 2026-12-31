# Check-in scoring

Decides which students a counselor should check in with, and why, from
attendance and current grades. It covers grades 9 to 12 and asks one question:
is this student likely to fail a class this semester?

It is plain JavaScript with no dependencies. It makes no network requests and
stores nothing.

**These rules are on trial.** They have not been tested on real student
records. `rules.js` gives the source of every cutoff and marks the guesses.

```js
import { scoreAll } from "./score.js";
import { RULESET } from "./rules.js";

const { scorer, target, rules, results } = scoreAll(students, context, RULESET);
```

**student**: `{ studentId, gradeLevel, daysEnrolled, daysAbsent, attendanceRate,
courses: [{ name, mark }], prior: { gpa, attendanceRate } }`. Rates run from 0 to
1. `gradeLevel` is a whole number. A mark is a percent or a letter. Use `null`
for anything unknown, never 0. Only `studentId` is required. Day counts are used
before `attendanceRate`, and `schoolDaysElapsed` stands in for a missing
`daysEnrolled`.

**context**: `{ recordsDate, schoolDaysElapsed, passingPercent }`.
`schoolDaysElapsed` counts school days since the period covered by the
attendance figures began.

**result**: `{ studentId, level, order, flagged, score, risk, reasons, missing }`

| field | meaning |
| --- | --- |
| `level` | `strong_signs`, `some_signs`, `no_signs` or `not_enough_data` |
| `order` | rank among flagged students, ties share a rank, `null` if not flagged |
| `score` | number of different signs found, not a probability |
| `risk` | always `null` until a version has been tested on real outcomes |
| `reasons` | `[{ code, rule, strength, values }]` |
| `missing` | inputs that were blank or unusable: `[{ field, reason, course? }]` |

| reason code | values |
| --- | --- |
| `failing_courses`, `close_to_failing` | `{ courses: [{ name, mark }], graded }` |
| `missed_days` | `{ rate, daysAbsent, daysEnrolled }`, `daysAbsent` is `null` if only a percent was given |
| `low_start` | `{ gpa, attendanceRate }`, both from last year |

`evaluate.js` compares past flags with what happened, for each grade and
separately for students who were helped. Help that works makes a correct flag
look wrong, so a flagged student who was or may have been helped and then passed
counts as `unclear`. Precision and F1 come as a low and a high value around
those. Do not tune the rules to F1 alone.

Run the tests with `node --test` in this folder.
