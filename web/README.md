# Counselor website

Open a grades file and an attendance file, and see which high school students to check in with first, why, and what to try next.

**First version, not ready for real students.** The scoring rules are on trial and the next steps are placeholders.

## Run it

```bash
cd web
npm start      # http://localhost:8000, needs Python 3
npm test       # needs Node 22, installs nothing
```

It is a plain static site with no build step and no dependencies, so any static host can serve it. Choose "Try it with made-up students", or open the files in [samples](samples/).

## Files it reads

CSV exports, with one row per student and class for grades, and one row per student for attendance. They can be separate files or one. A student ID column is required. Columns are matched by name, and the counselor confirms them before anything is shown.

* Grades: percentages, or letters from A to F. A 4 point scale is refused, not guessed.
* Attendance: days absent with days enrolled, or an attendance percentage.
* Anything unreadable is treated as unknown and listed for the counselor. It never becomes a zero.
* Excel workbooks, daily attendance rows and one column per class are not read yet.

## Privacy

* Files are read in the browser. A content security policy in `index.html` stops the page from contacting any server, including its own, once it has loaded.
* Nothing is stored in the browser. Work is kept only if the counselor saves a work file.
* The work file is **not encrypted** and holds names, grades and notes. Treat it like the export it came from.
* Whoever hosts the site can change its code, so a school should host its own copy or trust the host.

## How it fits together

| File | Job |
| --- | --- |
| `js/csv.js`, `js/columns.js`, `js/roster.js` | Read files, match columns, build one entry per student |
| [`scoring/`](scoring/README.md) | Decide who shows warning signs. Replaceable, and never given a name |
| `js/advice.js` | Put reasons into words and suggest a next step |
| `js/records.js` | Keep predictions, feedback, help and results |
| `js/app.js` | The pages |

## The work file

JSON with `format`, `formatVersion`, `roster` and `records`. Records are only ever added, and a correction names the record it replaces in `supersedes`. The one exception is `shownOn`, filled in when a student who was not flagged is first opened.

| Type | What it holds |
| --- | --- |
| `prediction` | One for every student, flagged or not: the inputs as given, the rules in force, the level and reasons, when it was made and shown, when the result is due, and whether help was already under way (`true`, `false`, or `null` for not known) |
| `review` | What the counselor thought: `agree`, `already_known`, `not_a_concern` or `missed_student` |
| `help` | What was done, when, and its status. `none` means no help was given, which is different from nothing being recorded |
| `outcome` | How the term ended, with classes failed and taken when known |

Nothing learns from these records yet. Notes are free text and can name people, so learning should not read them.
