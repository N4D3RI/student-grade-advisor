// The pages: start, check the columns, this week, all students, one student, results.
// Text from files only ever enters the page as text, never as HTML.

import { ABOUT } from "./about.js";
import { BEYOND, absenceText, checkText, gpaText, listed, markText, missingText, missingWorkLine, missingWorkText, neededToPass, nextStep, reasonText, unknownNewcomers } from "./advice.js";
import { backtest, backtestText, isFinalAlready, settled, verdict } from "./backtest.js";
import { isFailing } from "./cells.js";
import { CHANGES, STILL_FAILING, allChanges } from "./changes.js";
import { EARLIER, FIELDS, failCodesIn, gradesTrimesters, gradesWholeYear, hasData, hasSemesters, mappingProblems, needsSchoolDays, newestTrimester, onlyThisYear, readTable, readTables, usePeriods } from "./columns.js";
import { FileProblem, decode } from "./csv.js";
import { codesIn, guessStart, isDaily, newestDate, schoolDaysIn } from "./days.js";
import { addFinals, finalsOf, helpedIn, lookBack, termsIn } from "./ended.js";
import { LANGUAGES, familyMessage } from "./family.js";
import { canTeach, expectedToFail, isUsed, learnFrom, pastSemester, semestersIn, setOf, suits, withSemester } from "./learning.js";
import { SHORTEST, canLock, lockText, newLock, readLocked, unlock } from "./lock.js";
import { listsAssignments, missingRows, tellsMissing } from "./missing.js";
import { contextOf, guessRestart, mayHaveStartedOver, periodOver, restartSince, restartsOf, usualTermDays, withRestart } from "./periods.js";
import { WEEKS_ASIDE, byAttendance, inOrder, outdated, weekStart, weeklyPlan } from "./plan.js";
import * as log from "./records.js";
import { CAUTION, percent, percentChange, semesterResults, summaryText } from "./results.js";
import { absenceRate, buildRoster, forScoring } from "./roster.js";
import { sampleFiles, sampleFinals } from "./sample.js";
import { betweenSemesters, guessSchoolDays, guessSpring, guessTrimester, latestTrimester, mostlyFall, newToHighSchool, sameSpring, semesterOf, spanOf } from "./schoolyear.js";
import { classColumns, useClassColumns } from "./wide.js";
import { isWorkbook, readWorkbook } from "./xlsx.js";
import { RULESET } from "../scoring/rules.js";
import { scoreAll } from "../scoring/score.js";

const GROUPS = {
  grades: "Signs in their grades",
  beyond: "Likely to need more than a check-in",
  attendance: "Missing school",
  unknown: "Not enough information",
  none: "No signs in these records",
};
function groupOf(result) {
  if (result.beyond) return "beyond";
  if (result.order !== null) return "grades";
  if (result.attendance.order !== null) return "attendance";
  return result.level === "not_enough_data" ? "unknown" : "none";
}
// How the two lists of students with signs in their grades are sorted.
const ORDER = {
  grades: "Those a check-in can still help the most come first.",
  beyond: `${BEYOND} The most urgent come first.`,
};
// How many points of 100 less a GPA from middle school counts for.
const MIDDLE_SCHOOL = RULESET.settings.urgency.middleSchool;
const MB = 1024 * 1024;
const largest = (name) => (name.toLowerCase().endsWith(".json") ? 200 : 20);

// `lock` is the key of the password for the work file. null means that the counselor wants none, undefined that nobody asked yet.
const start = () => ({ lock: undefined, roster: null, records: [], results: new Map(), changes: null, scorer: null, learned: null, expected: null, sample: false, perWeek: log.PER_WEEK, unsaved: false, search: "", gradeLevel: "" });
let state = start();
// Files waiting on the column check. They replace nothing until that page is confirmed.
let pending = null;
// A work file that waits for its password: { name, file }.
let locked = null;
// A test on a past semester. Only what is learned from two of them is kept with the current work.
let test = { files: [], finals: [], done: null, semesters: [], sample: false };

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
// Enter does what the button does. Inside another site's page a form's own submit event may never come.
const form = (go, ...children) =>
  h("form", { onsubmit: (e) => e.preventDefault(), onkeydown: (e) => e.key === "Enter" && e.target.tagName === "INPUT" && (e.preventDefault(), go()) }, ...children);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function today(daysAgo = 0) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
// Results are matched to predictions by term, so the suggested name has to change each semester.
const termOf = ({ recordsDate, wholeYear, trimester, begun = true }) => semesterOf(recordsDate, { wholeYear, trimester, begun });
const niceDate = (iso) => new Date(`${iso}T12:00`).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

let statusTimer;
function say(message) {
  $("status").textContent = message;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => ($("status").textContent = ""), 5000);
}

// ---- Moving between pages. The address never changes, so no student ID reaches browser history.

const PAGES = { start: startPage, about: aboutPage, test: testPage, tested: testedPage, check: checkPage, week: weekPage, list: listPage, results: resultsPage, save: savePage, unlock: unlockPage, student: (view) => studentPage(view.index) };
const resultsTitle = (settings) => ({ "school year": "Year results", trimester: "Trimester results" })[spanOf(settings)] ?? "Semester results";
const tabs = (settings) => [["week", "This week"], ["list", "All students"], ["results", resultsTitle(settings)]];

let current = { page: "start" };

// Where someone is on a page: the groups that are open and the control with the focus. It is put back when the page is
// drawn again and on the way back from another page. Otherwise the keyboard would start at the top every time.
// Kept here and not in the browser's history, because it can hold a name.
const places = [];
const controls = () => [...$("main").querySelectorAll("button, input, select, textarea, summary")];
const wordsIn = (el) => el.textContent.replace(/\d+/g, "");

function placeNow() {
  const el = document.activeElement;
  const at = controls().indexOf(el);
  return { open: controls().filter((c) => c.tagName === "SUMMARY" && c.parentElement.open).map(wordsIn), at, ...(at >= 0 && { id: el.id, tag: el.tagName, words: wordsIn(el) }) };
}

// The same control, or the one now in its place. Returns whether it has the focus.
function putBack({ open, at, id, tag, words }) {
  const now = controls();
  for (const c of now) if (c.tagName === "SUMMARY" && open.includes(wordsIn(c))) c.parentElement.open = true;
  if (at < 0) return false;
  const near = (list) => list.sort((a, b) => Math.abs(now.indexOf(a) - at) - Math.abs(now.indexOf(b) - at))[0];
  const next = (id && $(id)) || near(now.filter((c) => c.tagName === tag && wordsIn(c) === words)) || near([...now]);
  next?.focus({ preventScroll: true });
  return document.activeElement === next;
}

function show(view, { push = true, scroll = 0, keepPlace = false, place = null } = {}) {
  if (push) {
    history.replaceState({ view: current, scroll: scrollY, place: places.push(placeNow()) - 1 }, "");
    history.pushState({ view }, "");
  }
  current = view;
  if (keepPlace) [scroll, place] = [scrollY, placeNow()];
  $("main").replaceChildren(...PAGES[view.page](view).filter(Boolean));
  drawHeader();
  const found = place && putBack(place);
  scrollTo(0, scroll);
  if (found || keepPlace) return;
  const title = $("main").querySelector("h1");
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
}

addEventListener("popstate", (event) => {
  let view = event.state?.view ?? { page: "start" };
  if (view.page === "check" && !pending) view = { page: test.done?.term ? "results" : test.done ? "test" : "week" };
  if (view.page === "tested" && !test.done) view = { page: "test" };
  if (view.page === "student" && !state.roster?.students[view.index]) view = { page: "week" };
  if (view.page === "unlock" && !locked) view = { page: "week" };
  if (!["start", "about", "check", "test", "tested", "unlock"].includes(view.page) && !state.roster) view = { page: "start" };
  show(view, { push: false, scroll: event.state?.scroll ?? 0, place: view === event.state?.view ? places[event.state.place] : null });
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
    ...tabs(state.roster.settings).map(([page, text]) => {
      const tab = button(text, () => show({ page }), "link");
      if (current.page === page) tab.setAttribute("aria-current", "page");
      return tab;
    }),
  );
}

// ---- Opening, saving and closing

