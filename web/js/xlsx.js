// Reads an Excel workbook (.xlsx) into rows of text, as they look in Excel. No outside libraries:
// the file is a zip of XML, and the browser can unpack it.

import { FileProblem } from "./csv.js";

const LARGEST = 300 * 1024 * 1024; // bytes unpacked, for the whole workbook

const TRY_CSV = "In Excel, choose File, Save As, and pick Excel Workbook (.xlsx) or CSV. Then open that file here.";
const damaged = () => new FileProblem(`This Excel file could not be read. ${TRY_CSV}`);

export const isWorkbook = (bytes) => bytes[0] === 0x50 && bytes[1] === 0x4b; // the start of any zip

// ---- The zip

// Lists the files in a zip as a Map from name to where it is.
function filesIn(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isAt = (at, signature) => at >= 0 && at + 4 <= bytes.length && view.getUint32(at, true) === signature;
  // The list of files is found from the end, after which there can be a comment.
  let end = bytes.length - 22;
  while (end >= 0 && end > bytes.length - 65558 && !isAt(end, 0x06054b50)) end--;
  if (!isAt(end, 0x06054b50)) throw damaged();
  const files = new Map();
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (!isAt(at, 0x02014b50)) throw damaged();
    const [name, extra, comment] = [28, 30, 32].map((offset) => view.getUint16(at + offset, true));
    files.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)), {
      packed: view.getUint16(at + 10, true) !== 0,
      size: view.getUint32(at + 20, true),
      header: view.getUint32(at + 42, true),
    });
    at += 46 + name + extra + comment;
  }
  const dataOf = ({ header, size }) => {
    if (!isAt(header, 0x04034b50)) throw damaged();
    const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
    return bytes.subarray(start, start + size);
  };
  return { files, dataOf };
}

// Returns a function that gives the text of one file in the zip, or null when it is not there.
function unzip(bytes) {
  const { files, dataOf } = filesIn(bytes);
  let left = LARGEST;
  return async (name) => {
    const file = files.get(name);
    if (!file) return null;
    const decoder = new TextDecoder();
    let text = "";
    try {
      let stream = new Blob([dataOf(file)]).stream();
      if (file.packed) stream = stream.pipeThrough(new DecompressionStream("deflate-raw"));
      for (const reader = stream.getReader(); ; ) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        left -= value.length;
        if (left < 0) break;
        text += decoder.decode(value, { stream: true });
      }
    } catch {
      throw damaged();
    }
    throw new FileProblem("This Excel file holds more than this version can read. Save the sheet with the students as CSV and open that.");
  };
}

// ---- The XML. Workbooks are written by programs, in a small and regular part of XML.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plainText = (xml) =>
  !/[&_]/.test(xml) ? xml : xml
    .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, decimal, name) => ENTITIES[name] ?? (name ? all : String.fromCodePoint(Math.min(0x10ffff, parseInt(hex ?? decimal, hex ? 16 : 10)))))
    // How Excel writes a line break or another control character inside a cell.
    .replace(/_x([\dA-F]{4})_/g, (all, hex) => String.fromCharCode(parseInt(hex, 16)));

