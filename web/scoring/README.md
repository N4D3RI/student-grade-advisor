# Check-in scoring

Decides which students a counselor should check in with, and why, from
attendance and current grades. It covers grades 9 to 12 and asks one question:
is this student likely to fail a class this semester?

It is plain JavaScript with no dependencies. It makes no network requests and
stores nothing.

**These rules are on trial.** The order of the list did well on past records
from schools in China, Portugal and Brazil, and for the first day of a semester on
transcripts from US high schools. It has not been tested at a US high school once
there are marks. `rules.js` gives the source of every cutoff and marks the guesses.

```js
import { scoreAll } from "./score.js";
import { RULESET } from "./rules.js";

const { scorer, target, rules, results } = scoreAll(students, context, RULESET);
```

**student**: `{ studentId, gradeLevel, daysEnrolled, daysAbsent, attendanceRate,
courses: [{ name, mark, earlier, confirmed }], prior: { gpa, attendanceRate,
failedClasses, failedEarlier, courses: [{ name, mark }], fromMiddleSchool } }`. Rates run from 0 to 1.
`gradeLevel` is a whole number. A mark is a percent or a letter. `earlier` is
for schools that start marks over every quarter or six weeks: a list of the
class's marks from the grading periods of this semester that are over. `confirmed:
true` says someone checked a very low mark and it is right. `prior` is last
year's GPA (on a 4 point scale) and attendance, then last semester: the number
of classes failed, and the marks. Without a number, the failing marks are
counted. The marks of the whole roster also show which classes are hard to pass.
`failedEarlier` counts the classes failed in all the semesters before the last one.
`fromMiddleSchool: true` says that the GPA and the marks in `prior` are from middle
school, for a new ninth grader.
Use `null` for anything unknown, never 0. Only `studentId` is required.
Day counts are used before `attendanceRate`, and `schoolDaysElapsed` stands in
for a missing `daysEnrolled`. List classes that have no mark yet, because they
count too.

**context**: `{ recordsDate, schoolDaysElapsed, termDays, periodDays,
periodOver, passingPercent, listLength }`. `schoolDaysElapsed` counts school days since the
semester began. A guess is much better than `null`, which means half way: wrong
by a few days costs next to nothing, and assuming half costs 2 to 4 points in
the first weeks. `termDays` is the length of the semester, 90 if `null`. Where a
final grade covers the whole year, everything here about a semester goes for the
year: `termDays` is about 180, and `earlier` has every quarter that is over.
For a trimester `termDays` is about 60.
`periodDays` counts school days since marks last started over, `null` if they
cover the whole semester. `periodOver: true` says the marks are the final ones of
a grading period that is over, and no longer work in progress. `listLength` is how
many students the counselor wants to see, a tenth of the file if `null`.

`learn.js` learns from semesters that are over how sure this can be at one school,
see [Learning from past semesters](#learning-from-past-semesters).

There are two lists. The **check-in list** holds students with a sign in their
grades. It starts with those help could still change the most for, and keeps 3 of
every 10 places for students failing just one class. Those who need more than a
check-in come last, see [Who comes first](#who-comes-first). The **attendance
list** holds students missing school, by share of days missed. A student can be on
both.

**result**: `{ studentId, level, order, flagged, keptPlace, score, reach, beyond,
risk, attendance, reasons, missing, checkMarks }`

| field | meaning |
| --- | --- |
| `level` | `strong_signs`, `some_signs`, `no_signs` or `not_enough_data`, over both kinds of sign |
| `order` | place among everyone with a grades sign, those marked `beyond` after the others. Ties share a place. `null` without a sign |
| `flagged` | `order` is within the list length |
| `keptPlace` | the student moved up into a kept place, ahead of someone who would otherwise come first |
| `score` | the urgency: how likely the student is to fail something. For ordering only, not a probability. `null` with no marks and no history |
| `reach` | how much help could still change, also for ordering only. `null` when `score` is |
| `beyond` | `true` when better work from here on would probably not get the student through every class. They need more than a check-in, so show all of them in a list of their own |
| `risk` | always `null` until the chance behind `score` has been checked on a US school |
| `attendance` | `{ level, order, flagged }` for the attendance list |
| `reasons` | `[{ code, rule, strength, values }]` |
| `missing` | inputs that were blank or unusable: `[{ field, reason, course? }]` |
| `checkMarks` | marks under 20 when the student's other marks mostly pass, so possibly a mistake: `[{ name, mark }]`. Show all of them, because each counts for less until it is `confirmed` |

| reason code | values |
| --- | --- |
| `failing_courses`, `close_to_failing` | `{ courses: [{ name, mark, periods, needed }], graded }`, lowest mark first. `periods` is only there for a class with `earlier` marks: those and the current one. `mark` then stands for the semester so far |
| `failed_last_term` | `{ failedClasses, classes: [{ name, mark }] }`, with `classes` only when they were counted from last semester's marks |
| `low_start` | `{ gpa, attendanceRate, fromMiddleSchool }` from before this semester. `attendanceRate` is only there when it was part of the reason, and `fromMiddleSchool` only for a GPA from there |
| `missed_days` | `{ rate, daysAbsent, daysEnrolled }`, `daysAbsent` is `null` if only a percent was given |

`needed` is the average percent needed on the remaining work to end at the
passing mark. It is `null` for letter marks and above 100 when out of reach. It
assumes graded work is spread evenly over the semester, so say "about".

## How urgency works

Urgency comes from the chance of failing at least one class.

1. Where marks start over each grading period, a class's mark is the average of
   its periods, as it will be at the end of the semester. The current one counts
   for less until 15 school days are behind it. If the earlier ones are not
   known, the current mark is treated like one that early in a semester.
2. Early in a semester a mark rests on little work, so each one is first pulled
   toward the student's usual level: the average of their marks and last year's
   GPA, or last semester's marks without one, less 5 points for each class failed
   last semester. If they had the same class last semester, its mark then is half
   of what is usual there. The pull is strong in the first weeks and small after
   midterm. This semester's absences lower the usual level by up to 40 points times
   the share of days missed above 5%. In the first weeks, when one missed day is already
   a high rate, they count for less: half after 20 school days. What they did to a mark
   is in the mark already.
   A class with no mark yet stands at the usual level, where the GPA and last
   semester's marks then count for half each. It stands lower if more students than
   usual failed that class last semester, because some classes are harder than
   others. It counts for less as the semester goes on. Several such classes all
   rest on the same guess, so they don't add up like classes with a mark: four of
   them count for two, and nine for three. A student whose classes are not in the
   files is taken to have six, none of them with a mark.
   The GPA and last semester's marks do not say everything about the time before.
   With the same ones, ninth graders fail more often and seniors less, so they are
   read 2 points higher for each grade level. They are read lower by 20 points times
   the share of last year's days missed above 5%, by half of that once this year's
   attendance is known for 20 school days, and by 1 point for each class failed before
   last semester. Grades from middle school are kinder, so for a new ninth grader they
   are read 3 points lower, which is .3 of a GPA point. All of this fades once there are
   marks.
3. The result is compared with how far marks still tend to move in the time left.
   Three points above passing is precarious in week three and fairly safe in the
   last week. This gives a chance of failing each class.
4. The classes are combined into the chance of passing all of them.

A worse record never makes a student less urgent, with one exception. A mark
under 20, when the student is mostly passing, is often a mistake or work not
entered yet, so until it is confirmed it counts as a 40% chance of failing at
most. Without this, wrong zeros pushed out students who needed help. Once a
grading period is over (`periodOver`) its marks are final, and a very low one
counts in full.

`outlook()` in `score.js` has the formula and `rules.js` has its settings.

## How well it does

Each row compares the list with what a counselor can do without this tool:
students sorted by GPA before the first marks, and after that the students
failing the most classes first, then the lowest mark.

| When | Real records | Ranked above, simple list | This list | List of 20%, simple list | This list |
| --- | --- | --- | --- | --- | --- |
| Before the first mark | US high schools, 1993 to 2004 | 84.4% | 86.5% | 67.6% | 71.8% |
| Before the first mark | US high schools, 1971 to 1983 | 82.2% | 84.4% | 59.8% | 64.0% |
| Before the first mark | China | 87.3% | 89.2% | 87.8% | 89.4% |
| Before the first mark | US colleges | 79.8% | 82.2% | 28.8% | 31.3% |
| August 30 to October 16 | China | 87.7% | 91.3% | 79.8% | 85.1% |
| A third of the year | Portugal | 91.5% | 92.2% | 83.6% | 85.5% |
| Midterm | China | 91.4% | 93.2% | 91.3% | 93.4% |
| Two thirds of the year | Portugal | 95.9% | 96.1% | 94.5% | 94.2% |
| End of the first quarter | Brazil | 94.0% | 94.3% | 97.9% | 99.1% |
| End of the third quarter | Brazil | 94.7% | 94.7% | 88.5% | 90.4% |

"Ranked above" is how often a student who went on to fail a class was placed
ahead of one who did not. "List of 20%" is the share of the first 20% of
students who went on to fail one.

The US high schools are transcripts from the National Longitudinal Survey of Youth
1997: 2,868 students in grades 9 to 12 between 1993 and 2004, set aside while the
settings were chosen, with 14,383 semesters or, where a school gives one grade a
year, years. Each time 27% of them failed a class or got no credit for one. They have
final grades only, so they can test the first day and nothing later, and as the
schools are not named, all students of the same year stand in for one school. Much of
the gain over a GPA is in the classes failed last semester: sorting by those first and
then by GPA already ranks 85.6% correctly, with 70.8% on the list of 20%. Trained
models that got everything in the transcripts did at most 0.6 points better than
version 12 on students they had not seen. Some brothers and sisters were on both sides of
that split. Without those families it is 84.1% and 67.9% for the list by GPA, and 86.2%
and 71.1% for this one.

The second row is a repetition on transcripts nothing had been set on, from the survey's
older sibling, the National Longitudinal Survey of Youth 1979: 4,153 students in grades 10
to 12, set aside by family, with 11,182 school years. 24% of the years had a failed class.
Sorting by the classes failed last year and then by GPA ranks 82.5% correctly there, with
61.0% on the list of 20%. Trained models did at most 0.7 points better than this list, most
of that by counting the number of classes for more. Doing so here ranked 0.2 points more
correctly on these transcripts and .07 points less at the newer schools with one grade a
year, which the rule set beforehand did not allow, so it was dropped.

China is 1,386 students at a high school in
Ningbo, set aside while the settings were chosen. The August to October row is
1,120 of its seniors (387 to 733 for each passing mark), from both halves of the
records. Results are averaged over passing marks of 60, 65, 70 and 75, to stand
for schools where fewer or more students fail. At midterm on average
half of them failed a class. Students are in order of `score`,
without the kept places described below. Portugal is 662 students at two
high schools. Brazil is about 23,600 students at Rio de Janeiro's city schools,
most of them in ninth grade, also set aside beforehand. There the question is who
averages a failing mark over the two quarters of a semester in one of three
subjects, and 47% did in the first semester. The results for China and Portugal are from version 6. Later versions
give the same ones to 0.1 points, because they only change what happens where marks
start over, what is usual in a class without a mark, and who comes first, which is
not by `score` [since version 11](#who-comes-first). Before the first mark,
version 12 ranks the Chinese students up to 0.4 points better than version 11.

The US colleges are two in a practice sample of university records from 1988 to
2018, with half of the students set aside beforehand, or 137,000 semesters. Those
records have final grades only, so they can test the first day and nothing later.
One student in ten failed a class there each semester, so even a perfect list of
20% would be half students who pass. A third college in the sample records no Fs
and was not used for anything before version 12. With a D or lower counted as
failing, the list ranked 77.8% correctly there and a list by GPA 77.4%. Version 11
was behind both, with 76.9%.

* **Trained models did little better.** Trained on the Chinese school's own
  records and tried on students or semesters they had not seen, they reached
  88.7% before the first mark, one point less than version 6 in the first weeks,
  and 93.2% at midterm. In Brazil, with 23,000 other students to learn from, they
  ranked 0.1 to 0.7 points more correctly. On lists of 10% and 20% they gained
  nothing, except 0.9 points on a list of 20% after the third quarter.
* **Each version had to beat the last one** on students not used to set it, by a
  rule written down first. Version 4 to 5 went from 92.3% to 93.1% at midterm.
  Version 5 to 6 went from 93.1% to 93.2%, and from 91.8% to 92.2% when 15% of
  marks were missing. Version 7 to 8 went from 93.7% to 94.3% after the first
  quarter in Brazil, and from 93.9% to 94.7% after the third. Before the first mark
  at the US colleges, version 9 to 10 went from 80.2% to 80.8%, and version 11 to
  12 from 80.8% to 82.2%. At the US high schools, version 12 to 13 went from 86.2% to
  86.5%, and ninth graders and seniors now stand much closer to where they should.
* **On the first day a low GPA is now a sign of its own** (version 14). Only students
  with a sign get a place on the list, and until then that took a class failed last
  semester, or a GPA below 2.0 together with last year's attendance below 95%. So a file
  with nothing but GPAs gave an empty list. At the US high schools, on students set
  aside, 41% of those who get a sign by the new rule alone failed a class, against 27% of
  everyone. Of those who failed a class, 73% now have a sign, up from 65%, and the top of
  the list stays as good as it was. With only a GPA known, 63% of those with a sign
  failed a class. The sign ends once half of a student's classes have a mark. One part of
  the rule to pass failed: the gain for Hispanic students was 2.8 points smaller than for
  white students, because more of them had a sign already (69% against 55%). Of the
  failing students without one, 20% get it in both groups. At the US colleges, checked
  after that, no group got it less often than white students.
* **New ninth graders, and the first weeks without grades** (version 15). Tested on
  records of every secondary student in Chile, 384,358 of them set aside beforehand. A
  student who went on to end the year with an average under 4.5 of 7 was placed above one
  who did not, at the same school, in 84.6% of cases on the first day, up from 83.8%.
  Adding this year's absences month by month, but no grades, it is 86.3% after 39 school
  days, up from 84.9%, and 86.6% after 59. Most of the gain on the first day comes from
  grades in middle school being kinder: with the same urgency, new ninth graders failed
  1.8 points more often than others, and now .3 to .6. In Chicago, grades in core classes
  [fell by a third of a grade
  point](https://consortium.uchicago.edu/publications/hidden-risk-changes-gpa-across-transition-high-school)
  from eighth to ninth grade. So a GPA below 2.5 from middle school is now a sign, where
  one from high school has to be below 2.0. Before, 54% of the new ninth graders who went
  on to fail the year had a sign on the first day, and now 79%, as many as in the other
  grades. Of those with the new sign alone 9.1% failed the year, against 7.3% of older
  students with a GPA of 1.7 to 2.0. Once there are grades, in Brazil, and on the US
  transcripts, where neither thing is known, nothing got worse. Students from low-income
  homes failed .2 to .4 points more often than others at the same school with the same
  urgency, before and after.
* **For new ninth graders, ask their middle schools.** In Chile the average and attendance
  of grade 8 ranked 81% of them correctly, and the first fifth of that list held 58% of
  those who later failed the year. Of the students nobody had a grade 8 record for, 14%
  failed, against 8% of the others.
* **Once there were marks, no group was left out.** Split by sex, town or country,
  boarding, home internet, mother's education and parents together or apart, no
  group in China or Portugal failed more often than its urgency suggested, beyond
  the margin of error of 1 to 3 points.
* **Before the first mark, some groups are placed too low.** At the US high schools
  40.3% of Black students failed a class, against 38.5% of all students with the same
  urgency. For Hispanic students it was 36.2% against 33.2%, for students in bilingual
  programs 34.3% against 29.4%, and for white students and most others 17.3% against
  19.3%. In spring, when most classes have a mark from the fall, these gaps were a
  little smaller, but not by more than chance would explain. A list by GPA does no
  better: its gap is 2.2 points for Black students and 4.3 for Hispanic ones, where this
  list has 1.8 and 3.0. Models trained on everything in the records except race, sex and
  place left most of it, so the reasons are not in earlier grades.
* **Who that is, in both sets of US transcripts.** Race, language at home and income
  looked at together, as points more often than white and other English-speaking students
  who are not poor and have the same urgency:

  | | 1993 to 2004 | 1971 to 1983 |
  | --- | --- | --- |
  | Hispanic, Spanish spoken at home | 5.9 ± 0.8 | 5.1 ± 0.9 |
  | Hispanic, English spoken at home | 1.6 ± 0.9 | 1.8 ± 1.9 |
  | Others with another language at home | -0.1 ± 1.1 | 1.8 ± 1.0 |
  | Black | 3.2 ± 0.6 | 1.3 ± 0.7 |
  | Family below the poverty line | 1.5 ± 0.8 | 2.0 ± 0.6 |

  So look again at these students yourself in the first weeks, beside the list. In the
  older set there are facts about the schools, and about half of the gap for Hispanic
  students goes with the kind of school and the region, while the gap for poor families
  does not. In one school the gaps may therefore be smaller, but too few schools there had
  both groups to tell. The list does not miss more of these students: of those who went on
  to fail a class, its first 20% held 60% of Black students, 57% of students from poor
  families, 55% of Hispanic and 48% of white students.
* **At US colleges** it was 21.3% against 18.0% for Black students and 14.2% against 11.2%
  for international students, and at the third college, with a D or lower counted as
  failing, 27.0% against 19.7% and 14.3% against 13.5%. Male and female students were
  within a point of where they should be. Versions 12 and 13 made the gaps only a little
  smaller. All these traits were used only for these checks.
* **Gaps like these shrink fast once there are marks.** Before any mark, students at the
  Open University in the UK (18,913 adults studying online) from the two most deprived
  fifths of areas failed 5.3 points more often than everybody with the same urgency. After
  a tenth of the work it was 2.4 points, after a quarter 1.3, at the middle .6 and after
  three quarters .1. Students with a disability (5.2, 2.5, 1.1, .5 and -.1) and students
  with schooling below A levels (7.4, 3.4, 1.8, .6 and .2) show the same. Nothing was known
  about them before, so the first numbers are larger than at a US high school. Judged by
  the result with the final exam, more is left at the middle: 1.5 points for deprived areas
  and 2.8 for schooling below A levels. So the gap belongs mostly to the first weeks, and
  opening new grades every week at the start closes more of it than any weight could.

What this does not show:

* How the list does at a US high school once there are marks, and whether the gaps
  between groups shrink there as they did at the Open University. The US transcripts are
  also more than 20 years old.
* How much absences count beside grades at a US high school. Only the Brazilian records
  had both during the semester. There absences were worth 13 points for all days missed
  after the first quarter, 4 after the second and nothing after the third. The records
  from Chile have absences by month but no grades during the year. Last year's attendance
  was known for less than half of the US high school records. 807 US students told the
  survey how many days they had missed in the fall of 1996. In January, next to the grades
  of that fall, those absences added nothing: 90.8% were ranked correctly with and without.
* Chile's schools give one average for the year and fewer students fail there (4% to 8%)
  than in the US, so the size of the gains may differ, and a GPA was worked out from that
  average.
* Rio's city hall replaced the IDs and slightly changed the numbers before it
  published them for a data science challenge. They still hang together like real
  grades, but its schools can hardly be told apart, so that part may be mixed up.
* The early exams in China cover a year's work, which says more than two or
  three homework grades. In made-up US schools after a tenth of the semester,
  version 6 ranked 88.5% correctly and the simple list 83.8%.
* About 2% of the students who failed a class had no sign at midterm, so no list
  would have had them.

The US transcripts are public: Bureau of Labor Statistics, U.S. Department of Labor.
[National Longitudinal Survey of Youth 1997 cohort](https://www.nlsinfo.org/content/cohorts/nlsy97),
1997-2023 (rounds 1-21). Produced and distributed by the Center for Human Resource
Research (CHRR), The Ohio State University. Columbus, OH: 2026. And [National Longitudinal
Survey of Youth 1979 cohort](https://www.nlsinfo.org/content/cohorts/nlsy79), 1979-2022
(rounds 1-30), same producer and place, 2024. The records from Chile
are the ministry's [yearly
results](https://datosabiertos.mineduc.cl/rendimiento-por-estudiante-2/), [monthly
attendance](https://datosabiertos.mineduc.cl/asistencia-declarada-mensual-2/) and
[low-income flag](https://datosabiertos.mineduc.cl/alumnos-preferentes-prioritarios-y-beneficiarios-sep/)
for every secondary student (Centro de Estudios, Ministerio de Educación de Chile). The
yearly results are for non-commercial use. On the years 2023 to 2025, grade level and last
year's absences, added to last year's average, ranked 88.8% of a school's students
correctly instead of 87.5%.
The Portuguese records are the [UCI student performance
data](https://archive.ics.uci.edu/dataset/320/student+performance). The Chinese
ones were published for a [data visualization
contest](https://github.com/yxq903/SHUZHI-DataVisualization), and the Brazilian
ones for a [hiring
challenge](https://github.com/prefeitura-rio/desafio-cientista-dados-peqc). The college
ones are [midfielddata](https://github.com/MIDFIELDR/midfielddata), which its
authors publish for practice and not for research, so they say nothing here about
colleges or their students. No records are kept in this repository.

## Schools that start marks over

Many US high schools start marks from zero every quarter or six weeks and average
the periods, often with an exam. [Plano, Texas](https://www.pisd.edu/Page/32402),
counts each nine weeks for 40% and the exam for 20%. The mark in the gradebook
then covers only the current period. Up to version 6 it was taken for the whole
semester, which put many of the wrong students first after every restart. The
Brazilian records only have the marks at the end of each quarter, so this was
tested on 120 made-up schools, which were not used to set anything:

| School days since marks started over | 2 | 5 | 10 | 20 | 30 |
| --- | --- | --- | --- | --- | --- |
| Ranked above, version 6 | 83.9% | 88.0% | 90.8% | 92.9% | 92.2% |
| Version 7, earlier marks not known | 88.2% | 90.8% | 92.4% | 93.9% | 93.8% |
| Version 7, with the marks before the restart | 94.2% | 94.9% | 95.8% | 96.9% | 97.5% |

The earlier marks came from a file opened up to a week before the restart, so they
do not have to be the final ones. A school's own semester column works as well,
passed as an ordinary `mark`.

## Schools that grade for the whole year

At some US high schools a class gets one final grade in June. [Niskayuna, New
York](https://www.niskayunaschools.org/?p=3932), counts each quarter for 22.5% and
an exam for 10%. There a class failed in the fall can still be failed in June, so
the fall quarters are passed as `earlier` marks. This was tested on about 42,000
students at Rio de Janeiro's city schools, where the question is now who averages
a failing mark over all four quarters:

| | After quarter 1 | 2 | 3 |
| --- | --- | --- | --- |
| Ranked above, each semester by itself | 90.5% | 95.0% | 93.3% |
| Ranked above, as one year | 90.5% | 95.2% | 98.1% |
| Ranked above, simple list of the average so far | 90.3% | 95.5% | 98.4% |
| List of 20%, each semester by itself | 87.7% | 94.1% | 91.2% |
| List of 20%, as one year | 87.8% | 95.1% | 98.8% |
| List of 20%, simple list of the average so far | 86.3% | 93.6% | 97.7% |

The mistake costs as much the other way round: where a final grade covers a
semester, taking it for a year loses 10 of every 100 places after the third
quarter. So the website asks when the files do not say.

## Who comes first

The students most likely to fail are often so far behind that a check-in cannot
get them through, while others would pass with a little help. So the list does not
start with the highest `score`. The same estimates answer a second question:
`reach` adds 25 points to all work still to come and counts how many classes that
would turn from failed to passed, on average, plus the chance that it gets the
student through all of them. It is small for a student who is fine and for one who
is too far behind.

1. The list starts with the highest `reach`.
2. Students marked `beyond` come after everyone else, the highest `score` first.
   They are at least 90% likely to fail something even with those 25 points, and
   without help 98% to 100% of them did, in every set of records. The federal
   [guide on dropout prevention](https://ies.ed.gov/ncee/WWC/PracticeGuide/24) asks
   for something else for them: intensive, individual support from one adult who
   follows them closely.

Whom to help first is a choice, made by the project's owner, and not something a
test can settle. But the difference can be measured. A whole semester in 60 made-up
schools with 350 students and ten check-ins a week, against version 10, which
started with those most likely to fail:

| | Most likely to fail first | Most to gain first |
| --- | --- | --- |
| Failing students who then pass everything, if a check-in adds 5 points to later work | 11.4% | 14.8% |
| If it adds 10 points | 25.0% | 32.2% |
| If it adds 15 points, but only in the two classes nearest the line | 19.7% | 26.3% |
| If it adds 10 points for a student with one F, and 2 less for each other F | 21.1% | 26.7% |
| If it adds 10 points for a student with one F, and 3 more for each other F | 32.8% | 40.7% |
| Check-ins that go to students who would fail a class without one | 87% to 89% | 80% to 83% |
| Failing students who are neither seen nor listed as needing more, if a check-in changes nothing | 15% | 10% |

On real records the gap is wider, because more students there are far behind. If
the first tenth of Rio's students after the first quarter did 10 points better
from then on, 2 of 100 would get through everything in version 10 and 30 in this
one. In Ningbo it was 15 and 24. **How much a check-in helps is assumed here.
Nobody has measured it for this tool.**

One result is that a student whose marks get worse can move down the list, because
help can then change less. Their `score` still goes up, and once they are marked
`beyond` they belong to the students a page lists apart.

**The list ages fast**, because it looks for students near the line and those change.
The table compares a list of 10 from old records with one from new records, in weeks 7
to 15 of 18, in 140 made-up schools. The two rows from real students are 60 moments in 19
courses at the Open University, with a tenth of the students on the list and time counted
in shares of a semester. An old list still names students who fail, 89% to 92% in the
made-up schools, but more of those nobody can get through any more. So the website says it
when its records are a week old or more.

| Age of the records, in weeks | 1 | 2 | 3 | 4 | 6 |
| --- | --- | --- | --- | --- | --- |
| Of 10 students, still on a list from new records | 6.9 | 5.5 | 4.5 | 3.7 | 2.7 |
| The same at the Open University | | 5.1 | | 3.6 | |
| Failing students who then pass everything, if a check-in adds 10 points to later work | -13% | -24% | -31% | -36% | -42% |
| The same at the Open University | | -23% | | -37% | |

In Rio, a list of 10% without the newest quarter of grades turned around 28% and 29%
fewer. Counting help only from today on, and not from the day of the records, made old
lists better in the made-up schools but not in Rio, so that was dropped.

Others have found the same pattern in whom help reaches. In a [trial with 53,000 US college
students](https://arxiv.org/abs/2310.08672), reminding those least likely to act
did very poorly, and starting with those in the middle did best. In a [trial in 73
US high schools](https://ies.ed.gov/use-work/resource-library/report/impact-study/getting-students-track-graduation-impacts-early-warning-intervention-and-monitoring-system-after-one),
an early warning system cut the share of students failing a class from 26% to 21%,
with no clear effect on low GPAs.

## Learning from past semesters

The chance behind `score` puts students in a good order, but it is often wrong
about how many will fail. Marks may end higher at one school than at another, or
move less. `learn.js` finds three numbers from a semester that is over: how much
higher marks end than expected, how much less they move, and how much a student's
classes go well or badly together. Each starts from "as expected" and needs clear
evidence to move, so a small school does not jump to conclusions.

```js
import { learn, tryOut } from "./learn.js";
import { outlookOf, withClasses } from "./score.js";