function filePicker(text, className = "", use = open) {
  const input = h("input", {
    type: "file",
    multiple: true,
    accept: ".csv,.tsv,.txt,.text,.json,.xlsx,.xls",
    onchange: () => {
      use([...input.files]);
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

// Each file as { name, text }, or { name, sheets } for an Excel workbook.
function readFiles(files) {
  for (const f of files) if (f.size > largest(f.name) * MB) throw new FileProblem(`${f.name} is larger than ${largest(f.name)} MB, which is more than this version can read.`);
  return Promise.all(files.map(async (f) => {
    const { name } = f;
    const bytes = new Uint8Array(await f.arrayBuffer());
    try {
      return isWorkbook(bytes) ? { name, sheets: await readWorkbook(bytes) } : { name, text: decode(bytes) };
    } catch (error) {
      throw error instanceof FileProblem ? new FileProblem(`${name}: ${error.message}`) : error;
    }
  }));
}

async function open(files) {
  if (!files.length) return;
  try {
    const texts = await readFiles(files);
    const saved = texts.filter((t) => t.name.toLowerCase().endsWith(".json"));
    if (saved.length) {
      if (texts.length > 1) throw new FileProblem("Open a saved work file by itself.");
      if (state.roster && state.unsaved) throw new FileProblem("You have changes that are not saved. Save or close your current work before opening another work file.");
      const file = readLocked(saved[0].text);
      if (!file) return openWork(saved[0].text);
      if (!canLock()) throw new FileProblem("This work file has a password. Your browser can only open it here when the address of this site starts with https.");
      locked = { name: saved[0].name, file };
      show({ page: "unlock" });
      $("main").querySelector("input").focus();
    } else {
      check(texts, false);
    }
  } catch (error) {
    problem(error);
  }
}

function openWork(text, lock) {
  const work = log.fromWorkFile(text);
  // What was learned just before opening this file is newer than what the file has.
  const { learned } = !state.roster && state.sample === work.sample ? state : start();
  state = { ...start(), ...work, ...(lock && { lock }), ...(learned && { learned, unsaved: true }) };
  // Adds nothing unless the rules have changed since the file was saved.
  record();
  show({ page: "week" });
}

function check(texts, sample) {
  const before = !sample && !state.sample ? state.roster?.settings : null;
  const tables = texts.flatMap(readTables);
  // Attendance that stops weeks ago says when the files are from.
  const newest = newestDate(tables, today());
  const recordsDate = newest && newest < today(7) ? newest : today();
  const [said, thirds] = [gradesWholeYear(tables), gradesTrimesters(tables)];
  const wholeYear = before?.wholeYear ?? said === true;
  // null in the work file says that the school has none, and undefined that nobody has asked yet.
  const byTrimester = before?.trimester === undefined ? !wholeYear && thirds !== false : before.trimester !== null;
  // What the work file says about this semester stays. In January only the counselor may know which it is.
  const thisTerm = ({ begun, trimester = before?.trimester }) => {
    const now = { recordsDate, wholeYear, trimester, begun };
    const same = before && (before.termEnds ? before.termEnds >= recordsDate : termOf({ ...before, wholeYear }) === termOf(now)) ? before : null;
    return { begun, trimester, term: same?.term ?? termOf(now), termStarts: same?.termStarts ?? "", termEnds: same?.termEnds ?? "", restarts: same ? restartsOf(same) : [], restartsKnown: same?.restartsKnown === true };
  };
  const lastDay = before?.termEnds > `${recordsDate.slice(0, 4) - 1}-11-15` ? before.termEnds : null;
  const guess = sample && mostlyFall(recordsDate) ? false : lastDay ? lastDay < recordsDate && guessSpring(recordsDate) : undefined;
  const begun = byTrimester ? undefined : (sameSpring(before?.begun, recordsDate) ?? (!wholeYear && betweenSemesters(recordsDate) ? guess : undefined));
  const which = byTrimester ? trimesterIn(tables, recordsDate, before) : { trimester: before?.trimester, sure: true };
  pending = {
    sample,
    tables,
    thisTerm,
    before,
    spanOpen: (said === null && before?.wholeYear === undefined) || (thirds === null && !wholeYear && before?.trimester === undefined),
    trimesterOpen: !which.sure,
    settings: {
      wholeYear,
      recordsDate,
      passingMark: before?.passingMark ?? 60,
      schoolDays: null,
      absentCodes: before?.absentCodes ?? {},
      failCodes: before?.failCodes ?? {},
      ...thisTerm({ begun, trimester: which.trimester }),
    },
  };
  matchPeriods();
  show({ page: "check" });
}

// Which trimester the records are from, going by the date, the files and the last records.
const trimesterIn = (tables, date, before) => guessTrimester(date, { newest: newestTrimester(tables, date), before });

// Works it out again, for another date or once it is known that there are trimesters. For a test of one that
// is over, the files have them all, so only the date counts.
function findTrimester() {
  const { tables, finals, settings, before } = pending;
  const { trimester, sure } = finals ? guessTrimester(settings.recordsDate) : trimesterIn(tables, settings.recordsDate, before);
  settings.trimester = trimester;
  pending.trimesterOpen = !sure;
}

// Which grades are the newest depends on the date. Files the counselor has matched by hand stay as they are.
function matchPeriods(only = null, now = undefined) {
  const { tables, finals, settings } = pending;
  for (const table of only ? [only] : [...tables, ...(finals ?? [])]) {
    if (only || !table.byHand) usePeriods(table, { date: settings.recordsDate, wholeYear: settings.wholeYear, trimester: settings.trimester, begun: settings.begun, over: Boolean(finals), final: Boolean(finals?.includes(table)), now });
  }
}

function scoreRoster({ students, settings }, listLength) {
  return scoreAll(students.map(forScoring), { ...contextOf(settings), listLength }, RULESET);
}

function score(roster) {
  const scored = scoreRoster(roster, state.perWeek);
  state.scorer = scored.scorer;
  state.results = new Map(scored.results.map((r) => [r.studentId, r]));
  return scored;
}

// Notes when the newest records show that grades started over. The page says so, with a way to undo it.
function noteRestart(roster) {
  const { settings } = roster;
  const since = restartSince(log.lastBefore(state.records, settings), roster);
  if (since) Object.assign(settings, { restarts: withRestart(restartsOf(settings), since), restartsKnown: false });
}

function record() {
  const roster = log.forThisTerm(state.roster, state.records);
  log.addPredictions(state.records, roster, score(roster));
  state.changes = allChanges(state.records, roster);
  state.expected = isUsed(state.learned, roster.settings) ? expectedToFail(roster, state.learned) : null;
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

// Learns from the semesters that were tested and from those in the open work. What came of it is
// used right away when it did better. Made-up and real students are kept apart.
function learnNow(tested, sample) {
  const own = !state.roster || state.sample === sample;
  const semesters = [...(own ? semestersIn(state.records) : []), ...tested].reduce((list, s) => withSemester(list, s), []);
  const learned = learnFrom(semesters, state.sample === sample ? state.learned : null);
  if (learned && own) {
    Object.assign(state, { learned, sample, unsaved: true });
    if (state.roster) record();
  }
  return { learned, own, semesters };
}

// The first time the counselor is asked about a password. Later saves use the same one.
function save() {
  if (state.lock === undefined && canLock()) show({ page: "save" });
  else download();
}

async function download() {
  const { lock, sample } = state;
  const work = log.toWorkFile(state);
  state.unsaved = false;
  try {
    const url = URL.createObjectURL(new Blob([lock ? await lockText(work, lock) : work], { type: "application/json" }));
    h("a", { href: url, download: `${sample ? "made-up-" : ""}check-ins-${today()}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    say(`Your work file is in your downloads. ${lock ? "It opens only with your password." : "It holds student records, so keep it somewhere your school allows."}`);
  } catch (error) {
    state.unsaved = true;
    problem(error);
  }
  drawHeader();
}

function close() {
  const leave = () => {
    state = start();
    pending = null;
    show({ page: "start" });
    places.length = 0;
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
    h("p", { className: "soft" }, "You can choose more than one file at once, or drop them here. Excel (.xlsx) and CSV files both work. To carry on from last time, open the work file you saved."),
    h("h2", {}, "Test it on a semester that is over"),
    h("p", {}, "See how many of the students who failed a class the list would have named, using a past semester at your own school. With two past semesters, it also learns how many to expect this semester."),
    h("div", { className: "row" }, button("Test a past semester", () => show({ page: "test" }))),
    h("h2", {}, "Student records stay on this computer"),
    h("p", {}, "Files are read inside your browser and are not sent anywhere. Nothing is kept after you close the page unless you save it yourself. Check with your school before using real records."),
    h("p", {}, aboutLink()),
  );
  return [drop];
}

const ABOUT_TITLE = "How it works, and how far to trust it";
const aboutLink = () => button(ABOUT_TITLE, () => show({ page: "about" }), "link screen");

function aboutPage() {
  const list = (tag, items) => h(tag, {}, items.map((text) => h("li", {}, text)));
  const block = (b) =>
    typeof b === "string" ? h("p", {}, b)
    : b.rows ? h("table", { className: "numbers" }, headings(...b.head), h("tbody", {}, b.rows.map((row) => line(...row))))
    : b.steps ? list("ol", b.steps) : list("ul", b.list);
  return [
    button("Back", () => history.back(), "link"),
    h("h1", {}, ABOUT_TITLE),
    ...ABOUT.flatMap(([title, ...blocks]) => [h("h2", {}, title), ...blocks.map(block)]),
    h("div", { className: "row" }, button("Print this page", () => print())),
  ];
}

// The whole window accepts a drop, so a near miss does not make the browser open the file.
for (const type of ["dragover", "dragleave", "drop"]) {
  addEventListener(type, (event) => {
    event.preventDefault();
    $("drop")?.classList.toggle("over", type === "dragover");
    if (type === "drop") open([...event.dataTransfer.files]);
  });
}

function savePage() {
  const typed = () => h("input", { type: "password", autocomplete: "new-password", "aria-describedby": "password-rules" });
  const [password, again] = [typed(), typed()];
  const saveWith = (lock) => {
    state.lock = lock;
    download();
    history.back();
  };
  const go = async () => {
    if (password.value.length < SHORTEST) return problem(new FileProblem(`This password is too short. Use at least ${SHORTEST} characters.`));
    if (password.value !== again.value) return problem(new FileProblem("The two passwords are not the same. Type them again."));
    main.disabled = true;
    saveWith(await newLock(password.value));
  };
  const main = button("Save", go, "main");
  return [
    button("Back", () => history.back(), "link"),
    h("h1", {}, state.lock ? "Choose another password" : "Choose a password for your work file"),
    h("p", {}, "The file holds names, grades and your notes. With a password nobody else can read it, even if it is lost or sent to the wrong person."),
    form(go,
      h("div", { className: "fields" }, field("Password", password), field("The same password again", again)),
      h("p", { id: "password-rules", className: "small soft" }, `At least ${SHORTEST} characters. A few words that do not belong together are easy to remember. Nobody can reset it, so keep it where you keep your other passwords.`),
      h("div", { className: "row" }, main, button("Save without a password", () => saveWith(null))),
    ),
    state.lock && h("p", { className: "small soft" }, "Files you saved before still open with the old one."),
    h("p", { className: "small soft" }, "The grades and attendance files you opened stay as they are, without a password. Delete them when you no longer need them."),
  ];
}

function unlockPage() {
  const password = h("input", { type: "password", autocomplete: "current-password" });
  const go = async () => {
    main.disabled = true;
    try {
      const { text, lock } = await unlock(locked.file, password.value);
      openWork(text, lock);
      locked = null;
    } catch (error) {
      problem(error);
      password.select();
    }
    main.disabled = false;
  };
  const main = button("Open", go, "main");
  return [
    button("Back", () => history.back(), "link"),
    h("h1", {}, "This work file has a password"),
    form(go, h("div", { className: "fields" }, field(`Password for ${locked.name}`, password)), h("div", { className: "row" }, main)),
  ];
}

// The two sets of files for a test: partway through the semester, and how it ended.
function testPage() {
  const pick = (key) => async (files) => {
    if (!files.length) return;
    try {
      const texts = await readFiles(files);
      test[key] = texts.flatMap(readTables);
      show({ page: "test" }, { push: false, keepPlace: true });
    } catch (error) {
      problem(error);
    }
  };
  const chosen = (key) => test[key].length > 0 && h("p", { className: "soft" }, `Chosen: ${test[key].map((t) => t.name).join(", ")}`);
  const next = (files, finals, settings, sample) => {
    const all = [...files, ...finals];
    const [wholeYear, thirds] = [gradesWholeYear(all), gradesTrimesters(all)];
    pending = { sample, tables: files, finals, spanOpen: wholeYear === null || (thirds === null && !wholeYear), settings: { term: "Past semester", wholeYear: wholeYear === true, termStarts: "", termEnds: "", recordsDate: "", passingMark: 60, schoolDays: null, ...settings } };
    if (!wholeYear && thirds !== false) findTrimester();
    matchPeriods();
    show({ page: "check" });
  };
  // The second time, the students of the semester before.
  const madeUp = () => {
    const [seed, date] = test.sample && test.semesters.length ? [777, today(211)] : [undefined, today(21)];
    next(...[sampleFiles({ earlier: true, count: 400, seed }), sampleFinals(400, seed)].map((files) => files.map((f) => readTable(f.name, f.text))), { recordsDate: date }, true);
  };
  return [
    button("Back", () => history.back(), "link"),
    h("h1", {}, "Test the list on a semester that is over"),
    h("p", {}, "You need two exports from the same semester, or from the same school year if classes at your school get one final grade for the year. The list is worked out from the first one only, then compared with the second. The files stay on this computer, and no student in them is saved."),
    h("h2", {}, "1. Grades from partway through"),
    h("p", {}, "For example, first quarter or progress report grades. Add attendance for the same days, and last year's GPA, if you have them."),
    h("div", { className: "row" }, filePicker("Choose files", "", pick("files"))),
    chosen("files"),
    h("h2", {}, "2. Final grades"),
    h("p", {}, "The grade each class ended with. It can be the same file. One export with every quarter and semester grade is enough for both steps. If it goes back a few years, as stored grades and transcripts do, you can also test the first day of a semester, before there were any grades."),
    h("div", { className: "row" }, filePicker("Choose files", "", pick("finals"))),
    chosen("finals"),
    test.semesters.length > 0 && moreSemesters() && h("p", { className: "soft" }, `These files have more than one ${spanOf(test.semesters.at(-1))}. To test another one, press Continue and enter a date from it.`),
    h("div", { className: "row after" }, button("Continue", () => (test.files.length && test.finals.length ? next(test.files, test.finals, {}, false) : problem(new FileProblem("Choose both sets of files first."))), "main"), button("Try it with made-up students", madeUp)),
  ];
}

const VERDICT = { better: "did better than", same: "did about as well as", worse: "did worse than" };

const headings = (...names) => h("thead", {}, h("tr", {}, names.map((n) => h("th", { scope: "col" }, n))));
const line = (name, ...values) => h("tr", {}, h("th", { scope: "row" }, name), values.map((v) => h("td", {}, v)));

// Files with the grades of more than one semester stay chosen for the next test.
const moreSemesters = () => test.files.length > 0 && test.finals.length > 0 && [...test.files, ...test.finals].every(hasSemesters);
function testAnother() {
  test = { ...test, ...(!moreSemesters() && { files: [], finals: [] }), done: null };
  show({ page: "test" });
}

// What was learned from past semesters. It is used without asking once it has done better on the
// newest one, so this says so and has a way to undo it.
function learnedSection(learned, { semesters = [], own = true } = {}) {
  const newest = semesters.at(-1) ?? learned ?? state.roster?.settings;
  const span = spanOf(newest);
  const more = button(`Test ${semesters.length ? "another" : "a past"} ${span}`, testAnother);
  if (!learned) {
    const few = semesters.filter((s) => !canTeach(s)).map((s) => s.name);
    return [
      h("h2", {}, "Let it learn from your school"),
      few.length > 0 && h("p", {}, `Too few students failed a class in ${listed(few)} to learn from.`),
      h("p", {}, `With ${semesters.length ? `one more ${span}` : `two past ${span}s`}, it can learn how many of your students to expect to fail a class. It learns from the older one and has to do better on the newer one before anything changes.`),
      h("div", { className: "row" }, more),
    ];
  }
  const { from, tested: t, used } = learned;
  const fits = suits(learned, state.roster?.settings ?? learned);
  const outcome = !t.better ? "It did not clearly do better there, so nothing changes."
    : !own ? "It did better there. Made-up and real students are kept apart, so nothing changes in your open work."
    : !fits ? `It did better there, but the scoring rules or how your classes are graded have changed since. Test two past ${spanOf(state.roster?.settings ?? learned)}s again to use it.`
    : !used ? "It did better there, but you turned it off."
    : `It did better there, so it is used from now on. This week shows how many students to expect to fail a class, and who comes first stays the same.${state.roster ? "" : ` Open this ${span}'s records next, and save your work to keep it.`}`;
  const use = () => {
    learned.used = !used;
    state.unsaved = true;
    if (state.roster) record();
    show(current, { push: false, keepPlace: true });
    say(used ? "Undone. Nothing it learned is used now." : "It is used again.");
  };
  return [
    h("h2", {}, "What it learned from your school"),
    h("p", {}, `It learned from ${listed(from)}, and was then tried out on ${t.name}, which it had not seen. ${outcome}`),
    h("table", { className: "numbers" }, headings(`${t.name}, ${t.failed} students failed a class`, "Before", "After"), h("tbody", {},
      line("Students it expected to fail", t.before.named, t.after.named),
      line("Of those, failed a class", Math.round(t.before.right), Math.round(t.after.right)),
      t.before.f1 !== null && t.after.f1 !== null && line("F1 score", percent(t.before.f1), percent(t.after.f1)),
    )),
    h("p", { className: "small soft after" }, "The F1 score counts both kinds of mistake: students it missed, and students it expected to fail who passed. 100% would be no mistakes."),
    h("div", { className: "row" }, t.better && own && fits && button(used ? "Undo" : "Use it", use), more),
  ];
}

function testedPage() {
  const { result: r, settings, has, issues, sample, learned, own, semesters, helped = 0 } = test.done;
  const of = (n, total) => `${Math.round(n)} (${percent(Math.round(n) / total)})`;
  const longest = r.lists.at(-1)?.length;
  const span = spanOf(settings);
  const text = backtestText(r, settings, has, { learned, helped });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      say("Copied. It has totals only, with no names or IDs.");
    } catch {
      say("Your browser did not allow copying.");
    }
  };
  return [
    button("Back", () => history.back(), "link"),
    h("h1", {}, verdict(r) ? `The list ${VERDICT[verdict(r)]} sorting by ${r.early ? `last ${span}'s` : "number of"} Fs` : "Too few students to compare the two lists"),
    h("p", { className: "soft" }, `${sample ? "Made-up students. " : ""}${plural(r.students, "student")} with both, ${r.failed} of whom failed a class. Records from ${niceDate(settings.recordsDate)}.${r.unmatched ? ` ${plural(r.unmatched, "student")} had no final grade and ${r.unmatched === 1 ? "was" : "were"} left out.` : ""}`),
    r.early && h("p", { className: "soft" }, "Nobody had a grade yet, so both lists rest on what was known from before."),
    helped > 0 && h("p", { className: "soft" }, `You helped ${helped} of them. Those who then passed count as passed here, so the list may have been right more often than this shows.`),
    r.lists.length > 0 &&
      h(
        "table",
        { className: "numbers" },
        headings("Went on to fail a class", "This list", r.early ? `Last ${span}'s Fs first` : "Most Fs first"),
        h("tbody", {}, r.lists.map((l) => line(`Of the first ${l.length} students`, of(l.list, l.length), of(l.simple, l.length))), r.order && line("Pairs of students in the right order", percent(r.order.list), percent(r.order.simple))),
      ),
    h("p", { className: "small soft after" }, `This list has the students most likely to fail a class first. The weekly list uses the same estimate, but starts with those a check-in can still help the most. ${r.early ? `Last ${span}'s Fs first is the list you could make without this tool: students who failed the most classes last ${span}, then the lowest GPA.` : "Most Fs first is the list you could make without this tool: students failing the most classes, then the lowest grade."} A pair is one student who failed a class and one who did not. It is in the right order when the one who failed is higher on the list.`),
    r.noSign > 0 && h("p", {}, `${r.noSign} of the ${plural(r.failed, "student")} who failed a class had no warning sign in these records.`),
    r.byGrade.length > 1 && h("h2", {}, "By grade level"),
    r.byGrade.length > 1 && h("table", { className: "numbers" }, headings("Grade", "Students", "Failed a class", `Of those, in the first ${longest}`), h("tbody", {}, r.byGrade.map((g) => line(g.level, g.students, g.failed, g.caught)))),
    issueList(issues),
    ...learnedSection(learned, { semesters, own }),
    // Totals about a handful of students can say too much about one of them.
    r.students >= 30 && h("h2", {}, "Share the totals"),
    r.students >= 30 && h("p", {}, "This list has not been tested at a US high school once there are grades. If you pass these totals on to the people who maintain it, they can see whether it works at a school like yours. This is all there is in them:"),
    r.students >= 30 && h("pre", {}, text),
    r.students >= 30 && h("div", { className: "row" }, button("Copy totals", copy, "main")),
  ];
}

// In the choice of a class column: the file has a column for each class.
const EACH = -2;
const OF_EACH = ["grade", "period", ...EARLIER, "lastGrade"];
const OF_DAYS = ["absenceDate", "absenceCode", "classPeriod"];
// In a list of assignments, what it can have, and what only such a list has.
const OF_LISTS = ["studentId", "name", "course", "grade", "assignment"];
const OF_WORK = ["dueDate", "workStatus", "workScore"];

// Boxes to tick. `items` are { value, label, hint, checked }, and `use` gets the values that are ticked.
function choices(title, items, use) {
  const boxes = items.map(({ value, label, hint, checked }) => {
    const box = h("input", { type: "checkbox", checked, onchange: () => use(boxes.filter((b) => b.box.checked).map((b) => b.value)) });
    return { box, value, label: h("label", {}, box, h("span", {}, label, hint && h("span", { className: "small soft" }, hint))) };
  });
  return h("fieldset", {}, h("legend", {}, title), h("div", { className: "choices" }, boxes.map((b) => b.label)));
}

function checkPage() {
  // `closing` is the term that final grades are opened for. A past semester to test has none.
  const { tables, finals = null, settings, closing = null } = pending;

  // One choice can change others, so each control says how to show the newest state.
  const updates = [];
  const refresh = () => updates.forEach((update) => update());

  // For a choice that changes what the file's rows are.
  const readAgain = (table, columns) => {
    table.byHand = true;
    useClassColumns(table, columns);
    matchPeriods(table);
  };

  const ofFinals = ["studentId", "course", "grade", ...EARLIER, "schoolYear", "period"];
  const columnsOf = (fields, title) => (table) => {
    const { headers, rows } = table.wide ?? table;
    const options = [[-1, "Not in this file"], ...headers.map((name, i) => [i, name])];
    const example = (i) => (i >= 0 ? (rows.find((r) => r.cells[i])?.cells[i] ?? "empty") : "");
    const id = `class-${[...tables, ...(finals ?? [])].indexOf(table)}`;
    const chosen = (key, column) => {
      const { mapping, wide } = table;
      if (key === "course" && (wide || column === EACH)) {
        readAgain(table, column === EACH ? classColumns(table) : null);
        if (column !== EACH) table.mapping.course = column;
        show({ page: "check" }, { push: false, keepPlace: true });
        $(id).closest("details")?.toggleAttribute("open", true);
        return $(id).focus();
      }
      mapping[key] = column;
      table.byHand = true;
      if (wide?.columns.includes(column)) {
        readAgain(table, wide.columns.filter((i) => i !== column));
        return show({ page: "check" }, { push: false, keepPlace: true });
      }
      if (key === "grade" && column < 0) for (const earlier of EARLIER) mapping[earlier] = -1;
      else if (["grade", "period", "schoolYear"].includes(key)) matchPeriods(table, mapping.period >= 0 ? table.periods?.now : key === "grade" ? column : undefined);
      refresh();
    };
    const chooser = ({ key, label }) => {
      const hint = h("span", { className: "small soft" });
      const all = key === "course" ? [options[0], [EACH, "One column per class"], ...options.slice(1)] : options;
      const control = select({ ...(key === "course" && { id }), onchange: (e) => chosen(key, Number(e.target.value)) }, all, table.mapping[key]);
      updates.push(() => {
        const column = key === "course" && table.wide ? EACH : table.mapping[key];
        control.value = column;
        hint.textContent = column >= 0 ? `For example: ${example(column)}` : "\u00a0";
      });
      const named = label.replace("semester", spanOf(settings));
      return key === "period" ? [h("div", {}, field(named, control), hint), newestPeriod(table)] : h("div", {}, field(named, control), hint);
    };
    // With a column for each quarter, the choices that go together are shown together.
    const quarters = table.periods && table.mapping.period < 0;
    const shown = (f) => table.mapping[f.key] >= 0 || (quarters && f.key === "earlierGrade");
    const isFinal = finals?.includes(table);
    const slots = isFinal ? [] : EARLIER.slice(0, settings.wholeYear ? 3 : 2);
    const spare = (key) => EARLIER.includes(key) && table.mapping[key] < 0 && !slots.includes(key);
    const usable = fields.filter((f) => !(table.wide && OF_EACH.includes(f.key)) && !(table.mapping.grade >= 0 && OF_DAYS.includes(f.key)) && !spare(f.key) && (listsAssignments(table) ? [...OF_LISTS, ...OF_WORK].includes(f.key) : !OF_WORK.includes(f.key)));
    const averaged = h("p", { className: "small soft" }, `This file has no grade for the whole ${spanOf(settings)}, so the average of its grading periods is used.`);
    updates.push(() => (averaged.hidden = !(table.mapping.earlierGrade >= 0 || table.periods?.earlier.length)));
    const older = h("p", { className: "small soft" });
    updates.push(() => {
      const { rows: old, later, from, to, middleSchool } = table.past ?? {};
      older.hidden = !table.past;
      older.textContent = [
        old?.size && (isFinal ? "Grades from earlier school years are not used."
          : middleSchool ? `Everyone in this file is in grade 8 or below, so it is read as a middle school's file from ${to}. What it says counts as last year's.`
          : `Grades from ${from === to ? to : `${from} to ${to}`} are from before this school year. They tell how last ${spanOf(settings)} ended, how many classes a student failed before it, and a GPA if the files have none.`),
        later?.size && `${plural(later.size, "row")} from after this school year ${later.size === 1 ? "is" : "are"} left out.`,
      ].filter(Boolean).join(" ");
    });
    const listOnly = h("p", { className: "small soft" });
    updates.push(() => {
      listOnly.hidden = isFinal || (hasData(table) ? !listsAssignments(table) : !tables.some(hasData));
      listOnly.textContent = listsAssignments(table) ? `${missingRows(table).length} of ${plural(rows.length, "row")} are read as work that was not handed in. It does not change the list. A student's page shows it, and so does the message for the family.`
        : tellsMissing(table) ? "The missing assignments do not change the list. A student's page shows them, and so does the message for the family."
        : `This file has no grades or attendance, so it only says who is a student now${table.mapping.course >= 0 ? " and which classes they take" : ""}.`;
    });
    const found = usable.filter(shown);
    const rest = usable.filter((f) => !shown(f));
    return [
      h("h2", {}, title, table.name, h("span", { className: "count" }, `, ${plural(rows.length, "row")}`)),
      h("div", { className: "fields" }, found.flatMap(chooser), table.wide && newestPeriod(table)),
      isFinal && averaged,
      older,
      listOnly,
      ...(table.wide ? classChoices(table, example) : []),
      failChoices(table),
      codeChoices(table),
      rest.length > 0 && h("details", { open: mappingProblems([table], { schoolDays: 1 }, tables).length > 0 }, h("summary", {}, "Columns not found"), h("div", { className: "fields" }, rest.flatMap(chooser))),
    ];
  };
  // In a file with a column for each class, which columns those are.
  function classChoices(table, example) {
    const { headers, columns } = table.wide;
    const mapped = new Set(Object.values(table.mapping));
    const likely = new Set([...columns, ...classColumns({ ...table.wide, mapping: table.mapping })]);
    const ticked = { likely: columns, other: [] };
    const list = (key, title, test) => {
      const items = headers.map((label, value) => ({ value, label, hint: `For example: ${example(value)}`, checked: columns.includes(value) })).filter((c) => !mapped.has(c.value) && test(c.value));
      return items.length > 0 && choices(title, items, (values) => {
        ticked[key] = values;
        readAgain(table, [...ticked.likely, ...ticked.other].sort((a, b) => a - b));
        refresh();
      });
    };
    const other = list("other", "Tick any that has the grades of a class", (i) => !likely.has(i));
    return [
      likely.size > 0 && list("likely", "Columns with the grades of a class", (i) => likely.has(i)),
      other && h("details", { open: !likely.size }, h("summary", {}, "Other columns"), other),
    ];
  }
  // Which of the codes among the grades stand for a failed class.
  function failChoices(table) {
    const box = h("div");
    let shown = null;
    updates.push(() => {
      const codes = failCodesIn(table, settings.failCodes);
      const now = codes.map((c) => c.code).join(" ");
      if (now === shown) return;
      shown = now;
      box.replaceChildren(...(codes.length ? [choices("Count as failing", codes.map(({ code, rows, fails }) => ({ value: code, label: code, hint: plural(rows, "grade"), checked: fails })), (ticked) => {
        settings.failCodes = { ...settings.failCodes, ...Object.fromEntries(codes.map(({ code }) => [code, ticked.includes(code)])) };
      })] : []));
    });
    return box;
  }
  // In a file with a row for each absence, which codes are absences.
  function codeChoices(table) {
    const box = h("div");
    let shown = null;
    updates.push(() => {
      const column = isDaily(table) ? table.mapping.absenceCode : -1;
      if (column === shown) return;
      shown = column;
      const codes = column >= 0 ? codesIn(table, settings.absentCodes) : [];
      box.replaceChildren(...(codes.length ? [choices("Count as absent", codes.map(({ code, rows, counts }) => ({ value: code, label: code || "No code", hint: plural(rows, "row"), checked: counts })), (ticked) => {
        settings.absentCodes = { ...settings.absentCodes, ...Object.fromEntries(codes.map(({ code }) => [code, ticked.includes(code)])) };
      })] : []));
    });
    return box;
  }
  // In a file with a row for each grading period, the one with the newest grades.
  function newestPeriod(table) {
    const names = table.periods?.found ?? [];
    const control = select({ onchange: (e) => {
      table.byHand = true;
      matchPeriods(table, e.target.value);
      refresh();
    } }, names.map((p) => [p.key, p.label]), table.periods?.now);
    const hint = h("span", { className: "small soft" });
    const isFinal = finals?.includes(table);
    const box = h("div", {}, field(isFinal ? "Final grades are in" : "Newest grades are in", control), hint);
    updates.push(() => {
      box.hidden = table.mapping.period < 0 || !table.periods?.found.length;
      if (box.hidden) return;
      const { now, earlier, last, found } = table.periods;
      // In the first weeks after New Year, only the counselor knows whether the fall is over.
      const begins = now === null || (!finals && !settings.wholeYear && (settings.trimester ? settings.trimester > 1 : /-0[12]-/.test(settings.recordsDate)));
      if (!names.length || control.options.length !== found.length + begins) {
        control.replaceChildren(...found.map((p) => h("option", { value: p.key }, p.label)), ...(begins ? [h("option", { value: "" }, "None yet")] : []));
      }
      control.value = now ?? "";
      const label = (key) => found.find((p) => p.key === key).label;
      hint.textContent = [earlier.length && `${isFinal ? "Averaged with" : `Earlier this ${spanOf(settings)}`}: ${[...new Set(earlier)].map(label).join(", ")}.`, last && `Last ${spanOf(settings)}: ${label(last)}.`].filter(Boolean).join(" ") || "\u00a0";
    });
    return box;
  }
  const columns = [
    ...tables.map(columnsOf(FIELDS, finals && "Partway through: ")),
    ...(finals ?? []).map(columnsOf(FIELDS.filter((f) => ofFinals.includes(f.key)), "Final grades: ")),
  ];

  const input = (key, props) =>
    h("input", {
      value: settings[key] ?? "",
      ...props,
      oninput: (e) => {
        settings[key] = props.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value.trim();
        if (key === "recordsDate") {
          settings.begun = sameSpring(settings.begun, settings.recordsDate);
          if (settings.trimester) findTrimester();
          matchPeriods();
        }
        if (key === "term") pending.termByDate = false;
        refresh();
      },
    });
  // Until the counselor names the term, its name follows the date and what a final grade covers.
  pending.termByDate ??= settings.term === termOf(settings);
  const term = input("term", { type: "text", maxLength: 60 });
  updates.push(() => {
    if (pending.termByDate && settings.recordsDate) settings.term = term.value = termOf(settings);
  });
  // Draws the page again after an answer. A question at the top goes away with it, and the focus with that.
  const again = (id) => {
    show({ page: "check" }, { push: false, keepPlace: document.activeElement?.id === id });
  };
  // Between two semesters or trimesters the date alone does not say which one the records are from.
  const useTerm = (answer, id) => {
    const now = { begun: settings.begun, trimester: settings.trimester, ...answer };
    Object.assign(settings, pending.thisTerm?.(now) ?? now);
    Object.assign(pending, { ...(answer.trimester && { spanOpen: false, trimesterOpen: false }), termByDate: undefined, starts: undefined, startEntered: false, startedOver: undefined, entered: false });
    matchPeriods();
    again(id);
  };
  const useBegun = (yes) => useTerm({ begun: yes && guessSpring(settings.recordsDate) }, "begun");
  const useTrimester = (trimester) => useTerm({ trimester }, "trimester");
  const onlyFall = () => tables.some((t) => t.periods?.newest === 1);
  const unclear = () => !closing && !settings.wholeYear && !settings.trimester && betweenSemesters(settings.recordsDate) && (settings.begun !== undefined || mostlyFall(settings.recordsDate) || onlyFall()) && !tables.some((t) => t.periods?.trimesters);
  const spring = select({ id: "begun", onchange: (e) => useBegun({ yes: true, no: false }[e.target.value]) }, [["", "Choose"], ["yes", finals ? "Had begun" : "Has begun"], ["no", finals ? "Had not begun yet" : "Has not begun yet"]]);
  const springField = field("The spring semester", spring);
  const springOpen = h("div", { className: "notice" }, h("p", {}, h("strong", {}, finals ? "Had the spring semester begun by then? " : "Has the spring semester begun? "), "Some schools start it in the first days of January and others up to five weeks later. It decides which grades count as last semester's."), h("div", { className: "row" }, button(finals ? "It had begun" : "It has begun", () => useBegun(true)), button("Not yet", () => useBegun(false))));
  updates.push(() => {
    springField.hidden = !unclear();
    springOpen.hidden = springField.hidden || settings.begun !== undefined;
    spring.value = settings.begun === undefined ? "" : settings.begun ? "yes" : "no";
  });
  const trimester = select({ id: "trimester", onchange: (e) => useTrimester(Number(e.target.value)) }, [[1, "The first"], [2, "The second"], [3, "The third"]], settings.trimester);
  const next = () => ["second", "third"][latestTrimester(settings.recordsDate) - 2];
  const nextBegun = h("strong");
  const trimesterOpen = h("div", { className: "notice" }, h("p", {}, nextBegun, "Schools start it in different weeks, and these files do not say. It decides which grades count as last trimester's."), h("div", { className: "row" }, [[finals ? "It had begun" : "It has begun", 0], ["Not yet", 1]].map(([text, back]) => button(text, () => useTrimester(latestTrimester(settings.recordsDate) - back)))));
  updates.push(() => {
    trimesterOpen.hidden = closing || !settings.trimester || !pending.trimesterOpen;
    nextBegun.textContent = finals ? `Had the ${next()} trimester begun by then? ` : `Has the ${next()} trimester begun? `;
    trimester.value = settings.trimester;
  });
  const useSpan = (covers) => {
    settings.wholeYear = covers === "school year";
    Object.assign(pending, { spanOpen: false, trimesterOpen: false });
    if (covers === "trimester") findTrimester();
    else settings.trimester = null;
    matchPeriods();
    again("span");
  };
  const spanQuestion = () => {
    const thirds = Boolean(settings.trimester);
    return h("div", { className: "notice" }, h("p", {}, h("strong", {}, `Does a final grade cover a semester${thirds ? ", a trimester" : ""} or the whole year? `), `These files do not say, and it decides whether grades from ${thirds ? "earlier in the school year" : "the fall"} still count${thirds ? "" : " in spring"}.`), h("div", { className: "row" }, SPANS.filter(([covers]) => thirds || covers !== "trimester").map(([covers, text]) => button(text, () => useSpan(covers)))));
  };
  const SPANS = [["semester", "A semester"], ["trimester", "A trimester"], ["school year", "The whole school year"]];
  const span = select({ id: "span", onchange: (e) => useSpan(e.target.value) }, SPANS, spanOf(settings));
  // A list of absences often goes back to August, or further.
  const starts = (pending.starts ??= settings.termStarts ?? "");
  const firstDay = h("input", { type: "date", value: settings.termStarts ?? "", oninput: (e) => {
    pending.startEntered = true;
    settings.termStarts = e.target.value;
    refresh();
  } });
  const firstDayField = field(`First day of the ${settings.trimester ? "trimester" : "semester or school year"}`, firstDay);
  updates.push(() => {
    firstDayField.hidden = !tables.some(isDaily);
    if (!pending.startEntered) settings.termStarts = firstDay.value = starts || (firstDayField.hidden ? "" : guessStart(tables, settings));
  });

  const firstDayHint = h("p", { className: "small soft" }, `To test the list before there were any grades, enter the first day of a ${spanOf(settings)}. With a later date, grades from the grading periods that had ended by then count.`);
  updates.push(() => (firstDayHint.hidden = !tables.some((t) => t.past?.rows.size)));
  const days = field("School days so far", input("schoolDays", { type: "number", min: 1, max: 366 }));
  const daysHint = h("p", { className: "small soft" });
  // Not asked for when the file counts the days itself.
  const daysKnown = () => tables.some((t) => t.mapping.daysEnrolled >= 0) && !needsSchoolDays(tables);
  updates.push(() => {
    days.hidden = daysKnown();
    const guess = settings.recordsDate ? (schoolDaysIn(tables, settings) ?? guessSchoolDays(settings)) : null;
    daysHint.textContent = guess && !days.hidden ? `Going by ${tables.some(isDaily) ? "the files and " : ""}these dates, about ${guess} school days have passed. Enter the number if you know it. An early grade counts for less than a late one.` : "";
  });

  // Some schools start grades over every quarter or six weeks. The files may say which one this is.
  const { restarts, known } = (pending.startedOver ??= { restarts: restartsOf(settings), known: settings.restartsKnown });
  const newest = () => tables.find((t) => t.periods)?.periods ?? null;
  const startedOver = h("input", { type: "date", value: restartsOf(settings).at(-1) ?? "", onchange: (e) => {
    pending.entered = true;
    Object.assign(settings, { restarts: withRestart(restarts, e.target.value), restartsKnown: true });
  } });
  const startField = field("Grades started over on (optional)", startedOver);
  const startHint = h("p", { className: "small soft" });
  updates.push(() => {
    const period = newest();
    settings.periodOver = period !== null && periodOver(period, settings);
    startField.hidden = period !== null && (period.part <= 1 || settings.periodOver);
    startHint.hidden = startField.hidden && !settings.periodOver;
    startHint.textContent = settings.periodOver ? `The newest grades are from grading period ${period.part} of this ${spanOf(settings)}. It is over by this date, so they are taken as final.`
      : period ? `The newest grades are only from grading period ${period.part} of this ${spanOf(settings)}. The day it began is a guess, so correct it if you know it.` : "Some schools start grades from zero every quarter or six weeks. If yours does, and these grades cover only the current one, enter the day it began.";
    if (pending.entered && !startField.hidden) return;
    const start = !period ? restarts.at(-1) : period.part <= 1 ? null : restarts.length === period.part - 1 ? restarts.at(-1) : guessRestart(period, settings);
    startedOver.value = start ?? "";
    Object.assign(settings, { restarts: start ? withRestart(restarts, start) : [], restartsKnown: period ? true : known });
  });
  refresh();

  const confirm = () => {
    try {
      const problems = mappingProblems(tables, settings);
      if (!settings.recordsDate) problems.push("Enter the date the records are from.");
      if (!settings.term) problems.push(`Enter a name for the ${spanOf(settings)}.`);
      if (!springOpen.hidden) problems.push(finals ? "Say whether the spring semester had begun." : "Say whether the spring semester has begun.");
      if (!trimesterOpen.hidden) problems.push(`Say whether the ${next()} trimester ${finals ? "had" : "has"} begun.`);
      if (!firstDayField.hidden && !(settings.termStarts && settings.termStarts <= settings.recordsDate)) problems.push(`Enter the first day of the ${spanOf(settings)}, so that absences from before it are left out.`);
      if (restartsOf(settings).at(-1) > settings.recordsDate) problems.push("Grades cannot have started over after the date of these records.");
      for (const t of finals ?? []) if (t.mapping.studentId < 0 || t.mapping.grade < 0) problems.push(`${t.name}: choose the student ID and the final grade.`);
      if (!(settings.passingMark > 0 && settings.passingMark <= 100)) problems.push("Enter a lowest passing grade from 1 to 100.");
      if (problems.length) throw new FileProblem(problems.join(" "));
      if (closing) return recordFinals(finalGrades());
      if (daysKnown()) settings.schoolDays = null;
      const roster = buildRoster(tables, settings);
      if (finals) return showTest(roster, finalGrades());
      // Made-up and real students never share one work file.
      const mixing = pending.sample !== state.sample;
      if (state.roster && mixing && state.unsaved) throw new FileProblem("You have changes that are not saved. Save or close your current work first.");
      const { records, learned, unsaved, lock } = mixing ? start() : state;
      state = { ...start(), records, learned, sample: pending.sample, unsaved, lock, perWeek: state.perWeek };
      if (state.sample && !records.length) addSampleHistory(settings);
      state.roster = roster;
      if (!newest()) noteRestart(roster);
      record();
      pending = null;
      show({ page: "week" });
    } catch (error) {
      problem(error);
    }
  };

  const finalGrades = () => settled(buildRoster(finals.map((t) => ({ ...t, past: onlyThisYear(t.past), mapping: Object.fromEntries(FIELDS.map(({ key }) => [key, ofFinals.includes(key) ? t.mapping[key] : -1])) })), settings));

  const showTest = (roster, ended) => {
    const result = backtest(roster, scoreRoster(roster, null), ended);
    if (!result.students) throw new FileProblem("No student is in both sets of files. Check that the student IDs match.");
    if (isFinalAlready(roster, ended)) throw new FileProblem(`The grades from partway through are the same as the final grades, so any list would look right. Choose a file from earlier in the ${spanOf(settings)}, or a column with the grades of a grading period.`);
    const { sample } = pending;
    const tested = withSemester(test.sample === sample ? test.semesters : [], pastSemester([setOf(roster)], ended));
    test = { ...test, semesters: tested, sample, done: { result, settings: roster.settings, has: roster.has, issues: [...roster.issues, ...ended.issues], sample, ...learnNow(tested, sample) } };
    pending = null;
    show({ page: "tested" });
  };

  const recordFinals = (ended) => {
    const count = addFinals(state.records, ended, settings);
    if (!count) throw new FileProblem(`No student in this file is in your records for ${closing}. Check that the student IDs match.`);
    const { sample } = state;
    state.unsaved = true;
    record();
    pending = null;
    if (!finalsOf(state.records, closing)) {
      show({ page: "results" });
      return say(`Recorded for ${plural(count, "student")}. Most students need final grades before the list can be checked.`);
    }
    test = { ...test, done: { ...lookBack(state.records, closing), issues: ended.issues, sample, term: closing, ...learnNow(test.sample === sample ? test.semesters : [], sample) } };
    show({ page: "tested" });
  };

  return [
    h("h1", {}, "Check that this is right"),
    h("p", {}, "These columns were matched for you. Change any that are wrong."),
    springOpen,
    pending.spanOpen && spanQuestion(),
    trimesterOpen,
    ...columns.flat(),
    !closing && h("h2", {}, "About these records"),
    !closing && h(
      "div",
      { className: "fields" },
      field(finals ? "The first files are from" : "Records are from", input("recordsDate", { type: "date" })),
      field("Lowest passing grade (%)", input("passingMark", { type: "number", min: 1, max: 100 })),
      field("A final grade covers", span),
      springField,
      settings.trimester && field(finals ? "These files are from" : "Trimester", trimester),
      !finals && field(settings.trimester ? "Name of the trimester" : "Semester or school year", term),
      firstDayField,
      field("Last day of it (optional)", input("termEnds", { type: "date" })),
      days,
      startField,
    ),
    !closing && daysHint,
    finals && firstDayHint,
    !closing && h("p", { className: "small soft" }, `The last day shows how much time is left to raise a grade. Without it, a ${spanOf(settings)} of ${usualTermDays(settings) ?? RULESET.settings.termDays} school days is assumed.`),
    !closing && startHint,
    h("div", { className: "row" }, button(closing ? "Record final grades" : finals ? "Show how it did" : "Show this week", confirm, "main"), button("Cancel", () => {
      pending = null;
      show({ page: closing ? "results" : finals ? "test" : state.roster ? "week" : "start" });
    })),
  ];
}

const trialNotice = () =>
  state.scorer.status !== "active" &&
  h("div", { className: "notice" }, h("p", {}, h("strong", {}, "These rules are on trial. "), "They did well on past records from schools in China, Portugal and Brazil, and for the first day of a semester on transcripts from US high schools. They have not been tested at a US school once there are grades, and some cutoffs are judgment calls. The next steps come from trials of other programs. Do not rely on this list for real students yet. ", aboutLink()));

function ageNotice() {
  const old = outdated(state.roster.settings.recordsDate, today());
  return old && h("div", { className: "notice" }, h("p", {}, h("strong", {}, `These records are ${old.weeks === 1 ? "a week" : `${old.weeks} weeks`} old. `), `In tests, about ${old.others} of 10 students on such a list would no longer be on one from new records. Open newer records if you can.`));
}

// Schools that grade by quarter start grades over partway through the semester. Taking a few days of
// grades for the whole semester would put the wrong students first, so the counselor is told or asked.
function restartNotice() {
  const { roster } = state;
  const { settings } = roster;
  if (settings.restartsKnown) return null;
  const answer = (restarts, message) => {
    Object.assign(settings, { restarts, restartsKnown: true });
    record();
    state.unsaved = true;
    show({ page: "week" }, { push: false, keepPlace: true });
    say(message);
  };
  const since = restartsOf(settings).at(-1);
  const earlier = restartsOf(settings).slice(0, -1);
  if (since) {
    return h("div", { className: "notice" },
      h("p", {}, h("strong", {}, `Grades seem to have started over around ${niceDate(since)}. `), `Many of them jumped or went blank since your last records, as they do at schools that grade by quarter or six weeks. Grades from before then still count toward the ${spanOf(settings)}.`),
      h("div", { className: "row" }, button("That is right", () => answer(restartsOf(settings), "Thank you.")), button("They did not start over", () => answer(earlier, `Changed. These grades now count for the whole ${spanOf(settings)}.`))),
    );
  }
  if (!mayHaveStartedOver(roster)) return null;
  const date = h("input", { type: "date", max: settings.recordsDate, required: true });
  const use = (event) => {
    event.preventDefault();
    answer(withRestart([], date.value), "Changed. These grades now count from that day.");
  };
  return h("div", { className: "notice" },
    h("p", {}, h("strong", {}, "Did grades start over lately? "), `Many are blank for this point in the ${spanOf(settings)}. If your school starts grades from zero each quarter or six weeks, enter the day it began.`),
    h("form", { onsubmit: use }, h("div", { className: "row" }, field("Grades started over on", date), h("button", { type: "submit" }, "Use this day"), button("They did not start over", () => answer([], "Thank you.")))),
  );
}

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
  const why = result.reasons.map((r) => reasonText(r, spanOf(state.roster.settings), state.roster.settings.gpaOutOf100));
  const missing = missingText(result, state.roster.has);
  if (missing) why.push(`No usable ${missing}`);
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
        !changeOnly && student.missingWork && h("span", { className: "small" }, `Not handed in: ${missingWorkText(student.missingWork)}`),
        change && (changeOnly ? change.notes.map((n) => h("span", {}, n)) : h("span", { className: "small" }, h("strong", {}, `${CHANGES[change.kind]}: `), change.notes.join(". "))),
        !changeOnly && !seenOn && last && h("span", { className: "small soft" }, `${log.HELP_KINDS[last.kind]}, ${niceDate(last.startedOn)}`),
      ),
    ),
  );
}

// Students under a heading that opens and closes.
function studentGroup(title, members, { heading = "h3", open = false, note = null, ...rows } = {}) {
  return members.length > 0 && h(
    "details",
    { className: "group", open },
    h("summary", {}, h(heading, {}, title, h("span", { className: "count" }, ` ${members.length}`))),
    note && h("p", { className: "soft" }, note),
    h("ul", { className: "students" }, members.map((e) => studentRow(e, rows))),
  );
}

function fileNotices() {
  const { issues, has, students, settings } = state.roster;
  const absent = !has.grades ? "class grades" : !has.attendance ? "attendance" : "";
  const early = !has.grades && (!has.attendance || students.some((s) => s.courses.length));
  return [
    early && h("div", { className: "notice" }, h("p", {}, `Nobody has a grade yet this ${spanOf(settings)}. Until then the list rests on earlier grades and attendance, and it misses more students than it will later. In tests on US high school records it placed students from Spanish-speaking families too low, and to a smaller degree Black students and students from low-income families. So go by what you and their teachers know as well. Open new grades every week at the start: on records from a university in the UK, gaps like these were half as large after the first tenth of the semester's work.`)),
    early && aboutNewcomers() && h("div", { className: "notice" }, h("p", {}, aboutNewcomers())),
    absent && !early && h("div", { className: "notice" }, h("p", {}, `These files have no ${absent}, so the list is based on half the picture. Open a file with ${absent} alongside this one for a better list.`)),
    issueList(issues),
  ];
}
const aboutNewcomers = () => (newToHighSchool(state.roster.settings) ? unknownNewcomers(state.roster.students) : "");
const issueList = (issues) =>
  issues.length > 0 &&
  h("details", { className: "notice" }, h("summary", {}, `${plural(issues.length, "thing")} in your files to look at`), h("ul", {}, issues.slice(0, 200).map((i) => h("li", {}, i))), issues.length > 200 && h("p", {}, `And ${issues.length - 200} more.`));

// What to say about those with no sign when something is missing. Before the first grades that is
// everyone, so there it tells who has nothing from before either.
function unknownTexts(all) {
  const { has, settings } = state.roster;
  const unknown = all.filter((e) => e.result.level === "not_enough_data");
  const nothing = unknown.filter((e) => e.result.score === null);
  const fresh = nothing.length;
  if (has.grades || fresh > all.length / 2) return [unknown.length > 0 && `${plural(unknown.length, "student")} ${unknown.length === 1 ? "has" : "have"} too little information to judge.`];
  const fine = unknown.length - fresh;
  // The notice at the top is about the 9th graders, when there are many.
  const more = aboutNewcomers() ? nothing.filter((e) => e.student.gradeLevel !== 9).length : fresh;
  return [
    fine > 0 && `${plural(fine, "other student")} had no warning sign before this ${spanOf(settings)}.`,
    more > 0 && `${plural(more, "student")} ${more === 1 ? "has" : "have"} no earlier records. If they are new, ask their last school for grades and attendance.`,
  ];
}

function weekPage() {
  const { settings } = state.roster;
  const all = entries();
  const week = { recordsDate: settings.recordsDate, term: settings.term, perWeek: state.perWeek, today: today() };
  const plan = weeklyPlan(all, state.records, week);
  // A check-in is not enough for these students, but nobody may be left out for that.
  const beyond = all.filter((e) => e.result.beyond).sort(inOrder);
  const above = new Set([...plan.chosen, ...beyond].map((e) => e.student));
  // Missing school is ranked separately. Anyone already higher on the page is not listed again.
  const absent = weeklyPlan(all.filter((e) => !above.has(e.student)), state.records, { ...week, rank: byAttendance }).chosen;
  for (const { studentId } of above) log.markShown(log.predictionFor(state.records, studentId, settings.term));
  const seen = plan.chosen.filter((e) => e.seenOn).length;
  const left = plan.chosen.length - seen;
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
    },
  });

  const rest = [
    plan.chosen.some((e) => e.result.keptPlace) && "Some places are kept for students failing just one class they can still pass.",
    plan.tied > 0 && `${plural(plan.tied, "more student")} ${plan.tied === 1 ? "ranks" : "rank"} the same as the last one here. Names decided the cut.`,
    plan.waiting > 0 && `${plural(plan.waiting, "other student")} with signs in their grades ${plan.waiting === 1 ? "is" : "are"} waiting for a later week.`,
    plan.aside > 0 && `${plural(plan.aside, "student")} you have seen ${plan.aside === 1 ? "is" : "are"} set aside so that others get a turn. Newer records bring them back after ${WEEKS_ASIDE} weeks, or sooner if they are failing another class.`,
    ...unknownTexts(all),
  ].filter(Boolean);

  const groups = Object.entries(CHANGES).map(([kind, title]) => {
    const members = all.filter((e) => byStudent.get(e.student.studentId)?.kind === kind).sort(inOrder);
    const note = kind === "improving" && members.some((e) => byStudent.get(e.student.studentId).stillFailing) && STILL_FAILING;
    return studentGroup(title, members, { changeOnly: true, note });
  });

  return [
    h("h1", {}, left ? `${plural(left, "student")} to see this week` : seen ? "You have seen everyone on this week's list" : beyond.length ? "No check-ins this week" : "No one to see this week"),
    h("p", { className: "soft" }, `Week of ${niceDate(weekStart(today()))}.${seen ? ` ${seen} of ${plan.chosen.length} seen.` : ""}`),
    state.expected > 0 && h("p", { className: "soft" }, `About ${plural(state.expected, "student")} will fail a class, going by `, button(`your past ${spanOf(state.roster.settings)}s`, () => show({ page: "results" }), "link"), "."),
    since && h("p", { className: "soft" }, `Since ${niceDate(since)}: ${Object.entries(CHANGES).map(([kind, title]) => `${[...byStudent.values()].filter((c) => c.kind === kind).length} ${title.toLowerCase()}`).join(", ")}.`),
    trialNotice(),
    ageNotice(),
    restartNotice(),
    ...fileNotices(),
    gradesToCheck(all),
    h("div", { className: "fields" }, field("Students I can see in a week", perWeek)),
    plan.chosen.length > 0 && h("p", { className: "soft" }, ORDER.grades, beyond.length > 0 && ` ${plural(beyond.length, "other student")} likely to need more than a check-in ${beyond.length === 1 ? "is" : "are"} listed below.`),
    plan.chosen.length > 0 && h("ul", { className: "students" }, plan.chosen.map((e) => studentRow(e))),
    studentGroup(GROUPS.beyond, beyond, { note: ORDER.beyond, open: beyond.length <= 5 }),
    studentGroup("Also missing the most school", absent),
    h("div", { className: "after" }, rest.map((t) => h("p", { className: "small soft" }, t)), h("div", { className: "row" }, button("See all students", () => show({ page: "list" }), "link"), button("Print this page", () => print(), "link"))),
    h("h2", {}, since ? `What changed since ${niceDate(since)}` : "What changed"),
    !since && h("p", { className: "soft" }, `Open newer records later this ${spanOf(state.roster.settings)} to see who is newly failing, slipping or improving.`),
    since && !byStudent.size && h("p", { className: "soft" }, "No clear changes."),
    ...groups,
    gone.length > 0 && h("p", { className: "small soft" }, `${plural(gone.length, "student")} in the last records ${gone.length === 1 ? "is" : "are"} not in these: ID ${gone.slice(0, 20).join(", ")}${gone.length > 20 ? " and others" : ""}.`),
    state.lock !== undefined && canLock() && h("p", { className: "small soft after screen" }, state.lock ? "Your work file opens only with your password. " : "Your work file has no password. ", button(state.lock ? "Change it" : "Choose one", () => show({ page: "save" }), "link")),
  ];
}