const once = (make) => {
  const made = new Map();
  return (name) => made.get(name) ?? made.set(name, make(name)).get(name);
};
const elementNamed = once((name) => new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, "g"));
const attributeNamed = once((name) => new RegExp(`(?:^|\\s)(?:\\w+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));

// Every element with this name as [attributes, content]. Prefixes such as x: are allowed.
const elements = (xml, name) => Array.from(xml.matchAll(elementNamed(name)), ([, attributes = "", content = ""]) => [attributes, content]);
const attribute = (attributes, name) => {
  const found = attributeNamed(name).exec(attributes);
  return found ? plainText(found[1] ?? found[2]) : null;
};
// A cell's text can be split over several runs. Reading aids for Japanese and Chinese are left out.
const textIn = (xml) => elements(xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, ""), "t").map(([, text]) => plainText(text)).join("");

// ---- Number formats

// What a number looks like in its cell: "percent", "date", a count of digits to pad to, or null.
function formatKind(id, code) {
  if (id === 9 || id === 10) return "percent";
  if ((id >= 14 && id <= 17) || id === 22) return "date";
  const shown = (code ?? "").split(";")[0].replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
  if (shown.includes("%")) return "percent";
  if (/[yd]/i.test(shown)) return "date";
  return /^0{2,}$/.test(shown) ? shown.length : null;
}

function formatsIn(styles) {
  const codes = new Map(elements(styles, "numFmt").map(([a]) => [attribute(a, "numFmtId"), attribute(a, "formatCode")]));
  const [[, used] = []] = elements(styles, "cellXfs");
  return elements(used ?? "", "xf").map(([a]) => formatKind(Number(attribute(a, "numFmtId")), codes.get(attribute(a, "numFmtId"))));
}

function numberText(value, kind, firstDay) {
  const n = Number(value);
  if (value.trim() === "" || !Number.isFinite(n)) return value;
  // Binary leftovers such as 0.8600000000000001 are trimmed.
  if (kind === "percent") return `${Number((n * 100).toFixed(8))}%`;
  if (kind === "date" && n >= 1) return new Date(firstDay + Math.floor(n) * 864e5).toISOString().slice(0, 10);
  const text = String(Number(n.toPrecision(15)));
  return typeof kind === "number" ? text.padStart(kind, "0") : text;
}

// ---- Sheets

const columnAt = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

function rowsIn(sheet, { strings, formats, firstDay }) {
  const read = (attributes, content) => {
    const type = attribute(attributes, "t") ?? "n";
    if (type === "inlineStr") return textIn(content);
    const [[, raw = ""] = []] = elements(content, "v");
    const value = plainText(raw);
    if (type === "s") return strings[Number(value)] ?? "";
    if (type === "b") return value === "1" ? "TRUE" : "FALSE";
    if (type === "e") return ""; // such as #N/A
    if (type === "d") return value.slice(0, 10);
    return type === "str" ? value : numberText(value, formats[Number(attribute(attributes, "s"))] ?? null, firstDay);
  };
  const rows = [];
  let line = 0;
  for (const [attributes, content] of elements(sheet, "row")) {
    line = Number(attribute(attributes, "r")) || line + 1;
    const cells = [];
    let at = -1;
    for (const [a, inside] of elements(content, "c")) {
      const letters = /^[A-Z]{1,3}/.exec(attribute(a, "r") ?? "")?.[0];
      at = letters ? columnAt(letters) : at + 1;
      const text = read(a, inside).trim();
      if (text) cells[at] = text;
    }
    if (cells.length) rows.push({ line, cells: Array.from(cells, (cell) => cell ?? "") });
  }
  return rows;
}

// Returns [{ name, rows }], one for each sheet that is not hidden or empty. `rows` is what parseCsv
// returns: [{ line, cells }].
export async function readWorkbook(bytes) {
  const read = unzip(bytes);
  const workbook = await read("xl/workbook.xml");
  if (workbook === null) throw new FileProblem(`This file is not an Excel workbook that can be read here. ${TRY_CSV}`);
  const parts = elements((await read("xl/_rels/workbook.xml.rels")) ?? "", "Relationship").map(([a]) => ({ id: attribute(a, "Id"), type: attribute(a, "Type"), target: attribute(a, "Target") }));
  const readPart = async (part) => (part?.target && (await read(part.target.startsWith("/") ? part.target.slice(1) : `xl/${part.target}`))) || "";
  const typed = (type) => readPart(parts.find((p) => p.type?.endsWith(`/${type}`)));
  const shared = {
    strings: elements(await typed("sharedStrings"), "si").map(([, content]) => textIn(content)),
    formats: formatsIn(await typed("styles")),
    // Day 0. Files from old Macs count from 1904.
    firstDay: /<(?:\w+:)?workbookPr\b[^>]*\bdate1904\s*=\s*["'](?:1|true)["']/.test(workbook) ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30),
  };
  const sheets = [];
  for (const [a] of elements(workbook, "sheet")) {
    if ((attribute(a, "state") ?? "visible") !== "visible") continue;
    const id = attribute(a, "id");
    const rows = rowsIn(await readPart(parts.find((p) => p.id === id)), shared);
    if (rows.length) sheets.push({ name: attribute(a, "name") ?? "", rows });
  }
  if (!sheets.length) throw new FileProblem("This Excel file has no filled sheets.");
  return sheets;
}
