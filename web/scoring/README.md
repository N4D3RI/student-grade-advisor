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
courses: [{ name, mark }], prior: { gpa, attendanceRate, failedClasses } }`.
Rates run from 0 to 1. `gradeLevel` is a whole number. A mark is a percent or a
letter. `prior` is last year's GPA and attendance, and the number of classes
failed last semester. Use `null` for anything unknown, never 0. Only `studentId`
is required. Day counts are used before `attendanceRate`, and
`schoolDaysElapsed` stands in for a missing `daysEnrolled`.

**context**: `{ recordsDate, schoolDaysElapsed, termDays, passingPercent,
listLength }`. `schoolDaysElapsed` counts school days since the semester began,
and the attendance figures must cover the same days. `termDays` is the length of
the semester, 90 if `null`. `listLength` is how many students the counselor
wants to see, a tenth of the file if `null`.

There are two lists. The **check-in list** holds students with a sign in their
grades, most urgent first, with 3 of every 10 places kept for students failing
just one class. The **attendance list** holds students missing
school, by share of days missed. A student can be on both.

**result**: `{ studentId, level, order, flagged, keptPlace, score, risk,
attendance, reasons, missing, checkMarks }`

| field | meaning |
| --- | --- |
| `level` | `strong_signs`, `some_signs`, `no_signs` or `not_enough_data`, over both kinds of sign |
| `order` | place among everyone with a grades sign, ties share a place, `null` without one |
| `flagged` | `order` is within the list length |
| `keptPlace` | the student moved up into a kept place, ahead of someone more urgent |
| `score` | the urgency behind `order`, for ordering only, not a probability |
| `risk` | always `null` until a version has been tested on real outcomes |
| `attendance` | `{ level, order, flagged }` for the attendance list |
| `reasons` | `[{ code, rule, strength, values }]` |
| `missing` | inputs that were blank or unusable: `[{ field, reason, course? }]` |
| `checkMarks` | marks under 20 when the student's other marks mostly pass, so possibly a mistake: `[{ name, mark }]`. They still count in full |

| reason code | values |
| --- | --- |
| `failing_courses`, `close_to_failing` | `{ courses: [{ name, mark, needed }], graded }`, lowest mark first |
| `failed_last_term` | `{ failedClasses }` |
| `low_start` | `{ gpa, attendanceRate }`, both from last year |
| `missed_days` | `{ rate, daysAbsent, daysEnrolled }`, `daysAbsent` is `null` if only a percent was given |

`needed` is the average percent needed on the remaining work to end at the
passing mark. It is `null` for letter marks and above 100 when out of reach. It
assumes graded work is spread evenly over the semester, so say "about".

## How urgency works

Each mark is compared with how far marks still tend to move in the time left, so
a mark just above passing is precarious early on and fairly safe in the last
week. Absences and classes failed last semester lower the room a student has.
Adding this up over all classes puts someone failing six classes ahead of
someone failing one. `urgency()` in `score.js` has the formula. Its settings were
picked on made-up schools.

## Kept places

Students failing three or more classes would otherwise fill most of a short
list, and students failing one class they could still pass would be missed. So
at least 3 of every 10 places, counted from the top, go to students failing
exactly one class who need an average of 95 or less to pass it. On made-up
schools this listed 61% of such students who went on to fail, up from 38%, while
the share of listed students who went on to fail fell from 83% to 78%.

One result is that a student who starts failing a second class can move down
the list, because the kept places are no longer for them. Their `score` still
goes up.

`evaluate.js` compares past flags with what happened, for each grade and
separately for students who were helped. Help that works makes a correct flag
look wrong, so a flagged student who was or may have been helped and then passed
counts as `unclear`. Precision and F1 come as a low and a high value around
those. Do not tune the rules to F1 alone.

Run the tests with `node --test` in this folder.
