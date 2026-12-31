# Check-in scoring

Decides which students a counselor should check in with, and why, from
attendance and current grades. It covers grades 9 to 12 and asks one question:
is this student likely to fail a class this semester?

It is plain JavaScript with no dependencies. It makes no network requests and
stores nothing.

**These rules are on trial.** The order of the list did well on past records
from high schools in China and Portugal, but has not been tested on a US school.
`rules.js` gives the source of every cutoff and marks the guesses.

```js
import { scoreAll } from "./score.js";
import { RULESET } from "./rules.js";

const { scorer, target, rules, results } = scoreAll(students, context, RULESET);
```

**student**: `{ studentId, gradeLevel, daysEnrolled, daysAbsent, attendanceRate,
courses: [{ name, mark, confirmed }], prior: { gpa, attendanceRate,
failedClasses, courses: [{ name, mark }] } }`. Rates run from 0 to 1.
`gradeLevel` is a whole number. A mark is a percent or a letter. `confirmed:
true` says someone checked a very low mark and it is right. `prior` is last
year's GPA (on a 4 point scale) and attendance, then last semester: the number
of classes failed, and the marks. Without a number, the failing marks are
counted. Use `null` for anything unknown, never 0. Only `studentId` is required.
Day counts are used before `attendanceRate`, and `schoolDaysElapsed` stands in
for a missing `daysEnrolled`. List classes that have no mark yet, because they
count too.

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
| `score` | the urgency behind `order`, for ordering only, not a probability. `null` with no marks and no history |
| `risk` | always `null` until the chance behind `score` has been checked on a US school |
| `attendance` | `{ level, order, flagged }` for the attendance list |
| `reasons` | `[{ code, rule, strength, values }]` |
| `missing` | inputs that were blank or unusable: `[{ field, reason, course? }]` |
| `checkMarks` | marks under 20 when the student's other marks mostly pass, so possibly a mistake: `[{ name, mark }]`. Show all of them, because each counts for less until it is `confirmed` |

| reason code | values |
| --- | --- |
| `failing_courses`, `close_to_failing` | `{ courses: [{ name, mark, needed }], graded }`, lowest mark first |
| `failed_last_term` | `{ failedClasses, classes: [{ name, mark }] }`, with `classes` only when they were counted from last semester's marks |
| `low_start` | `{ gpa, attendanceRate }`, both from last year |
| `missed_days` | `{ rate, daysAbsent, daysEnrolled }`, `daysAbsent` is `null` if only a percent was given |

`needed` is the average percent needed on the remaining work to end at the
passing mark. It is `null` for letter marks and above 100 when out of reach. It
assumes graded work is spread evenly over the semester, so say "about".

## How urgency works

Urgency comes from the chance of failing at least one class.

1. Early in a semester a mark rests on little work, so each one is first pulled
   toward the student's usual level: the average of their marks and last year's
   GPA, or last semester's marks without one, less 5 points for each class failed
   last semester. If they had the same class last semester, its mark then is half
   of what is usual there. The pull is strong in the first weeks and small after
   midterm. Absences take a little off. A class with no mark yet stands at the
   usual level and counts for less as the semester goes on.
2. The result is compared with how far marks still tend to move in the time left.
   Three points above passing is precarious in week three and fairly safe in the
   last week. This gives a chance of failing each class.
3. The classes are combined into the chance of passing all of them.

A worse record never makes a student less urgent, with one exception. A mark
under 20, when the student is mostly passing, is often a mistake or work not
entered yet, so until it is confirmed it counts as a 40% chance of failing at
most. Without this, wrong zeros pushed out students who needed help.

`urgency()` in `score.js` has the formula and `rules.js` has its settings.

## How well it does

Version 5 was set on half of each set of real records, then compared once with
version 4 on the other half, with the rule for replacing version 4 written down
beforehand.

| Students not used to set it | What was measured | Version 4 | Version 5 |
| --- | --- | --- | --- |
| 1,386 at a high school in Ningbo, China, midterm to semester grade | A student who failed a class ranked above one who did not | 92.3% | 93.1% |
| The same | Share of a list of 10% who went on to fail a class | 87.7% | 89.3% |
| The same | Share of a list of 20% who did | 87.8% | 88.8% |
| 313 at two high schools in Portugal, first period to final grade | Ranked above, as in the first row | 90.1% | 91.1% |
| The same, second period to final grade | Ranked above | 94.4% | 95.8% |
| 120 made-up US schools of kinds never used to set it | Share of a list of 10% who failed a class | 87.6% | 89.1% |

Models trained on the first school's own records reached 93.2% on the first row,
so there was little left to gain from training on these inputs.

Version 6 added last semester's marks and classes with no mark yet. It was
tested against version 5 in the same way, except that the Chinese half had been
used once before.

| Students not used to set it | What was measured | Version 5 | Version 6 |
| --- | --- | --- | --- |
| The same 1,386 in Ningbo | Ranked above, as before | 93.1% | 93.2% |
| The same, with 15% of their marks removed | Ranked above | 91.8% | 92.2% |
| 120 made-up US schools, all semester | Share of a list of 10% who failed a class | 90.4% | 91.2% |
| The same, in the first two weeks | Ranked above | 85.8% | 87.6% |

The Portuguese records have neither, so nothing changed there. The gain is
mostly in the first weeks, and that part rests on made-up schools alone.

What this does not show:

* None of these are US schools, and neither set of records had attendance in a
  usable form. The Chinese figures are averages over passing marks of 60, 65, 70
  and 75, to stand for schools where fewer or more students fail.
* The real records start at midterm or after a third of the year. The first
  weeks have only been tested on made-up schools.
* About 2% of the students who failed a class had no sign at midterm, so no list
  would have had them.

The Portuguese records are the [UCI student performance
data](https://archive.ics.uci.edu/dataset/320/student+performance). The Chinese
ones were published for a [data visualization
contest](https://github.com/yxq903/SHUZHI-DataVisualization). No records are kept
in this repository.

## Kept places

Students failing three or more classes would otherwise fill most of a short
list, and students failing one class they could still pass would be missed. So
at least 3 of every 10 places, counted from the top, go to students failing
exactly one class who need an average of 95 or less to pass it. When this was
added (version 3), it listed 61% of such students who went on to fail on made-up
schools, up from 38%, while the share of listed students who went on to fail fell
from 83% to 78%.

One result is that a student who starts failing a second class can move down
the list, because the kept places are no longer for them. Their `score` still
goes up.

`evaluate.js` compares past flags with what happened, for each grade and
separately for students who were helped. Help that works makes a correct flag
look wrong, so a flagged student who was or may have been helped and then passed
counts as `unclear`. Precision and F1 come as a low and a high value around
those. Do not tune the rules to F1 alone.

Run the tests with `node --test` in this folder.
