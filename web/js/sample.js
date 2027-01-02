// Made-up students. The same every time, and read through the same path as a real file.

const FIRST = ["Ava", "Mateo", "Priya", "Jordan", "Lena", "Omar", "Grace", "Tyrell", "Mei", "Lucas", "Nadia", "Caleb", "Rosa", "Ethan", "Zoe", "Samir", "Hannah", "Diego", "Imani", "Noah"];
const LAST = ["Brooks", "Rivera", "Shah", "Ellis", "Novak", "Haddad", "Kim", "Coleman", "Lindqvist", "Okafor", "Pereira", "Walsh"];
const COURSES = { 9: ["Algebra 1", "Biology", "English 9", "World History", "Spanish 1"], 10: ["Geometry", "Chemistry", "English 10", "World History", "Spanish 2"], 11: ["Algebra 2", "Physics", "English 11", "US History", "Art"], 12: ["Statistics", "Environmental Science", "English 12", "Government", "Economics"] };
// Two low grades to check: one entered as zero by mistake, one real. By student and class number.
const TO_CHECK = { "4,2": 0, "30,1": 12 };
const WORK = ["Worksheet", "Homework", "Quiz", "Reading log", "Project part", "Practice test"];
const DAYS = 74;
export const DAYS_EARLIER = 15;

// How the same students' classes ended, so that testing a past semester can be tried out. Each
// grade moves a quarter of the way to the student's average, and up to 12 points either way. At
// this school grades also go up by 4 points toward the end, which the list can learn.
export function sampleFinals(count, seed) {
  const rows = sampleFiles({ earlier: true, count, seed })[0].text.trim().split("\n").slice(1).map((line) => line.split(","));
  const byStudent = Map.groupBy(rows, ([id]) => id);
  const average = (id) => byStudent.get(id).reduce((sum, row) => sum + Number(row[4]), 0) / byStudent.get(id).length;
  const finals = rows.map(([id, name, level, course, mark], k) => {
    const final = Number(mark) + (average(id) - Number(mark)) / 4 + (((k * 7919) % 25) - 12) + 3;
    return [id, name, level, course, Math.min(100, Math.max(0, Math.round(final)))].join(",");
  });
  return [{ name: "made-up-final-grades.csv", text: ["Student ID,Student Name,Grade Level,Course,Final Grade", ...finals].join("\n") + "\n" }];
}

// `earlier` gives the same students three weeks before, so there is something to compare.
// Another `seed` gives other students.
export function sampleFiles({ earlier = false, count = 60, seed = 20261 } = {}) {
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const past = (i, n) => ((i * 37 + n * 53) % 27) - 11;
  const grades = ["Student ID,Student Name,Grade Level,Course,Current Grade"];
  const attendance = ["Student ID,Student Name,Days Absent,Days Enrolled,Cumulative GPA"];
  const missing = ["Student ID,Student Name,Course,Assignment"];
  for (let i = 0; i < count; i++) {
    const id = `S${1001 + i}`;
    const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 5 + Math.floor(i / 12)) % LAST.length]}`;
    const level = 9 + Math.floor(random() * 4);
    const base = 68 + random() * 26;
    const absent = Math.floor(random() ** 4 * 22);
    // Two students with gaps, because real exports have them.
    if (i !== 17) {
      COURSES[level].forEach((course, n) => {
        const now = Math.min(100, Math.round(base - absent * 0.7 + random() * 18 - 9));
        // Most grades barely move. About one in nine moved enough to notice.
        const mark = earlier && (i * 5 + n * 3 + 4) % 9 === 0 ? Math.min(100, Math.max(30, now + past(i, n))) : earlier ? now : (TO_CHECK[[i, n]] ?? now);
        grades.push(`${id},${name},${level},${course},${mark}`);
        // The lower the grade, the more was not handed in.
        for (const work of WORK.slice(0, Math.max(0, Math.round((72 - mark) / 5)))) missing.push(`${id},${name},${course},${work} ${(i + n) % 6 + 2}`);
      });
    }
    const recent = Math.min(absent, i % 3 === 0 ? 0 : Math.round(absent * 0.2));
    const gpa = Math.min(4, Math.max(0.5, (base - 55) / 10 + past(i, 9) / 40)).toFixed(1);
    if (i !== 41) attendance.push(`${id},${name},${earlier ? absent - recent : absent},${earlier ? DAYS - DAYS_EARLIER : DAYS},${gpa}`);
  }
  const end = earlier ? "-earlier.csv" : ".csv";
  return [
    { name: `made-up-grades${end}`, text: grades.join("\n") + "\n" },
    { name: `made-up-attendance${end}`, text: attendance.join("\n") + "\n" },
    ...(earlier ? [] : [{ name: "made-up-missing-assignments.csv", text: missing.join("\n") + "\n" }]),
  ];
}
