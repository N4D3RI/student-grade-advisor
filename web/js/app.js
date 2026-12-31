// The pages: start, check the columns, this week, all students, one student, results.
// Text from files only ever enters the page as text, never as HTML.

import { absenceText, checkText, markText, missingText, neededToPass, nextStep, reasonText } from "./advice.js";
import { CHANGES, allChanges } from "./changes.js";
import { FIELDS, mappingProblems, needsSchoolDays, readTable } from "./columns.js";
import { FileProblem, decode } from "./csv.js";
import { byAttendance, inOrder, weekStart, weeklyPlan } from "./plan.js";
import * as log from "./records.js";
import { CAUTION, percent, percentChange, semesterResults, summaryText } from "./results.js";
import { absenceRate, buildRoster, forScoring, guessSchoolDays } from "./roster.js";
import { sampleFiles } from "./sample.js";
import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";

const GROUPS = {
  grades: "Signs in their grades",
  attendance: "Missing school",
  unknown: "Not enough information",
  none: "No signs in these records",
};
function groupOf(result) {
  if (result.order !== null) return "grades";
  if (result.attendance.order !== null) return "attendance";
  return result.level === "not_enough_data" ? "unknown" : "none";
}
const MB = 1024 * 1024;
const largest = (name) => (name.toLowerCase().endsWith(".json") ? 200 : 20);

const start = () => ({ roster: null, records: [], results: new Map(), changes: null, scorer: null, sample: false, perWeek: log.PER_WEEK, unsaved: false, search: "", gradeLevel: "" });
let state = start();
// Files waiting on the column check. They replace nothing until that page is confirmed.
let pending = null;

const $ = (id) => document.getElementById(id);

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key in el) el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const field = (label, control, className = "") => h("label", { className }, label, control);
const select = (props, options, value) =>
  h("select", props, options.map(([v, text]) => h("option", { value: v, selected: String(v) === String(value) }, text)));
const button = (text, onclick, className = "") => h("button", { type: "button", onclick, className }, text);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function today(daysAgo = 0) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
// Results are matched to predictions by term, so the suggested name has to change each semester.
const termOf = (iso) => `${Number(iso.slice(5, 7)) >= 8 ? "Fall" : "Spring"} ${iso.slice(0, 4)}`;
const niceDate = (iso) => new Date(`${iso}T12:00`).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

let statusTimer;
function say(message) {
  $("status").textContent = message;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => ($("status").textContent = ""), 5000);
}

// ---- Moving between pages. The address never changes, so no student ID reaches browser history.

const PAGES = { start: startPage, check: checkPage, week: weekPage, list: listPage, results: resultsPage, student: (view) => studentPage(view.index) };
const TABS = [["week", "This week"], ["list", "All students"], ["results", "Semester results"]];

let current = { page: "start" };

function show(view, { push = true, scroll = 0, keepPlace = false } = {}) {
  if (push) {
    history.replaceState({ view: current, scroll: scrollY }, "");
    history.pushState({ view }, "");
  }
  current = view;
  if (keepPlace) scroll = scrollY;
  $("main").replaceChildren(...PAGES[view.page](view).filter(Boolean));
  drawHeader();
  scrollTo(0, scroll);
  if (keepPlace) return;
  const title = $("main").querySelector("h1");
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
}

addEventListener("popstate", (event) => {
  let view = event.state?.view ?? { page: "start" };
  if (view.page === "check" && !pending) view = { page: "week" };
  if (view.page === "student" && !state.roster?.students[view.index]) view = { page: "week" };
  if (!["start", "check"].includes(view.page) && !state.roster) view = { page: "start" };
  show(view, { push: false, scroll: event.state?.scroll ?? 0 });
});

addEventListener("beforeunload", (event) => {
  if (state.unsaved) event.preventDefault();
});

function drawHeader() {
  $("top").hidden = !state.roster;
  if (!state.roster) return;
  const { term, recordsDate } = state.roster.settings;
  $("where").textContent = `${state.sample ? "Made-up students" : term}, records from ${niceDate(recordsDate)}${state.unsaved ? ". Changes not saved" : ""}`;
  $("actions").replaceChildren(button("Save my work", save), filePicker("Open newer records"), button("Close", close));
  $("tabs").replaceChildren(
    ...TABS.map(([page, text]) => {
      const tab = button(text, () => show({ page }), "link");
      if (current.page === page) tab.setAttribute("aria-current", "page");
      return tab;
    }),
  );
}

