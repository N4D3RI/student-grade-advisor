// One page for a counselor, a principal or a family who asks what this is. The numbers in the table are from
// scoring/README.md, and a test compares them. A block is a paragraph, or { list }, { steps } or { head, rows }.

export const ABOUT = [
  ["What it does",
    "It reads the grades and attendance your school already exports and lists the high school students who may fail a class this semester, a few for each week, with the reasons and a next step. You decide what to do."],
  ["What it goes by",
    "Grades so far, how much of the semester is left, classes failed before, GPA, grade level and days absent. It never uses race, sex, language, income or disability. Students a check-in can still help the most come first, and those who are very far behind have a list of their own."],
  ["How often it was right",
    "It was tested on records of past students that were set aside beforehand. Of every 100 students in the first fifth of the list, this many went on to fail a class:",
    {
      head: ["", "This list", "A simple list", "All students"],
      rows: [
        ["First day of a semester, US high schools, 1993 to 2004", "72", "68", "27"],
        ["First day of a school year, US high schools, 1971 to 1983", "64", "60", "24"],
        ["Middle of a semester, a high school in China", "93", "91", "50"],
        ["After the first quarter, city schools in Rio de Janeiro", "99", "98", "47"],
      ],
    },
    "The simple list goes by GPA on the first day and by failing grades later. This list has not been tested at a US high school once there are grades in the semester."],
  ["Where it is wrong",
    {
      list: [
        "On the first day, about one in four of the students who go on to fail a class has no sign in the records, so the list cannot name them.",
        "Some students on the list would have passed without any help.",
        "In the first weeks it places students from Spanish-speaking families too low, and to a smaller degree Black students and students from low-income families. So does a list by GPA. Go by what you know as well.",
        "It knows nothing about health, family, work or a move.",
      ],
    }],
  ["What helps a student",
    "A check-in by itself has not been shown to help in high school. Telling families every week which work is missing has, and so have teachers meeting about a student. The next steps lead there."],
  ["Where the records go",
    "Nowhere. Files are read inside your browser, and the page is built so that it cannot contact any server. Nothing is kept after you close it unless you save a work file, and you can protect that with a password."],
  ["Trying it at your school",
    {
      steps: [
        "Ask your district for its permission and for one export of stored grades from the last two school years. Student IDs are enough, names can be left out.",
        "Open it under “Test a past semester” on the first page. It compares this list with a simple one, and both with who failed a class in the end.",
        "If it does better at your school, let one counselor use it for a semester next to what the school does now, with a new export every week or two. “Semester results” then shows how often it was right.",
        "In August, ask your middle schools for the GPA and attendance of your new 9th graders. Your own records say nothing about them yet.",
      ],
    }],
];