// One case for each student, from partway through a semester that is over.
const known = withClasses(students, context); // how often each class was failed before
const cases = [{ classes: outlookOf(student, known, RULESET), failed: true }];
const learned = learn(olderSemester); // { higher, sharper, together }
const { before, after, better } = tryOut(newerSemester, learned);
```

These numbers never change `score`, `reach` or the order. They say how many
students to expect to fail, and those are the most likely ones first. Tested on
semesters that nothing had been learned from:

| | Off in the number who fail, before | After learning | F1, before | After |
| --- | --- | --- | --- | --- |
| Brazil, 19 groups of schools, first to second semester | 55% | 30% | 73.6% | 77.6% |
| China, 32 pairs of semesters | 45% | 14% | 70.1% | 72.0% |
| Open University, 18 pairs of course years | 15% | 5% | 79.2% | 81.1% |
| Brazil again, used on the first day of the next semester | 51% | 19% | 64.3% | 64.8% |
| Made-up US schools with 300 to 900 students, midterm | 18% | 4% | 79.0% | 83.1% |
| Made-up US schools with 100 to 250 students, midterm | 24% | 8% | 80.0% | 82.6% |

"Off" is the error in the middle case. None of these students were used to choose
the method. The [Open University records](https://analyse.kmi.open.ac.uk/open-dataset)
are from distance courses for adults, and only show whether this works somewhere
very different.

**It has to win first.** What was learned from the older semesters is tried out
on the newest one. It is `better` when the ends were less surprising by more than
one standard error, and the expected number came closer. In 188 other made-up
schools it won at 76 of 100 larger and 50 of 88 small ones. Over all of them the
number was then off by 5% and 11% on average at midterm, against 29% without
learning. In 2 of the 188 it was clearly further off than before.

* **In the first weeks** what was learned at midterm still gives a closer number,
  but in the made-up schools it is too sure of itself in up to one of ten. In
  Brazil it was not, in any of the 19 groups of schools on the first day.
* **It cannot foresee change.** In China, where exams differ from one semester to
  the next, the chance fitted worse in 10 of the 32 cases, even though the number
  was mostly closer.
* **Learning a better order did not work.** Trained on one school's own past
  semesters, even good models ranked students no better than these rules.

## Kept places

Help can change more for a student failing three classes than for one failing a
single class, so on a short list the second would often be missed. At least 3 of
every 10 places, counted from the top, go to students failing exactly one class
who need an average of 95 or less to pass it, and who are not marked `beyond`.

They mattered more when the list started with those most likely to fail. In the 60
made-up schools above they now raise the share of students failing one class who
are seen at least once from 54% to 56%. Under four of the five guesses 0.4 to 2.3
points more of the failing students then pass everything, and under the last one
0.4 points fewer.

One result is that a student who starts failing a second class can move down
the list, because the kept places are no longer for them.

`evaluate.js` compares past flags with what happened, for each grade and
separately for students who were helped. Help that works makes a correct flag
look wrong, so a flagged student who was or may have been helped and then passed
counts as `unclear`. Precision and F1 come as a low and a high value around
those. Do not tune the rules to F1 alone.

Run the tests with `node --test` in this folder.