// ---- Opening, saving and closing

function filePicker(text, className = "") {
  const input = h("input", {
    type: "file",
    multiple: true,
    accept: ".csv,.tsv,.txt,.json,.xlsx",
    onchange: () => {
      open([...input.files]);
      input.value = "";
    },
  });
  return h("label", { className: `file ${className}` }, text, input);
}

function problem(error) {
  if (!(error instanceof FileProblem)) console.error(error);
  const message = error instanceof FileProblem ? error.message : "Something went wrong while reading this file. Nothing was changed.";
  $("main").querySelector(".notice.error")?.remove();
  $("main").querySelector("h1").after(h("div", { className: "notice error", role: "alert" }, h("p", {}, message)));
  scrollTo(0, 0);
}

async function open(files) {
  if (!files.length) return;
  try {
    for (const f of files) if (f.size > largest(f.name) * MB) throw new FileProblem(`${f.name} is larger than ${largest(f.name)} MB, which is more than this version can read.`);
    const texts = await Promise.all(files.map(async (f) => ({ name: f.name, text: decode(new Uint8Array(await f.arrayBuffer())) })));
    const saved = texts.filter((t) => t.name.toLowerCase().endsWith(".json"));
    if (saved.length) {
      if (texts.length > 1) throw new FileProblem("Open a saved work file by itself.");
      if (state.unsaved) throw new FileProblem("You have changes that are not saved. Save or close your current work before opening another work file.");
      openWork(saved[0].text);
    } else {
      check(texts, false);
    }
  } catch (error) {
    problem(error);
  }
}

function openWork(text) {
  const work = log.fromWorkFile(text);
  state = { ...start(), ...work };
  // Adds nothing unless the rules have changed since the file was saved.
  record();
  show({ page: "week" });
}

function check(texts, sample) {
  const before = !sample && !state.sample ? state.roster?.settings : null;
  const sameTerm = before && (before.termEnds ? before.termEnds >= today() : termOf(before.recordsDate) === termOf(today()));
  pending = {
    sample,
    tables: texts.map((t) => readTable(t.name, t.text)),
    settings: { term: sameTerm ? before.term : termOf(today()), termEnds: sameTerm ? before.termEnds : "", recordsDate: today(), passingMark: before?.passingMark ?? 60, schoolDays: null },
  };
  show({ page: "check" });
}

function score({ students, settings }) {
  const context = { recordsDate: settings.recordsDate, schoolDaysElapsed: settings.schoolDays, passingPercent: settings.passingMark, termDays: settings.termDays ?? null, listLength: state.perWeek };
  const scored = scoreAll(students.map(forScoring), context, RULESET);
  state.scorer = scored.scorer;
  state.results = new Map(scored.results.map((r) => [r.studentId, r]));
  return scored;
}

function record() {
  const roster = log.forThisTerm(state.roster, state.records);
  log.addPredictions(state.records, roster, score(roster));
  state.changes = allChanges(state.records, roster);
}

// Gives the made-up students a past: records from three weeks ago, and some help since.
function addSampleHistory(settings) {
  const earlier = { ...settings, recordsDate: today(21), schoolDays: null };
  state.roster = buildRoster(sampleFiles({ earlier: true }).map((f) => readTable(f.name, f.text)), earlier);
  log.addPredictions(state.records, state.roster, score(state.roster));
  const flagged = state.roster.students.map((student) => ({ student, result: state.results.get(student.studentId) })).filter((e) => e.result.order !== null).sort(inOrder);
  const kinds = ["talked", "family", "teacher", "tutoring"];
  flagged.slice(0, 8).forEach(({ student }, i) =>
    log.addHelp(state.records, { studentId: student.studentId, term: settings.term, startedOn: today(18 - i), kind: kinds[i % 4], status: "completed", note: "" }),
  );
}

