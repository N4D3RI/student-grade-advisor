# Counselor website

Open a grades file and an attendance file, and see which high school students to see this week, why, what changed since last time, and what to try next. At the end of the semester, see F grades and absences before and after the help you gave.

**First version, not ready for real students.** The scoring rules are on trial, and the next steps come from studies of other programs.

## Run it

```bash
cd web
npm start      # http://localhost:8000, needs Python 3
npm test       # needs Node 22, installs nothing
```

It is a plain static site without dependencies, so any static host can serve it as it is. Choose "Try it with made-up students", or open the files in [samples](samples/).

A school without a web server can use one file instead:

```bash
npm run build  # writes dist/student-grade-advisor.html
```

It opens with a double click from a computer or a shared folder and works without the internet. It is the same site with the same rule against contacting a server, and the browser runs only the script whose fingerprint (SHA-256) stands in the file.

New records every week or two keep the list useful. [Two weeks after an export](scoring/README.md#who-comes-first) half of the students on it would be others, so the page says when its records are a week old or more.

"How it works, and how far to trust it" on the first page is one printed page for a principal or a family: what the list does, how often it was right in tests, where it is wrong, and how a school can try it on its own past. On paper the week's page leaves out everything that is there to be clicked.

## Files it reads

Excel workbooks (`.xlsx`) and CSV or tab-separated exports, with grades and attendance in separate files or in one. A student ID column is required. Columns are matched by the names that school systems commonly use, and the counselor confirms them before anything is shown.

* In a workbook, every sheet with student IDs is used, except hidden ones. Numbers are read as they look in Excel, so 0.86 shown as 86% is 86%. Older `.xls` files and files with a password have to be saved as `.xlsx` or CSV first. Systems that export a web page and call it an Excel file work too.
* Student 001234 in one file and 1234 in another is the same student, because Excel drops zeros in front. When Excel has shortened long IDs to numbers like 1.00E+09, the file is refused, because students can no longer be told apart.
* Grades: one row for each student and class, or one row for each student with a column for each class. Those can be headed `Algebra 1`, `Period 1`, or `Course 1` and `Grade 1` side by side. The page lists the columns it takes for classes, and the counselor can tick others. A blank there is a class the student does not take.
* Grades: percentages, or letters from A to F. If a file has both, it uses the percentages, because they say more, and the letter where the percentage is blank or 0. A 4 point scale is refused, not guessed.
* Grades for several grading periods, as a column for each (`Q1`, `Q2`, `S1`) or a row for each with a column that names the period, as in a PowerSchool stored grades export. Quarters, nine weeks, six weeks, marking periods, trimesters and semesters are recognized by their usual names. From the date, the site works out which are the newest, which are from earlier in the semester and which are last semester's. Some schools start the spring in the first days of January and others up to five weeks later, so until January 25 the counselor is asked whether it has begun, and until February 10 if a file has no spring grades yet. A semester grade that is kept up to date is used by itself. Exams are not used. The counselor sees the choice and can change it. When a file with final grades has none for the semester or the year, they are the average of its grading periods. When the newest grades are from a grading period that is over, by its date or because the file has later grades, they are taken as final.
* At some schools a final grade covers a semester, and at others the whole school year. The counselor chooses, and the choice is kept in the work file. When it is the year, every grading period since August counts toward the grade, and time left runs to June. Files with a grade for the year (`Y1`, or `Final` after four quarters) and none for a semester are taken that way, and when files leave it open the page asks. A wrong answer costs [3 to 10 of every 100 places](scoring/README.md#schools-that-grade-for-the-whole-year) on the list after the third quarter.
* Where a final grade covers a trimester, the trimester takes the place of the semester. The site sees it from names such as `Trimester 1`, and asks when a file has `T1` to `T3`, because those can also be the first three of four terms. Most trimesters begin in late August, late November and early March, and some up to three weeks earlier or later. Around those days the newest grades in the files or the last records decide which one it is, and when they can't, the page asks. Six marking periods are two for each trimester. This was tested on made-up files only, and no records from a school with trimesters were at hand to test the list itself.
* Codes for a class that was not passed (NP, NC, U, WF, FF and FA) are read as an F. That is what they mean in the rules of [North Carolina](https://content.govdelivery.com/attachments/NCSBE/2025/10/03/file_attachments/3409884/GRAD-009%20-%20Grading%20and%20Transcript%20Standards%2010-02-2025.pdf), [Virginia](https://doe.virginia.gov/home/showpublisheddocument/18742/638043544312570000) or [San Francisco](https://help.sfusd.edu/hc/en-us/articles/231821008-What-are-the-marks-or-grades-that-I-may-issue-to-students-for-middle-high-school-report-cards). The page lists each one it finds, and any code it does not know, and the counselor ticks those that count as failing.
* A class marked P, S, W, WP, NG, CR, EX or AU is left out, because it cannot be failed. So is a class nobody has a grade in, if its name says it is homeroom, lunch, study hall or the like, or if the file has grading periods and the newest is at least 15 school days old. A class that ended in the fall then counts as one of last semester's. The counselor is told which ones were left out.
* When most students in a class have exactly 0, those zeros are read as not graded yet, and the counselor is told.
* Attendance: days absent with days enrolled, or an attendance percentage. When a file counts absences in each class, a student gets the average of their classes, unless another file has one figure for the day.
* Attendance as a list, with a row for each absence, or for every student and day, and a date. Unexcused and excused absences count, while codes such as tardy or field trip do not. The counselor sees every code in the file and decides. With a row for each class period, a day counts by the share of its periods that were missed. Absences from before the first day of the semester are left out. Students who are not in a list of absences were never absent, unless nobody in their grade is in it.
* Anything unreadable is treated as unknown and listed for the counselor. It never becomes a zero.
* Totals of days absent should cover this semester only. If they cover far more days than the semester has had so far, the share of days missed is still used, and the counselor is told.
* How far into the semester it is comes from the days enrolled, from the counselor, or from the number of different days in a list of absences. Without any of those it is worked out from the dates, assuming a start in late August or late January, in the first days of January if the counselor said then that the spring had begun, or on the usual first day of the trimester.
* Some schools start grades over every quarter or six weeks. When newer records show it, the site says so, and grades from before the restart keep counting toward the semester. The counselor can undo that or enter the day. With a column for each quarter or for the semester, nothing has to be noticed.
* GPA before this semester (out of 4, or out of 100 as in New York and Texas), last semester's class grades, the number of classes failed last semester, and last year's attendance (a percentage or the days absent), if a file has them. They are optional and help most early in the semester. On the first day they can be all a file has. Last semester's grades can be a column next to this semester's or a file of their own, with that column chosen as "Grade last semester".
* Stored grades, a course history or transcripts from several school years, when a column says which year each grade is from: `2025-2026`, `Fall 2025`, a PowerSchool term ID such as `3502`, or a single year. Some systems give the year a school year begins and others the one it ends, and the site works out which. Grades from this school year are read like any other. Those from before say how last semester ended, how many classes a student failed earlier, and, when no file has a GPA, a plain average with 4 for an A and 0 for an F. Summer school counts, but not as last semester. Students who are only in the earlier years are left out when something else says who is here now. When nothing does, those with grades from the last school year are taken to be here, one grade level up and without its seniors. The counselor is told.
* A file about new 9th graders from their middle school: a GPA, days absent or an attendance percentage, or their grades. When everyone in it is in grade 8 or below and it is opened between July 10 and December, it is read as last year's, and the students as 9th graders now. Grades from middle school are kinder, so they [count for a little less](scoring/README.md#how-urgency-works), and the student's page says so. When many 9th graders have no earlier grades, the page asks for such a file.
* A list of missing assignments beside a file with grades: a row for each one, with its class and, where there is one, a due date and a flag. Or a column with how many are missing. The newest ones are named on the student's page and in the message for the family. Work flagged as late or excused does not count, and neither does work that is not due yet or was due before this semester. In a file with the scores of all assignments only those marked as missing count, because a blank can be one nobody has graded yet. The list of students stays as it is: on a UK university's records, adding missing work to the grade, which already has a zero for it, changed the order by 0.3 points of 100 at most.
* A schedule, or a list of students, beside a file with grades or attendance. It says who is here now and which classes they take. Where a file has grades, its classes count instead.
* When the work file has records from the end of last term, its grades, results and attendance are used for whatever the files leave out. Results from the terms before it say how many classes a student failed earlier.
* When most students in a grade level have a GPA of exactly 0, as new 9th graders can have in an export, those are read as having none yet, and the counselor is told.
* Registers with a column for each date, class grades on a 4 point scale and PDF files are not read.

## Privacy

* Files are read in the browser. A content security policy in `index.html` stops the page from contacting any server, including its own, once it has loaded.
* Nothing is stored in the browser. Work is kept only if the counselor saves a work file.
* The first save asks for a password. With one, the work file is encrypted in the browser: AES-256-GCM, with a key made from the password by PBKDF2-SHA-256 in 600,000 rounds, as [OWASP advises](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). Nobody can reset the password. The page keeps only the key, in memory, until the work is closed.
* Without a password anyone who has the work file can read the names, grades and notes in it. Treat it like the export it came from. Browsers offer encryption over https and on the computer itself, but not over plain http, so there the file is saved without one.
* Whoever hosts the site can change its code, so a school should host its own copy or trust the host.

## Keyboard, screen readers and small screens

Everything can be done with the keyboard. After an answer the focus stays where it was, or goes to the next one of its kind, and coming back from a student's page leads to that student with the same groups open. Each page starts at its heading, messages are announced, and every control has a name. The Spanish message is marked as Spanish. All pages were checked at 1,100, 360 and 320 pixels, which is 400% zoom, in light and dark: text has a contrast of at least 4.5 to 1, buttons are at least 24 pixels high, and nothing runs off the side. No one who uses a screen reader every day has tried it yet.

## How it fits together

| File | Job |
| --- | --- |
| `js/csv.js`, `js/xlsx.js` | Turn a text file or a workbook into rows |
| `js/columns.js`, `js/roster.js` | Match columns, build one entry per student |
| `js/wide.js`, `js/days.js` | Read a column for each class, and count the days in a list of absences |
| `js/schoolyear.js` | Recognize school years and names such as Q1, S1 or 2nd six weeks, and tell which grades are the newest |
| `js/past.js` | What grades from earlier school years say about a student |
| `js/missing.js` | Read a list of missing assignments |
| [`scoring/`](scoring/README.md) | Decide who shows warning signs. Replaceable, and never given a name |
| `js/periods.js` | Notice when grades started over, and find what each class stood at before |
| `js/plan.js` | Fit the scoring order to the number of students a counselor can see in a week |
| `js/changes.js` | Compare with earlier records: newly failing, slipping, improving |
| `js/about.js` | The page for a principal or a family |
| `build.js` | Write the site into one file |
| `js/lock.js` | The password for the work file |
| `js/results.js` | F grades and absences before and after help |
| `js/backtest.js` | How the list would have done on a semester that is over |
| `js/ended.js` | Record final grades at the end of a semester, and look back at how things stood halfway |
| `js/learning.js` | Learn from semesters that are over how many students to expect to fail |
| `js/advice.js` | Put reasons into words and suggest a next step |
| `js/family.js` | Write a message for the family, in English or Spanish |
| `js/records.js` | Keep predictions, feedback, help and results |
| `js/app.js` | The pages |

## How the week, changes and results work

* **Grades to check first** lists every grade under 20% whose student is mostly passing, because it may be a typing mistake or work not entered yet. It counts for less until the counselor answers. Final grades of a quarter or six weeks are not listed and count in full. "It is right" makes that class count in full for the rest of the term. "It is a mistake" leaves the grade out until a different one comes in. Both can be undone on the student's page.
* **This week** takes the scoring order as it is and shows as many students as the counselor asks for. That order starts with the students a check-in could still change the most for, not with those most likely to fail, and keeps 3 of every 10 places for students failing just one class (see [Who comes first](scoring/README.md#who-comes-first)). A student who has been seen steps aside so the next one gets a turn. With newer records they come back after six weeks, sooner if they are failing another class, and also sooner when places are left over. Six weeks is a judgment call. At first students came back with every new file, and then the same few names filled the list and it reached half as many of the students who went on to fail a class.
* **Likely to need more than a check-in** lists all students who are so far behind that even much better work would probably not get them through every class, the most urgent first. They are not on the list for the week. Their next step is a plan with family and teachers and one adult who follows up every week, as the federal [guide on dropout prevention](https://ies.ed.gov/ncee/WWC/PracticeGuide/24) advises. A sentence above the week's list says how many there are, and the list is open from the start when it has five names or fewer.
* **How many this reaches.** In 60 made-up schools with 350 students, ten check-ins a week reached 64% of the students who went on to fail a class. Together with those likely to need more, about 40 names in any week, 90% of them were on the page at some time.
* **What changed** compares with the last records opened for the same term. The cutoffs, at the top of `js/changes.js`, are judgment calls and do not affect scoring.
* **Grades that start over.** From the 28th school day on, two files in a row are compared. When a tenth of the earlier grades are blank, or the middle grade moved by more points than added work explains, the site takes the day halfway between the files as a restart and tells the counselor. In 100 made-up schools it missed 2% of restarts when files were at most two weeks apart, and saw one that was not there in 0.2% of comparisons. The last grades before the restart then stand for how that period ended. Changes and results compare the grade for the semester so far.
* **Semester results** covers students who were given help. F grades count only classes graded both times. Days absent only add up over a term, so "after" is the share missed since the earlier records. The page says "after" and never "because of", since students picked at a low point often improve without help.

What the labels for a change mean was checked on real records from two places, as the share of classes failed in the end. At the Open University in the UK these are 83,425 comparisons early, in the middle and late in a course. In Rio de Janeiro they are the grades so far of 20,247 students after the second and the third quarter, against those a quarter before:

| | Open University | Rio de Janeiro |
|---|---|---|
| Newly failing | 75 to 76% | 57%, 67% |
| Failing before already | 89 to 98% | 70%, 83% |
| Improving: still failing, but rose 5 points or more | 72 to 83% | 65%, 83% |
| Improving: passing again | 57%, 26%, 16% | 6%, 5% |
| Slipping | 60%, 37%, 17% | 5%, 3% |

So a rise that stops short of passing is good news and usually not enough, and the page says that. This group was called "Recovering" before, which promised too much. Calling a move clear from 3 or 8 points instead of 5 gives nearly the same shares.

## What to do next

A check-in by itself has not been shown to help high school students. In [a trial of Check & Connect](https://nij.ojp.gov/library/publications/efficacy-check-connect-mentoring-program-risk-general-education-high-school) 553 students at risk had a mentor for three years, without a clear effect on their progress or on graduation. So every suggested step leads to something that has helped in other trials, and the student's page names the trial:

| What was done | What changed |
|---|---|
| [Families got a text every week about missing work and missed classes](https://www.povertyactionlab.org/evaluation/sending-text-messages-parents-improve-student-achievement-middle-and-high-schools-united), 22 schools | 27% fewer failed classes, more so in high school |
| [Families were told how many days had been missed](https://www.hks.harvard.edu/publications/reducing-student-absences-scale-targeting-parents-misbeliefs), 28,080 students | At least 10% fewer students chronically absent |
| [Teachers met about each ninth grader and kept in touch with families](https://air.org/news/press-release/american-institutes-research-evaluation-finds-barr-model-effective-intervention), 11 high schools | 29% instead of 41% failed a class |
| [Schools worked from a list like this one](https://ies.ed.gov/use-work/resource-library/report/impact-study/getting-students-track-graduation-impacts-early-warning-intervention-and-monitoring-system-after-one), 73 high schools | 21% instead of 26% failed a class |

None of these tested this tool.

**A message for the family** on a student's page has the days missed, the classes below or close to passing and the assignments not handed in, in English or Spanish, for the counselor to change, copy and send. Naming the missing work is what the first trial in the table did, and a grades file does not have it, so open a list of it as well if the gradebook can export one. The message is only there when something from this semester gives a reason to write, and it leaves out a grade that may be a mistake. The page sends nothing itself and keeps no copy.

## Testing it on a past semester

"Test a past semester" on the first page takes grades from partway through a semester (with attendance and GPA if there are any) and the final grades. One export with every quarter and semester grade does for both: it tests the last semester, or the one the date falls in. It sorts students by how likely they were to fail from the first set only, then counts how many of those at the top went on to fail a class. Beside it is the list a counselor could make without this tool: students failing the most classes first, then the lowest grade, going by the average so far where a file has earlier grading periods. The page says one list did better only when the difference is larger than chance would explain.

Stored grades that go back a few years are enough for a test, also of the first day of a semester, when nobody has a grade yet. That takes one export, which every school has. Only what was known on the date counts: the semesters before it, and the grading periods that had ended. A GPA in such a file is from today, so it is worked out from the older grades instead. Before there are any grades, the list is compared with one that has the students with the most Fs last semester first, then those with the lowest GPA. Read this way, transcripts of 1,859 students from US high schools put 282 who went on to fail a class among the first 372, against 271 on the simpler list. They are from the half of those records that the rules were fitted to. The [scoring tests](scoring/README.md) have the results for the other half.

No student from these files is saved or sent. "Copy totals" gives counts with no names or IDs, leaves out groups under 10 students, and is not offered for fewer than 30. They also say how many students at the top of each list missed passing by 5 points or less, and how many of those marked as needing more than a check-in did fail. Those totals are what this project lacks most, because the scoring has not been tested at a US school once there are grades. `js/backtest.js` does the counting.

## Learning from the school's own semesters

Schools differ in how grades end up. At some they rise in the last weeks, so fewer students fail than the grades partway through suggest. Two semesters that are over show how it is at this school. They can come from "Test a past semester", or from the work file:

* **When a semester is over**, the counselor opens its final grades under "Semester results". This records for every student how it ended, and shows how right the list was around the middle of the semester. Final grades also replace the last ones from before when the next semester starts, so classes failed are known for everyone.
* Students who were helped count like everyone else, so the number to expect is with about as much help as before. The page says how many were helped, and that the list may have been right more often than it seems, because some of them passed thanks to the help.
* A semester counts once four of five students in the work file have final grades.

The site learns from the older semester and tries that out on the newer one. If that does better, it is used from then on without asking. The page says so, shows how many students it expected to fail before and after, how many of those did, and the F1 score, and has an Undo button. If it does not do better, nothing changes. Testing one more semester later tries it out again, and what no longer does better is no longer used.

What is learned are three numbers about the school (see [Learning from past semesters](scoring/README.md#learning-from-past-semesters)). They change how many students the week's page expects to fail, never who comes first. What is learned from semesters is not used for trimesters or school years, or the other way round. A semester needs at least 10 students who failed a class and 10 who did not. The numbers are saved in the work file. Nothing about the students in a tested past semester is.

## The work file

JSON with `format`, `formatVersion`, `perWeek`, `learned`, `roster`, `rules` and `records`. `learned` holds what was learned from past semesters and how it did on the newest one, or `null`. `rules` holds each set of scoring rules once, and a prediction gives its position there. Version 1 files, which repeated the rules in every prediction, still open. Records are only ever added, and a correction names the record it replaces in `supersedes`. The one exception is `shownOn`, filled in when a student is first listed on the page for the week or opened.

With a password, this JSON is packed with gzip and encrypted into the `data` of a small JSON file with the `format` `student-grade-advisor-locked`, next to the `rounds`, `salt` and `iv` needed to open it. `withoutPassword` in a plain file says that the counselor chose none, so the page does not ask again.

`roster.settings.wholeYear` says that a final grade covers the whole school year. Everything here about a semester then goes for the year, and predictions carry `wholeYear` too. `trimester` is 1, 2 or 3 where a final grade covers a trimester, in predictions as well, and `null` once it is known that the school has none. `begun` is about when the spring began, or `false` for records from January that are still about the fall. `restarts` lists the days grades started over this term, and `restartsKnown` says whether the counselor confirmed them. In a prediction, `periodDays` counts the school days since the last one, `periodOver` says the grades were the final ones of a grading period, and a class's `earlier` holds its grades from before.

| Type | What it holds |
| --- | --- |
| `prediction` | One for every student, flagged or not: the inputs as given, the rules in force, the level and reasons, when it was made and shown, when the result is due, and whether help was already under way (`true`, `false`, or `null` for not known) |
| `review` | What the counselor thought: `agree`, `already_known`, `not_a_concern` or `missed_student` |
| `check` | What the counselor found out about a very low grade: `right`, `mistake`, or `undone` to take the answer back |
| `help` | What was done, when, and its status. `none` means no help was given, which is different from nothing being recorded |
| `outcome` | How the term ended, with classes failed and taken when known, and each class's final grade when it came from a file |

Learning uses the predictions from nearest the middle of a term and its outcomes. Notes are free text and can name people, so it does not read them.