// Final grades for the terms in the work file: this one, and an earlier one that has none yet.
function endedSection() {
  const { records } = state;
  const { term: now } = state.roster.settings;
  const openFinals = (term, finals) => {
    const last = records.findLast((r) => r.type === "prediction" && r.term === term);
    const { recordsDate, inputs } = last;
    // In January a semester with many days behind it is the fall.
    const begun = betweenSemesters(recordsDate) && inputs.schoolDaysElapsed ? inputs.schoolDaysElapsed <= 44 && guessSpring(recordsDate) : undefined;
    pending = { sample: state.sample, tables: [], finals, closing: term, settings: { term, termStarts: "", termEnds: last.outcomeDue ?? "", recordsDate, begun, passingMark: inputs.passingPercent, wholeYear: inputs.wholeYear === true, trimester: inputs.trimester ?? null, schoolDays: null, failCodes: state.roster.settings.failCodes ?? {} } };
    matchPeriods();
    show({ page: "check" });
  };
  const picker = (term, text) => filePicker(text, "", async (files) => {
    try {
      if (files.length) openFinals(term, (await readFiles(files)).flatMap(readTables));
    } catch (error) {
      problem(error);
    }
  });
  const count = (list, failed) => list.filter((s) => s.courses.some((c) => isFailing(c.mark, state.roster.settings.passingMark)) === failed).length;
  return termsIn(records).filter((term) => term === now || !finalsOf(records, term)).slice(-2).reverse().flatMap((term) => {
    const finals = finalsOf(records, term)?.students;
    if (!finals) {
      return [
        h("h2", {}, term === now ? `When ${term} is over` : `How did ${term} end?`),
        h("p", {}, "Open the final grades here. That records how each student did, shows how right the list was, and lets it learn from it."),
        h("div", { className: "row" }, picker(term, "Open final grades"), state.sample && button("Use made-up final grades", () => openFinals(term, sampleFinals(60).map((f) => readTable(f.name, f.text))))),
      ];
    }
    const helped = helpedIn(records, term);
    const theirs = finals.filter((s) => helped.has(s.studentId));
    return [
      h("h2", {}, `How ${term} ended`),
      h("table", { className: "numbers" }, headings("", "All students", "Those you helped"), h("tbody", {}, [["Passed every class", false], ["Failed a class", true]].map(([name, failed]) => line(name, count(finals, failed), count(theirs, failed))))),
      h("div", { className: "row" }, button("How right the list was", () => {
        test = { ...test, done: { ...lookBack(records, term), issues: [], sample: state.sample, term, learned: state.learned, own: true, semesters: semestersIn(records) } };
        show({ page: "tested" });
      }), picker(term, "Open corrected final grades")),
    ];
  });
}