function save() {
  const url = URL.createObjectURL(new Blob([log.toWorkFile(state)], { type: "application/json" }));
  h("a", { href: url, download: `${state.sample ? "made-up-" : ""}check-ins-${today()}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  state.unsaved = false;
  drawHeader();
  say("Your work file is in your downloads. It holds student records, so keep it somewhere your school allows.");
}

function close() {
  const leave = () => {
    state = start();
    pending = null;
    show({ page: "start" });
  };
  if (!state.unsaved) return leave();
  $("actions").replaceChildren(h("span", {}, "Close without saving?"), button("Close", leave), button("Go back", drawHeader));
  $("actions").querySelector("button:last-child").focus();
}

function changed(message, index) {
  state.unsaved = true;
  show({ page: "student", index }, { push: false, keepPlace: true });
  say(message);
}

// ---- Pages

function startPage() {
  const drop = h(
    "div",
    { id: "drop" },
    h("h1", {}, "Know which students to see this week"),
    h("p", {}, "Open the grades and attendance files you export from your student information system. You get a short list for the week of students who may fail a class this semester, with the reasons, what changed since last time, and a next step."),
    h("div", { className: "row" }, filePicker("Open files", "main"), button("Try it with made-up students", () => check(sampleFiles(), true))),
    h("p", { className: "soft" }, "You can choose more than one file at once, or drop them here. Files must be CSV. To carry on from last time, open the work file you saved."),
    h("h2", {}, "Student records stay on this computer"),
    h("p", {}, "Files are read inside your browser and are not sent anywhere. Nothing is kept after you close the page unless you save it yourself. Check with your school before using real records."),
  );
  return [drop];
}

// The whole window accepts a drop, so a near miss does not make the browser open the file.
for (const type of ["dragover", "dragleave", "drop"]) {
  addEventListener(type, (event) => {
    event.preventDefault();
    $("drop")?.classList.toggle("over", type === "dragover");
    if (type === "drop") open([...event.dataTransfer.files]);
  });
}

function checkPage() {
  const { tables, settings } = pending;

  const columns = tables.map((table) => {
    const options = [[-1, "Not in this file"], ...table.headers.map((name, i) => [i, name])];
    const example = (i) => (i >= 0 ? (table.rows.find((r) => r.cells[i])?.cells[i] ?? "empty") : "");
    const chooser = ({ key, label }) => {
      const hint = h("span", { className: "small soft" });
      const update = () => (hint.textContent = table.mapping[key] >= 0 ? `For example: ${example(table.mapping[key])}` : "\u00a0");
      const control = select(
        {
          onchange: (e) => {
            table.mapping[key] = Number(e.target.value);
            update();
            showDays();
          },
        },
        options,
        table.mapping[key],
      );
      update();
      return h("div", {}, field(label, control), hint);
    };
    const found = FIELDS.filter((f) => table.mapping[f.key] >= 0);
    const rest = FIELDS.filter((f) => table.mapping[f.key] < 0);
    return [
      h("h2", {}, table.name, h("span", { className: "count" }, `, ${plural(table.rows.length, "row")}`)),
      h("div", { className: "fields" }, found.map(chooser)),
      rest.length > 0 && h("details", { open: mappingProblems([table], { schoolDays: 1 }).length > 0 }, h("summary", {}, "Columns not found"), h("div", { className: "fields" }, rest.map(chooser))),
    ];
  });

  const input = (key, props) =>
    h("input", {
      value: settings[key] ?? "",
      ...props,
      oninput: (e) => {
        settings[key] = props.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value.trim();
        showDays();
      },
    });
  const days = field("School days so far this semester", input("schoolDays", { type: "number", min: 1, max: 366 }));
  const daysHint = h("p", { className: "small soft" });
  // Not asked for when the file counts the days itself.
  const daysKnown = () => tables.some((t) => t.mapping.daysEnrolled >= 0) && !needsSchoolDays(tables);
  function showDays() {
    days.hidden = daysKnown();
    const guess = settings.recordsDate ? guessSchoolDays(settings) : null;
    daysHint.textContent = guess && !days.hidden ? `Going by these dates, about ${guess} school days have passed. Enter the number if you know it. An early grade counts for less than a late one.` : "";
  }
  showDays();

  const confirm = () => {
    try {
      const problems = mappingProblems(tables, settings);
      if (!settings.recordsDate) problems.push("Enter the date the records are from.");
      if (!settings.term) problems.push("Enter the semester or term.");
      if (!(settings.passingMark > 0 && settings.passingMark <= 100)) problems.push("Enter a lowest passing grade from 1 to 100.");
      if (problems.length) throw new FileProblem(problems.join(" "));
      if (daysKnown()) settings.schoolDays = null;
      const roster = buildRoster(tables, settings);
      // Made-up and real students never share one work file.
      const mixing = pending.sample !== state.sample;
      if (mixing && state.unsaved) throw new FileProblem("You have changes that are not saved. Save or close your current work first.");
      const records = mixing ? [] : state.records;
      state = { ...start(), records, sample: pending.sample, unsaved: state.unsaved, perWeek: state.perWeek };
      if (state.sample && !records.length) addSampleHistory(settings);
      state.roster = roster;
      record();
      pending = null;
      show({ page: "week" });
    } catch (error) {
      problem(error);
    }
  };

  return [
    h("h1", {}, "Check that this is right"),
    h("p", {}, "These columns were matched for you. Change any that are wrong."),
    ...columns.flat(),
    h("h2", {}, "About these records"),
    h(
      "div",
      { className: "fields" },
      field("Records are from", input("recordsDate", { type: "date" })),
      field("Lowest passing grade (%)", input("passingMark", { type: "number", min: 1, max: 100 })),
      field("Semester or term", input("term", { type: "text", maxLength: 60 })),
      field("Last day of the term (optional)", input("termEnds", { type: "date" })),
      days,
    ),
    daysHint,
    h("p", { className: "small soft" }, `The last day shows how much time is left to raise a grade. Without it, a term of ${RULESET.settings.termDays} school days is assumed.`),
    h("div", { className: "row" }, button("Show this week", confirm, "main"), button("Cancel", () => {
      pending = null;
      show({ page: state.roster ? "week" : "start" });
    })),
  ];
}

const trialNotice = () =>
  state.scorer.status !== "active" &&
  h("div", { className: "notice" }, h("p", {}, h("strong", {}, "These rules are on trial. "), "They did well on past records from high schools in China and Portugal, but have not been tested on a US school, and some cutoffs are judgment calls. The next steps are placeholders. Do not rely on this list for real students yet."));

// Records what the counselor found out about one grade, then scores again.
function recordCheck(student, course, verdict) {
  log.addCheck(state.records, { studentId: student.studentId, term: state.roster.settings.term, course: course.name, mark: course.mark, verdict });
  record();
  state.unsaved = true;
  show(current, { push: false, keepPlace: true });
  say({ right: "Recorded. This grade now counts in full.", mistake: "Recorded. This grade is left out until a different one comes in.", undone: "Undone." }[verdict]);
}
const checkButtons = (student, course) => h("span", { className: "pair", role: "group", "aria-label": `${course.name}, ${markText(course.mark)}` }, ["right", "mistake"].map((verdict) => button(log.CHECKS[verdict], () => recordCheck(student, course, verdict))));

// A wrong zero can push aside a student who needs help, so these come before the list.
function gradesToCheck(all) {
  const found = all.flatMap(({ student, index, result }) => result.checkMarks.map((course) => ({ student, index, course })));
  if (!found.length) return null;
  return h(
    "details",
    { className: "group", open: found.length <= 5 },
    h("summary", {}, h("h2", {}, "Grades to check first", h("span", { className: "count" }, ` ${found.length}`))),
    h("p", { className: "soft" }, "These are far below the student's other grades, so they may be a mistake or work that is not entered yet. Ask the teacher. Until you know, they count for less in the list below."),
    h("ul", { className: "checks" }, found.map(({ student, index, course }) => h("li", {}, h("span", {}, button(student.name, () => show({ page: "student", index }), "link"), `, ${course.name}: ${markText(course.mark)}`), checkButtons(student, course)))),
  );
}

const entries = () => state.roster.students.map((student, index) => ({ student, index, result: state.results.get(student.studentId) }));

function studentRow({ student, index, result, seenOn }, { changeOnly = false } = {}) {
  const change = state.changes.byStudent.get(student.studentId);
  const last = log.helpFor(state.records, student.studentId)[0];
  const why = result.reasons.map(reasonText);
  if (missingText(result)) why.push(`No usable ${missingText(result)}`);
  if (checkText(result)) why.push(checkText(result));
  return h(
    "li",
    {},
    h(
      "button",
      { type: "button", onclick: () => show({ page: "student", index }) },
      h("span", {}, h("span", { className: "name" }, student.name), student.gradeLevel && h("span", { className: "small soft" }, `Grade ${student.gradeLevel}`)),
      h(
        "span",
        {},
        seenOn && h("span", { className: "seen" }, `Seen ${niceDate(seenOn)}`),
        !changeOnly && why.map((w) => h("span", {}, w)),
        change && (changeOnly ? change.notes.map((n) => h("span", {}, n)) : h("span", { className: "small" }, h("strong", {}, `${CHANGES[change.kind]}: `), change.notes.join(". "))),
        !changeOnly && !seenOn && last && h("span", { className: "small soft" }, `${log.HELP_KINDS[last.kind]}, ${niceDate(last.startedOn)}`),
      ),
    ),
  );
}

function fileNotices() {
  const { issues, has } = state.roster;
  const absent = !has.grades ? "class grades" : !has.attendance ? "attendance" : "";
  return [
    absent && h("div", { className: "notice" }, h("p", {}, `These files have no ${absent}, so the list is based on half the picture. Open a file with ${absent} alongside this one for a better list.`)),
    issues.length > 0 &&
      h("details", { className: "notice" }, h("summary", {}, `${plural(issues.length, "thing")} in your files to look at`), h("ul", {}, issues.slice(0, 200).map((i) => h("li", {}, i))), issues.length > 200 && h("p", {}, `And ${issues.length - 200} more.`)),
  ];
}

function weekPage() {
  const { settings } = state.roster;
  const all = entries();
  const week = { recordsDate: settings.recordsDate, perWeek: state.perWeek, today: today() };
  const plan = weeklyPlan(all, state.records, week);
  // Missing school is ranked separately. Anyone already above is not listed twice.
  const above = new Set(plan.chosen.map((e) => e.student));
  const absent = weeklyPlan(all.filter((e) => !above.has(e.student)), state.records, { ...week, rank: byAttendance }).chosen;
  for (const { student } of plan.chosen) log.markShown(log.predictionFor(state.records, student.studentId, settings.term));
  const seen = plan.chosen.filter((e) => e.seenOn).length;
  const left = plan.chosen.length - seen;
  const unknown = all.filter((e) => e.result.level === "not_enough_data").length;
  const { since, byStudent, gone } = state.changes;

  const perWeek = h("input", {
    id: "per-week",
    type: "number",
    min: 1,
    max: 200,
    value: state.perWeek,
    onchange: (e) => {
      if (!log.validPerWeek(Number(e.target.value))) return e.target.reportValidity();
      state.perWeek = Number(e.target.value);
      show({ page: "week" }, { push: false, keepPlace: true });
      $("per-week").focus();
    },
  });

  const rest = [
    plan.chosen.some((e) => e.result.keptPlace) && "Some places are kept for students failing just one class they can still pass. Otherwise the most urgent come first.",
    plan.tied > 0 && `${plural(plan.tied, "more student")} ${plan.tied === 1 ? "ranks" : "rank"} the same as the last one here. Names decided the cut.`,
    plan.waiting > 0 && `${plural(plan.waiting, "other student")} with signs in their grades ${plan.waiting === 1 ? "is" : "are"} waiting for a later week.`,
    plan.seenEarlier > 0 && `${plural(plan.seenEarlier, "student")} you saw in an earlier week will come back if newer records still show warning signs.`,
    unknown > 0 && `${plural(unknown, "student")} ${unknown === 1 ? "has" : "have"} too little information to judge.`,
  ].filter(Boolean);

  const groups = Object.entries(CHANGES).map(([kind, title]) => {
    const members = all.filter((e) => byStudent.get(e.student.studentId)?.kind === kind).sort(inOrder);
    return members.length > 0 && h("details", { className: "group" }, h("summary", {}, h("h3", {}, title, h("span", { className: "count" }, ` ${members.length}`))), h("ul", { className: "students" }, members.map((e) => studentRow(e, { changeOnly: true }))));
  });

  return [
    h("h1", {}, left ? `${plural(left, "student")} to see this week` : seen ? "You have seen everyone on this week's list" : "No one to see this week"),
    h("p", { className: "soft" }, `Week of ${niceDate(weekStart(today()))}.${seen ? ` ${seen} of ${plan.chosen.length} seen.` : ""}`),
    since && h("p", { className: "soft" }, `Since ${niceDate(since)}: ${Object.entries(CHANGES).map(([kind, title]) => `${[...byStudent.values()].filter((c) => c.kind === kind).length} ${title.toLowerCase()}`).join(", ")}.`),
    trialNotice(),
    ...fileNotices(),
    gradesToCheck(all),
    h("div", { className: "fields" }, field("Students I can see in a week", perWeek)),
    plan.chosen.length > 0 && h("ul", { className: "students" }, plan.chosen.map((e) => studentRow(e))),
    absent.length > 0 && h("details", { className: "group" }, h("summary", {}, h("h3", {}, "Also missing the most school", h("span", { className: "count" }, ` ${absent.length}`))), h("ul", { className: "students" }, absent.map((e) => studentRow(e)))),
    h("div", { className: "after" }, rest.map((t) => h("p", { className: "small soft" }, t)), button("See all students", () => show({ page: "list" }), "link")),
    h("h2", {}, since ? `What changed since ${niceDate(since)}` : "What changed"),
    !since && h("p", { className: "soft" }, "Open newer records later this semester to see who is newly failing, slipping or recovering."),
    since && !byStudent.size && h("p", { className: "soft" }, "No clear changes."),
    ...groups,
    gone.length > 0 && h("p", { className: "small soft" }, `${plural(gone.length, "student")} in the last records ${gone.length === 1 ? "is" : "are"} not in these: ID ${gone.slice(0, 20).join(", ")}${gone.length > 20 ? " and others" : ""}.`),
  ];
}

function resultsPage() {
  const { term } = state.roster.settings;
  const results = semesterResults(state.records, term);
  const { fGrades: f, missed: m, students, helped, waiting } = results;
  const known = new Map(entries().map((e) => [e.student.studentId, e]));
  if (!helped) {
    return [h("h1", {}, `Results for ${term}`), h("p", {}, "Nothing to show yet. Record the help you give on a student's page, then open newer records. This page compares F grades and absences before and after.")];
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summaryText(results, term));
      say("Copied. It has totals only, with no names or IDs.");
    } catch {
      say("Your browser did not allow copying.");
    }
  };
  const headings = (...names) => h("thead", {}, h("tr", {}, names.map((n) => h("th", { scope: "col" }, n))));
  const line = (name, ...values) => h("tr", {}, h("th", { scope: "row" }, name), values.map((v) => h("td", {}, v)));
  const days = (x) => (x ? percent(x.missed / x.days) : "Not known");
  const byName = students.map((s) => ({ ...s, name: known.get(s.studentId)?.student.name ?? `Student ${s.studentId}` })).sort((a, b) => a.name.localeCompare(b.name));
  return [
    h("h1", {}, `Results for ${term}`),
    h("p", { className: "soft" }, `${plural(helped, "student")} helped. ${students.length} can be compared, because there are records from before and after the first help.`),
    students.length > 0 && h("table", { className: "numbers" }, headings("All together", "Before", "After", "Change"), h("tbody", {}, f.students > 0 && line("F grades", f.before, f.after, percentChange(f.before, f.after)), m.students > 0 && line("School days missed", percent(m.before), percent(m.after), percentChange(m.before, m.after)))),
    h("div", { className: "notice" }, h("p", {}, CAUTION)),
    h("p", { className: "small soft" }, `F grades compare only classes graded both times${f.students < students.length ? `, for ${plural(f.students, "student")}` : ""}. Days missed compare the term up to the help with the days since those records${m.students < students.length ? `, for ${plural(m.students, "student")}` : ""}.${waiting ? ` ${plural(waiting, "student")} could not be compared yet.` : ""}`),
    h("div", { className: "row" }, button("Copy totals for a report", copy, "main")),
    h("h2", {}, "Help given"),
    h("table", { className: "numbers" }, h("tbody", {}, results.kinds.map(([k, n]) => line(log.HELP_KINDS[k], n)))),
    results.outcomes.length > 0 && h("h2", {}, "How the term ended, where recorded"),
    results.outcomes.length > 0 && h("table", { className: "numbers" }, h("tbody", {}, results.outcomes.map(([k, n]) => line(log.RESULTS[k], n)))),
    students.length > 0 && h("h2", {}, "Each student"),
    students.length > 0 &&
      h(
        "table",
        { className: "numbers" },
        headings("Student", "F grades", "Days missed"),
        h("tbody", {}, byName.map((s) => line(s.name, s.courses ? `${s.failedBefore} then ${s.failedAfter}` : "Not known", s.absences ? `${days(s.absences.before)} then ${days(s.absences.after)}` : "Not known"))),
      ),
  ];
}

function listPage() {
  const { students, settings } = state.roster;
  const levels = [...new Set(students.map((s) => s.gradeLevel).filter(Boolean))].sort((a, b) => a - b);
  const groups = h("div", {});

  const draw = () => {
    const words = state.search.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = entries()
      .filter(({ student: s }) => (!state.gradeLevel || s.gradeLevel === Number(state.gradeLevel)) && words.every((w) => `${s.name} ${s.studentId}`.toLowerCase().includes(w)))
      .sort(inOrder);
    groups.replaceChildren(
      ...Object.entries(GROUPS).map(([group, title]) => {
        const members = shown.filter((x) => groupOf(x.result) === group);
        if (!members.length) return "";
        const open = group === "grades" || words.length > 0;
        return h("details", { className: "group", open }, h("summary", {}, h("h2", {}, title, h("span", { className: "count" }, ` ${members.length}`))), h("ul", { className: "students" }, members.map((e) => studentRow(e))));
      }),
      shown.length ? "" : h("p", { className: "soft" }, "No students match."),
    );
  };

  draw();
  const first = [...state.results.values()].some((r) => r.reasons.length);
  return [
    h("h1", {}, first ? `All ${plural(students.length, "student")}` : "No one stands out in these records"),
    h("p", { className: "soft" }, `A grade below ${settings.passingMark}% counts as failing.`),
    trialNotice(),
    ...fileNotices(),
    h(
      "div",
      { className: "fields" },
      field("Find a student", h("input", { type: "search", value: state.search, oninput: (e) => { state.search = e.target.value; draw(); } })),
      levels.length > 1 && field("Grade level", select({ onchange: (e) => { state.gradeLevel = e.target.value; draw(); } }, [["", "All"], ...levels.map((l) => [l, l])], state.gradeLevel)),
    ),
    groups,
  ];
}

function studentPage(index) {
  const student = state.roster.students[index];
  const { studentId } = student;
  const { settings } = state.roster;
  const { term, termEnds } = settings;
  const result = state.results.get(studentId);
  const prediction = log.predictionFor(state.records, studentId, term);
  log.markShown(prediction);

  const review = prediction && log.reviewFor(state.records, prediction.id)?.verdict;
  const verdicts = result.reasons.length ? ["agree", "already_known", "not_a_concern"] : ["agree", "missed_student"];
  const help = log.helpFor(state.records, studentId);
  const change = state.changes.byStudent.get(studentId);
  const needed = neededToPass(result);
  const outcome = log.outcomeFor(state.records, studentId, term);
  const lastGrades = prediction?.inputs.prior?.courses ?? [];

  const kind = select({ onchange: () => (statusField.hidden = kind.value === "none") }, Object.entries(log.HELP_KINDS));
  const status = select({}, Object.entries(log.HELP_STATUS));
  const statusField = field("Status", status);
  const date = h("input", { type: "date", value: today(), required: true });
  const note = h("input", { type: "text", maxLength: 500 });
  const addHelp = (event) => {
    event.preventDefault();
    log.addHelp(state.records, { studentId, term, startedOn: date.value, kind: kind.value, status: status.value, note: note.value.trim() });
    changed("Added.", index);
  };

  const ended = select({ required: true, onchange: () => (counts.hidden = ended.value !== "failed_any") }, [["", "Choose"], ...Object.entries(log.RESULTS)], outcome?.result ?? "");
  const failed = h("input", { type: "number", min: 1, max: 20, value: outcome?.coursesFailed ?? "" });
  const taken = h("input", { type: "number", min: 1, max: 20, value: outcome?.coursesTaken ?? "" });
  const counts = h("div", { className: "wide fields" }, field("Classes failed (optional)", failed), field("Classes taken (optional)", taken));
  counts.hidden = ended.value !== "failed_any";
  const addOutcome = (event) => {
    event.preventDefault();
    const count = (el) => (counts.hidden || el.value === "" ? null : Number(el.value));
    failed.setCustomValidity(count(failed) !== null && count(taken) !== null && count(failed) > count(taken) ? "This is more than the classes taken." : "");
    if (!failed.reportValidity()) return;
    log.addOutcome(state.records, { studentId, term, termEnds, result: ended.value, coursesFailed: ended.value === "passed_all" ? 0 : count(failed), coursesTaken: count(taken) });
    changed("Result recorded.", index);
  };
  failed.oninput = taken.oninput = () => failed.setCustomValidity("");

  const checks = log.checksIn(state.records, term);
  const checkedNote = (course) => {
    const verdict = log.checkOf(checks, studentId, course);
    return verdict && h("span", { className: "small soft" }, verdict === "right" ? "You said this is right. " : "You said this is a mistake. ", button("Undo", () => recordCheck(student, course, "undone"), "link"), " ");
  };

  const daysEnrolled = student.daysEnrolled ?? settings.schoolDays;
  return [
    button("Back", () => history.back(), "link"),
    h("h1", {}, student.name),
    h("p", { className: "soft" }, [student.gradeLevel && `Grade ${student.gradeLevel}`, `ID ${studentId}`, GROUPS[groupOf(result)]].filter(Boolean).join(", ")),
    trialNotice(),
    h("h2", {}, "Why"),
    result.reasons.length
      ? h("ul", {}, result.reasons.map((r) => h("li", {}, reasonText(r))))
      : h("p", {}, result.level === "no_signs" ? "No warning signs in these records." : "There is not enough here to say."),
    missingText(result) && h("p", { className: "soft" }, `No usable ${missingText(result)} in these records.`),
    checkText(result) && h("p", {}, checkText(result)),
    ...result.checkMarks.map((course) => h("div", { className: "row" }, result.checkMarks.length > 1 && h("span", {}, course.name), checkButtons(student, course))),
    change && h("h2", {}, `${CHANGES[change.kind]} since ${niceDate(change.since)}`),
    change && h("ul", {}, change.notes.map((n) => h("li", {}, n))),
    needed.length > 0 && h("h2", {}, "What it takes to pass"),
    needed.length > 0 && h("ul", {}, needed.map((n) => h("li", {}, n))),
    needed.length > 0 && h("p", { className: "small soft" }, `A rough estimate. It assumes graded work is spread evenly over a semester of about ${settings.termDays ?? RULESET.settings.termDays} school days.`),
    h("h2", {}, "Suggested next step"),
    h("p", { className: "step" }, nextStep(result)),
    h("h2", {}, "Help given"),
    help.length ? h("ul", {}, help.map((x) => h("li", {}, `${niceDate(x.startedOn)}: ${log.HELP_KINDS[x.kind]}${x.status ? ` (${log.HELP_STATUS[x.status].toLowerCase()})` : ""}${x.note ? `. ${x.note}` : ""}`))) : h("p", { className: "soft" }, "Nothing recorded yet."),
    h("form", { onsubmit: addHelp }, h("div", { className: "fields" }, field("What", kind), statusField, field("Date", date), field("Note (optional)", note, "wide")), h("button", { type: "submit" }, "Add")),
    h("h2", {}, "Does this match what you know?"),
    h("div", { className: "row" }, verdicts.map((v) => {
      const b = button(log.VERDICTS[v], () => {
        log.addReview(state.records, { studentId, term, verdict: v });
        changed("Thank you. Recorded.", index);
      });
      b.setAttribute("aria-pressed", String(review === v));
      return b;
    })),
    h("h2", {}, "Records"),
    h("p", {}, absenceText({ rate: absenceRate(student, settings.schoolDays), daysAbsent: student.daysAbsent, daysEnrolled })),
    student.courses.length > 0 && h("table", {}, h("tbody", {}, student.courses.map((c) => h("tr", {}, h("th", { scope: "row" }, c.name), h("td", {}, checkedNote(c), markText(c.mark)))))),
    student.prior?.gpa != null && h("p", { className: "after" }, `GPA before this semester: ${student.prior.gpa}`),
    lastGrades.length > 0 && h("p", { className: "after" }, `Grades last semester: ${lastGrades.map((c) => `${c.name} (${markText(c.mark)})`).join(", ")}`),
    h("h2", {}, "How the term ended"),
    h("p", { className: "soft" }, "Fill this in once final grades are out. A later version will use it to learn when it was right."),
    h("form", { onsubmit: addOutcome }, h("div", { className: "fields" }, field("Result", ended), counts), h("button", { type: "submit" }, "Record result")),
  ];
}

history.replaceState({ view: { page: "start" } }, "");
show({ page: "start" }, { push: false });
