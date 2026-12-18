import { strFromU8, strToU8, unzipSync, zipSync } from './vendor/fflate.js';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const RESULTS = 'Research_Results';
const INPUT_HEADERS = ['Last Name', 'City', 'State'];
const OUTPUT_HEADERS = [
  'Input Row', ...INPUT_HEADERS, 'Verified Name', 'Verified Age', 'Verification Status', 'Notes'
];

function readXml(parts, path) {
  if (!parts[path]) throw new Error(`Missing workbook part: ${path}`);
  const doc = new DOMParser().parseFromString(strFromU8(parts[path]), 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error(`Invalid workbook part: ${path}`);
  return doc;
}

function elements(node, namespace, name) {
  return [...node.getElementsByTagNameNS(namespace, name)];
}

function relatedPart(source, target) {
  const origin = 'https://workbook.invalid';
  const url = new URL(target, `${origin}/${source}`);
  if (url.origin !== origin) throw new Error('External worksheet links are unsupported.');
  return decodeURIComponent(url.pathname.slice(1));
}

function readPackage(bytes) {
  let parts;
  try {
    parts = unzipSync(new Uint8Array(bytes));
  } catch {
    throw new Error('Select an unencrypted, valid .xlsx workbook.');
  }
  const root = readXml(parts, '_rels/.rels');
  const office = elements(root, PACKAGE_REL, 'Relationship').find(
    item => item.getAttribute('Type') === `${OFFICE_REL}/officeDocument`
  );
  if (!office) throw new Error('This workbook format is unsupported. Save it as a standard .xlsx workbook.');
  const workbookPath = relatedPart('', office.getAttribute('Target'));
  const split = workbookPath.lastIndexOf('/') + 1;
  const folder = workbookPath.slice(0, split);
  const relPath = `${folder}_rels/${workbookPath.slice(split)}.rels`;
  const workbook = readXml(parts, workbookPath);
  const relations = readXml(parts, relPath);
  const sheets = elements(workbook, MAIN, 'sheet');
  if (sheets.some(sheet => sheet.getAttribute('name').toLowerCase() === RESULTS.toLowerCase())) {
    throw new Error(`This workbook already has a ${RESULTS} worksheet. Select the original workbook.`);
  }
  return { parts, workbookPath, folder, relPath, workbook, relations, sheets };
}

function textRuns(node) {
  return [...node.children].map(child => {
    if (child.localName === 't') return child.textContent;
    if (child.localName === 'r') return elements(child, MAIN, 't')[0]?.textContent ?? '';
    return '';
  }).join('');
}

function excelText(value) {
  return value.replace(/_x([0-9a-f]{4})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function readCell(cell, strings) {
  const value = elements(cell, MAIN, 'v')[0]?.textContent ?? '';
  const type = cell.getAttribute('t');
  if (type === 's') return strings[Number(value)] ?? '';
  if (type === 'inlineStr') {
    const inline = elements(cell, MAIN, 'is')[0];
    return inline ? excelText(textRuns(inline)) : '';
  }
  if (type === 'e' || type === 'b') return '';
  return type === 'str' ? excelText(value) : value;
}

export function readInputWorkbook(bytes) {
  const { parts, workbookPath, relations, sheets } = readPackage(bytes);
  const relationships = elements(relations, PACKAGE_REL, 'Relationship');
  const stringsRel = relationships.find(item => item.getAttribute('Type') === `${OFFICE_REL}/sharedStrings`);
  const strings = stringsRel
    ? elements(readXml(parts, relatedPart(workbookPath, stringsRel.getAttribute('Target'))), MAIN, 'si')
      .map(item => excelText(textRuns(item)))
    : [];

  for (const sheet of sheets) {
    const id = sheet.getAttributeNS(OFFICE_REL, 'id');
    const link = relationships.find(item => item.getAttribute('Id') === id);
    if (link?.getAttribute('Type') !== `${OFFICE_REL}/worksheet`) continue;
    const doc = readXml(parts, relatedPart(workbookPath, link.getAttribute('Target')));
    const rows = elements(doc, MAIN, 'row');
    let columns;
    let rowNumber = 0;
    const inputRows = [];
    for (const row of rows) {
      rowNumber = Number(row.getAttribute('r')) || rowNumber + 1;
      const cells = new Map();
      let column = 0;
      for (const cell of elements(row, MAIN, 'c')) {
        const reference = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
        column = reference
          ? [...reference].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0)
          : column + 1;
        cells.set(column, readCell(cell, strings).trim());
      }
      if (!columns) {
        const headers = [...cells].filter(([, value]) => value);
        const found = INPUT_HEADERS.map(name => headers.filter(([, value]) => value.toLowerCase() === name.toLowerCase()));
        if (found.some(matches => matches.length === 0)) continue;
        if (found.some(matches => matches.length !== 1)) throw new Error('Input headers must appear once each.');
        columns = found.map(([[index]]) => index);
        continue;
      }
      const [lastName, city, state] = columns.map(index => cells.get(index) ?? '');
      if (lastName || city || state) inputRows.push({ rowNumber, lastName, city, state });
    }
    if (columns) return { sheetName: sheet.getAttribute('name'), inputRows };
  }
  throw new Error('No worksheet has Last Name, City, and State on the same header row.');
}

function escapeCell(value) {
  return String(value)
    .replace(/_x[0-9a-f]{4}_/gi, token => `_x005F_${token.slice(1)}`)
    .replace(/[\x00-\x08\x0B\x0C\x0D\x0E-\x1F\uFFFE\uFFFF]/g, char => (
      `_x${char.charCodeAt(0).toString(16).padStart(4, '0')}_`
    ))
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function resultsXml(rows) {
  if (rows.length >= 1048576) throw new Error('The results exceed Excel’s worksheet row limit.');
  const data = [OUTPUT_HEADERS, ...rows].map((values, index) => {
    const row = index + 1;
    const cells = values.map((value, column) => {
      if (value === '' || value == null) return '';
      const ref = `${String.fromCharCode(65 + column)}${row}`;
      return typeof value === 'number'
        ? `<c r="${ref}"><v>${value}</v></c>`
        : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeCell(value)}</t></is></c>`;
    }).join('');
    return `<row r="${row}">${cells}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>` +
    `<worksheet xmlns="${MAIN}"><dimension ref="A1:H${rows.length + 1}"/>` +
    '<cols><col min="1" max="1" width="12" customWidth="1"/>' +
    '<col min="2" max="7" width="24" customWidth="1"/>' +
    '<col min="8" max="8" width="55" customWidth="1"/></cols>' +
    `<sheetData>${data}</sheetData><autoFilter ref="A1:H${rows.length + 1}"/></worksheet>`;
}

export function exportWorkbook(bytes, rows) {
  const { parts, folder, relPath, workbookPath, workbook, relations, sheets } = readPackage(bytes);
  const types = readXml(parts, '[Content_Types].xml');
  const sheetId = Math.max(0, ...sheets.map(sheet => Number(sheet.getAttribute('sheetId')))) + 1;
  const ids = new Set(elements(relations, PACKAGE_REL, 'Relationship').map(item => item.getAttribute('Id')));
  let relationNumber = 1;
  while (ids.has(`rId${relationNumber}`)) relationNumber++;
  const relationId = `rId${relationNumber}`;
  let partNumber = sheetId;
  let target = `worksheets/sheet${partNumber}.xml`;
  while (Object.hasOwn(parts, `${folder}${target}`)) {
    target = `worksheets/sheet${++partNumber}.xml`;
  }

  const sheet = workbook.createElementNS(MAIN, 'sheet');
  sheet.setAttribute('name', RESULTS);
  sheet.setAttribute('sheetId', sheetId);
  sheet.setAttributeNS(OFFICE_REL, 'r:id', relationId);
  elements(workbook, MAIN, 'sheets')[0].append(sheet);

  const relation = relations.createElementNS(PACKAGE_REL, 'Relationship');
  relation.setAttribute('Id', relationId);
  relation.setAttribute('Type', `${OFFICE_REL}/worksheet`);
  relation.setAttribute('Target', target);
  relations.documentElement.append(relation);

  const override = types.createElementNS(CONTENT_TYPES, 'Override');
  override.setAttribute('PartName', `/${folder}${target}`);
  override.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml');
  types.documentElement.append(override);

  const serializer = new XMLSerializer();
  parts[workbookPath] = strToU8(serializer.serializeToString(workbook));
  parts[relPath] = strToU8(serializer.serializeToString(relations));
  parts['[Content_Types].xml'] = strToU8(serializer.serializeToString(types));
  parts[`${folder}${target}`] = strToU8(resultsXml(rows));
  return zipSync(parts);
}