function resultsPage() {
  const { term } = state.roster.settings;
  const results = semesterResults(state.records, term);
  const { fGrades: f, missed: m, students, helped, waiting } = results;
  const known = new Map(entries().map((e) => [e.student.studentId, e]));
  if (!helped) {
    return [h("h1", {}, `Results for ${term}`), h("p", {}, "Nothing to show yet. Record the help you give on a student's page, then open newer records. This page compares F grades and absences before and after."), ...endedSection(), ...learnedSection(state.learned, { semesters: semestersIn(state.records) })];
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summaryText(results, term));
      say("Copied. It has totals only, with no names or IDs.");
    } catch {
      say("Your browser did not allow copying.");
    }
  };
  const days = (x) => (x ? percent(x.missed / x.days) : "Not known");
  // With final grades there is a table of how it ended for everyone, further down.
  const byHand = finalsOf(state.records, term) ? [] : results.outcomes;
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
    byHand.length > 0 && h("h2", {}, "How the term ended, where recorded"),
    byHand.length > 0 && h("table", { className: "numbers" }, h("tbody", {}, byHand.map(([k, n]) => line(log.RESULTS[k], n)))),
    students.length > 0 && h("h2", {}, "Each student"),
    students.length > 0 &&
      h(
        "table",
        { className: "numbers" },
        headings("Student", "F grades", "Days missed"),
        h("tbody", {}, byName.map((s) => line(s.name, s.courses ? `${s.failedBefore} then ${s.failedAfter}` : "Not known", s.absences ? `${days(s.absences.before)} then ${days(s.absences.after)}` : "Not known"))),
      ),
    ...endedSection(),
    ...learnedSection(state.learned, { semesters: semestersIn(state.records) }),
  ];
}

