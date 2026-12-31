import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";

import { readTables } from "../js/columns.js";
import { isWorkbook, readWorkbook } from "../js/xlsx.js";

// A zip with the parts that matter to a reader. The checksums are left at 0.
function zip(files) {
  const all = Object.entries(files).map(([name, text], i) => {
    const [data, method] = i % 2 ? [Buffer.from(text), 0] : [deflateRawSync(text), 8];
    return { name: Buffer.from(name), data, method, full: Buffer.byteLength(text) };
  });
  const parts = [];
  const list = [];
  let at = 0;
  for (const { name, data, method, full } of all) {
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(method, 4);
    fields.writeUInt32LE(data.length, 14);
    fields.writeUInt32LE(full, 18);
    fields.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    parts.push(Buffer.from("PK\x03\x04"), fields, name, data);
    list.push(Buffer.concat([Buffer.from("PK\x01\x02"), Buffer.from([20, 0]), fields, place, name]));
    at += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(18);
  end.writeUInt16LE(all.length, 6);
  end.writeUInt32LE(Buffer.concat(list).length, 8);
  end.writeUInt32LE(at, 12);
  end.writeUInt16LE(5, 16);
  return new Uint8Array(Buffer.concat([...parts, ...list, Buffer.from("PK\x05\x06"), end, Buffer.from("later")]));
}

const RELATED = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const workbook = (sheets, more = {}, settings = "") =>
  zip({
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns:r="${RELATED}">${settings}<sheets>${sheets.map(({ name, state }, i) => `<sheet name="${name}" sheetId="${i + 1}"${state ? ` state="${state}"` : ""} r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELATED}/worksheet" Target="${i % 2 ? "/xl/" : ""}worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="s" Type="${RELATED}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="t" Type="${RELATED}/styles" Target="styles.xml"/></Relationships>`,
    ...Object.fromEntries(sheets.map(({ rows }, i) => [`xl/worksheets/sheet${i + 1}.xml`, `<worksheet><sheetData>${rows}</sheetData></worksheet>`])),
    ...more,
  });
const styles = (...formats) =>
  `<styleSheet><numFmts>${formats.map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${code}"/>`).join("")}</numFmts><cellStyleXfs><xf numFmtId="9"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="9"/><xf numFmtId="14"/>${formats.map((_, i) => `<xf numFmtId="${164 + i}" fontId="0"/>`).join("")}</cellXfs></styleSheet>`;
const only = async (rows, more, settings) => (await readWorkbook(workbook([{ name: "A", rows }], more, settings)))[0].rows;

test("xlsx: text, numbers, percentages, dates and IDs read as they look in Excel", async () => {
  const strings = `<sst><si><t>Student ID</t></si><si><r><t>Ana</t></r><r><rPr><b/></rPr><t xml:space="preserve"> &amp; Zo&#235;</t></r><rPh sb="0" eb="1"><t>x</t></rPh></si><si/></sst>`;
  const rows = `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Grade</t></is></c></row><row r="2" spans="1:3"/>
    <row r="4"><c r="A4" s="5"><v>1234</v></c><c r="B4" t="s"><v>1</v></c><c r="C4" s="1"><v>0.86000000000000003</v></c><c r="D4" s="2"><v>46300</v></c><c r="E4" s="3"><v>0.555</v></c><c r="F4" s="4"><v>46300.75</v></c><c r="G4"><f>A1&gt;2</f><v>82.200000000000003</v></c></row>
    <row r="5"><c r="A5" t="str"><f>"0"&amp;1</f><v>01</v></c><c r="B5" t="s"><v>2</v></c><c r="C5" t="e"><v>#N/A</v></c><c r="D5" t="b"><v>1</v></c><c r="XFD5" s="1"/></row>`;
  assert.deepEqual(await only(rows, { "xl/sharedStrings.xml": strings, "xl/styles.xml": styles("0.0%", "[$-409]d-mmm-yy;@", "000000") }), [
    { line: 1, cells: ["Student ID", "", "Grade"] },
    { line: 4, cells: ["001234", "Ana & Zoë", "86%", "2026-10-05", "55.5%", "2026-10-05", "82.2"] },
    { line: 5, cells: ["01", "", "", "TRUE"] },
  ]);
  // Files from old Macs count days from 1904.
  assert.deepEqual((await only('<row><c s="2"><v>44838</v></c></row>', { "xl/styles.xml": styles() }, '<workbookPr date1904="1"/>'))[0].cells, ["2026-10-05"]);
  assert.deepEqual((await only('<x:row><x:c><x:v>7</x:v></x:c></x:row>'))[0].cells, ["7"], "with a prefix, and without places");
});

const row = (...cells) => `<row>${cells.map((c) => `<c t="inlineStr"><is><t>${c}</t></is></c>`).join("")}</row>`;

test("xlsx: every sheet with student IDs is used, and hidden or empty ones are not", async () => {
  const sheets = await readWorkbook(
    workbook([
      { name: "Read me", rows: row("Exported by") + row("The office") },
      { name: "Contact", rows: row("Questions?") + row("Name") },
      { name: "Grades &amp; more", rows: row("Lincoln High") + row("Student ID", "Course", "Score") + row("1", "Art", "80") },
      { name: "Attendance", rows: row("Student ID", "Days Absent") + row("1", "3") },
      { name: "Empty", rows: "" },
      { name: "Old", state: "hidden", rows: row("Student ID", "Score") + row("1", "3") },
    ]),
  );
  assert.deepEqual(sheets.map((s) => s.name), ["Read me", "Contact", "Grades & more", "Attendance"]);
  assert.deepEqual(readTables({ name: "book.xlsx", sheets }).map((t) => [t.name, t.rows.length]), [["book.xlsx, Grades & more", 1], ["book.xlsx, Attendance", 1]]);
  const own = [{ name: "A", rows: [["Nr", "Punkte"], ["1", "80"]].map((cells, i) => ({ line: i + 1, cells })) }];
  assert.deepEqual(readTables({ name: "book.xlsx", sheets: own }).map((t) => t.name), ["book.xlsx"], "the counselor can choose the columns");
  assert.throws(() => readTables({ name: "book.xlsx", sheets: [{ name: "A", rows: [{ line: 1, cells: ["ID"] }] }] }), /no student rows/);
});

test("xlsx: anything else is refused with a way forward", async () => {
  assert.ok(isWorkbook(zip({})));
  await assert.rejects(() => readWorkbook(zip({ "content.xml": "" })), /not an Excel workbook/);
  await assert.rejects(() => only(""), /no filled sheets/);
  const good = workbook([{ name: "A", rows: row("ID") }]);
  for (const bad of [good.slice(0, 200), good.map((b, i) => (i > 45 && i < 200 ? 7 : b))]) await assert.rejects(() => readWorkbook(bad), /could not be read|not an Excel workbook/);
});