function listPage() {
  const { students, settings } = state.roster;
  const levels = [...new Set(students.map((s) => s.gradeLevel).filter(Boolean))].sort((a, b) => a - b);
  const groups = h("div", {});

  const draw = () => {
    const words = state.search.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = entries()
      .filter(({ student: s }) => (!state.gradeLevel || s.gradeLevel === Number(state.gradeLevel)) && words.every((w) => `${s.name} ${s.studentId} ${s.shownId ?? ""}`.toLowerCase().includes(w)))
      .sort(inOrder);
    groups.replaceChildren(
      ...Object.entries(GROUPS).map(([group, title]) => {
        const members = shown.filter((x) => groupOf(x.result) === group);
        return studentGroup(title, members, { heading: "h2", open: group in ORDER || words.length > 0, note: ORDER[group] }) || "";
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
  const prior = prediction?.inputs.prior;
  const lastGrades = prior?.courses ?? [];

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

  const step = nextStep(result, state.roster.has, spanOf(settings), Boolean(student.missingWork));
  const letterIn = (code) => familyMessage({ student, result, recordsDate: settings.recordsDate, span: spanOf(settings), language: code });
  const letter = letterIn("en");
  const message = h("textarea", { rows: 14, value: letter ?? "", "aria-label": "Message for the family" });
  const language = select({ onchange: () => Object.assign(message, { value: letterIn(language.value), lang: language.value }) }, Object.entries(LANGUAGES));
  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message.value);
      kind.value = "family";
      say("Copied. Once it is sent, add it under Help given.");
    } catch {
      say("Your browser did not allow copying.");
    }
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

  const earlierNote = ({ name }) => {
    const earlier = prediction?.inputs.courses.find((c) => c.name === name)?.earlier;
    return earlier && h("span", { className: "small soft" }, `${earlier.map(markText).join(", ")} before grades started over. `);
  };

  const daysEnrolled = student.daysEnrolled ?? settings.schoolDays;
  const missing = missingText(result, state.roster.has);
  return [
    button("Back", () => history.back(), "link"),
    h("h1", {}, student.name),
    h("p", { className: "soft" }, [student.gradeLevel && `Grade ${student.gradeLevel}`, `ID ${student.shownId ?? studentId}`, GROUPS[groupOf(result)]].filter(Boolean).join(", ")),
    trialNotice(),
    h("h2", {}, "Why"),
    result.reasons.length
      ? h("ul", {}, result.reasons.map((r) => h("li", {}, reasonText(r, spanOf(settings), settings.gpaOutOf100))))
      : h("p", {}, result.level === "no_signs" ? "No warning signs in these records." : "There is not enough here to say."),
    result.beyond && h("p", {}, BEYOND),
    missing && h("p", { className: "soft" }, `No usable ${missing} in these records.`),
    checkText(result) && h("p", {}, checkText(result)),
    ...result.checkMarks.map((course) => h("div", { className: "row" }, result.checkMarks.length > 1 && h("span", {}, course.name), checkButtons(student, course))),
    student.missingWork && h("h2", {}, "Work not handed in"),
    student.missingWork && h("ul", {}, student.missingWork.map((w) => h("li", {}, missingWorkLine(w)))),
    change && h("h2", {}, `${CHANGES[change.kind]} since ${niceDate(change.since)}`),
    change && h("ul", {}, change.notes.map((n) => h("li", {}, n))),
    needed.length > 0 && h("h2", {}, "What it takes to pass"),
    needed.length > 0 && h("ul", {}, needed.map((n) => h("li", {}, n))),
    needed.length > 0 && h("p", { className: "small soft" }, `A rough estimate. It assumes graded work is spread evenly over a ${spanOf(settings)} of about ${settings.termDays ?? usualTermDays(settings) ?? RULESET.settings.termDays} school days. A big final exam leaves more to gain than this says.`),
    h("h2", {}, "Suggested next step"),
    h("p", { className: "step" }, step.text),
    step.why && h("details", {}, h("summary", {}, "Why this step"), h("p", {}, step.why)),
    letter && h("details", {}, h("summary", {}, "A message for the family"), h("div", { className: "fields" }, field("Language", language)), message, h("div", { className: "row" }, button("Copy", copyMessage)), h("p", { className: "small soft" }, "Read it before you send it, and send it the way your school allows. If the student is 18 or older, check your school's rules first.")),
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
    student.courses.length > 0 && h("table", {}, h("tbody", {}, student.courses.map((c) => h("tr", {}, h("th", { scope: "row" }, c.name), h("td", {}, checkedNote(c), earlierNote(c), markText(c.mark)))))),
    student.prior?.gpa != null && h("p", { className: "after" }, `GPA before this ${spanOf(settings)}: ${gpaText(student.prior.gpa, settings.gpaOutOf100)}${student.prior.fromMiddleSchool ? `. It is from middle school, where grades tend to be higher, so it counts for ${settings.gpaOutOf100 ? `${MIDDLE_SCHOOL} points` : MIDDLE_SCHOOL / 10} less.` : ""}`),
    prior?.attendanceRate != null && h("p", { className: "after" }, `Attendance before this ${spanOf(settings)}: ${Math.round(prior.attendanceRate * 1000) / 10}%`),
    lastGrades.length > 0 && h("p", { className: "after" }, `Grades last ${spanOf(settings)}: ${lastGrades.map((c) => `${c.name} (${markText(c.mark)})`).join(", ")}`),
    prior?.failedEarlier > 0 && h("p", { className: "after" }, `Classes failed before last ${spanOf(settings)}: ${prior.failedEarlier}`),
    h("h2", {}, "How the term ended"),
    h("p", { className: "soft" }, `This is filled in for every student when you open final grades under ${resultsTitle(settings)}. You can also enter it here.`),
    h("form", { onsubmit: addOutcome }, h("div", { className: "fields" }, field("Result", ended), counts), h("button", { type: "submit" }, "Record result")),
  ];
}

history.replaceState({ view: { page: "start" } }, "");
show({ page: "start" }, { push: false });
