import Papa from 'papaparse';

export const KNOWLEDGE_FILE_ACCEPT = '.txt,.md,.markdown,.docx,.csv,.tsv,.xlsx';
const MAX_FILE_BYTES = 32_000_000;
const MAX_XML_BYTES = 12_000_000;
const MAX_TEXT = 300_000;
const MAX_ROWS = 5000;
const MAX_COLUMNS = 256;
const OFFICE_ORIGIN = 'https://office.invalid';
const RELATIONSHIP_ID = [
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships',
];

function sizeError() {
  return new Error('提取内容过多，请拆分文件后导入。');
}

function joinContent(parts, separator) {
  const result = [];
  let length = 0;
  for (const part of parts) {
    length += part.length + (result.length ? separator.length : 0);
    if (length > MAX_TEXT) throw sizeError();
    result.push(part);
  }
  return result.join(separator);
}

function decodeText(bytes) {
  let text;
  try {
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    try {
      text = new TextDecoder('gb18030', { fatal: true }).decode(bytes);
    } catch {
      throw new Error('无法识别文件编码，请另存为 UTF-8 后重试。');
    }
  }
  if (text.length > MAX_TEXT) throw sizeError();
  if (/[\x00-\x08\x0B\x0E-\x1F]/.test(text)) throw new Error('文件不是可读取的文本，请检查格式或另存为 UTF-8。');
  return text.replace(/\r\n?/g, '\n');
}

const escapeMarkdown = text => text.replace(/[\\`*_\[\]<>~&|]/g, '\\$&');
const plainMarkdown = text => escapeMarkdown(text)
  .replace(/^(\s*)([#=+\-])(?=\s|$|[#=-])/gm, '$1\\$2')
  .replace(/^(\s*\d{1,9})([.)])(?=\s)/gm, '$1\\$2')
  .replace(/\n(?!\s*\n)/g, '  \n');

function tableMarkdown(input) {
  const rows = [];
  let width = 0;
  for (const row of input) {
    if (!row.some(value => value?.trim())) continue;
    if (rows.length >= MAX_ROWS || row.length > MAX_COLUMNS) throw sizeError();
    rows.push(row);
    width = Math.max(width, row.length);
  }
  function* lines() {
    for (const [index, row] of rows.entries()) {
      const cells = Array.from({ length: width }, (_, column) => escapeMarkdown((row[column] ?? '').trim())
        .replace(/\r?\n/g, ' ↵ '));
      yield `| ${cells.join(' | ')} |`;
      if (!index) yield `|${' --- |'.repeat(width)}`;
    }
  }
  return joinContent(lines(), '\n');
}

const children = (node, name) => Array.from(node?.children ?? []).filter(child => child.localName === name);
const child = (node, name) => children(node, name)[0];

async function withOffice(file, signal, parse) {
  const { BlobReader, ZipReader } = await import('@zip.js/zip.js');
  signal?.throwIfAborted();
  const archive = new ZipReader(new BlobReader(file), { strictness: 'strict', useWebWorkers: false, checkSignature: true });
  try {
    const entries = new Map();
    for await (const entry of archive.getEntriesGenerator()) {
      signal?.throwIfAborted();
      if (entries.size >= 2000) throw sizeError();
      entries.set(entry.filename, entry);
    }
    let remaining = MAX_XML_BYTES;
    const readXml = async (path, rootName) => {
      signal?.throwIfAborted();
      const entry = entries.get(path);
      if (!entry?.getData || entry.encrypted) throw new Error('无法读取 Office 文件，请检查文件是否完整或受密码保护。');
      if (entry.uncompressedSize > remaining) throw sizeError();
      const decoder = new TextDecoder('utf-8', { fatal: true });
      const chunks = [];
      await entry.getData(new WritableStream({ write(bytes) {
        remaining -= bytes.byteLength;
        if (remaining < 0) throw sizeError();
        chunks.push(decoder.decode(bytes, { stream: true }));
      } }), { signal });
      const xml = chunks.join('') + decoder.decode();
      if (/<!DOCTYPE/i.test(xml)) throw new Error('不支持包含文档类型声明的 Office 文件。');
      const dom = new DOMParser().parseFromString(xml, 'application/xml');
      if (dom.documentElement?.localName !== rootName || dom.getElementsByTagName('parsererror').length) {
        throw new Error('Office 文件内容不完整或格式无效。');
      }
      return dom.documentElement;
    };
    const relationships = async (part = '') => {
      const slash = part.lastIndexOf('/') + 1;
      const root = await readXml(`${part.slice(0, slash)}_rels/${part.slice(slash)}.rels`, 'Relationships');
      return children(root, 'Relationship').flatMap(relation => {
        const target = relation.getAttribute('Target');
        if (!target || relation.getAttribute('TargetMode') === 'External') return [];
        const url = new URL(target, `${OFFICE_ORIGIN}/${part}`);
        if (url.origin !== OFFICE_ORIGIN || url.hash || url.search) return [];
        return [{ id: relation.getAttribute('Id'), type: relation.getAttribute('Type') ?? '', path: decodeURIComponent(url.pathname.slice(1)) }];
      });
    };
    const main = (await relationships()).find(relation => relation.type.endsWith('/officeDocument'));
    return await parse(main?.path, readXml, relationships, signal);
  } catch (error) {
    signal?.throwIfAborted();
    if (/[\u4e00-\u9fff]/.test(error.message || '')) throw error;
    throw new Error('无法读取 Office 文件，请检查文件格式或用原应用另存后重试。');
  } finally {
    await archive.close();
  }
}

function wordParagraph(paragraph) {
  let text = '';
  for (const node of paragraph.getElementsByTagNameNS(paragraph.namespaceURI, '*')) {
    if (node.localName === 't') text += node.textContent;
    else if (node.localName === 'tab') text += '\t';
    else if (node.localName === 'br' || node.localName === 'cr') text += '\n';
  }
  return text.trim();
}

async function wordNotes(path, readXml) {
  const document = await readXml(path, 'document');
  function* blocks() {
    for (const block of child(document, 'body')?.children ?? []) {
      if (block.localName === 'p') {
        const text = wordParagraph(block);
        if (!text) continue;
        const style = child(child(block, 'pPr'), 'pStyle');
        const heading = style?.getAttributeNS(block.namespaceURI, 'val')?.match(/^heading\s*([1-6])$/i);
        yield heading ? `${'#'.repeat(Number(heading[1]))} ${escapeMarkdown(text.replace(/\s+/g, ' '))}` : plainMarkdown(text);
      } else if (block.localName === 'tbl') {
        const table = tableMarkdown(children(block, 'tr').map(row => children(row, 'tc')
          .map(cell => children(cell, 'p').map(wordParagraph).join('\n'))));
        if (table) yield table;
      }
    }
  }
  return joinContent(blocks(), '\n\n');
}

function spreadsheetText(container) {
  return Array.from(container?.children ?? [], item => item.localName === 't' ? item.textContent
    : item.localName === 'r' ? child(item, 't')?.textContent ?? '' : '').join('');
}

function* spreadsheetRows(sheet, strings) {
  for (const row of children(child(sheet, 'sheetData'), 'row')) {
    const values = [];
    let column = -1;
    for (const cell of children(row, 'c')) {
      const reference = cell.getAttribute('r')?.match(/^([A-Z]{1,3})[1-9]\d*$/);
      column = reference ? Array.from(reference[1]).reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1 : column + 1;
      const type = cell.getAttribute('t');
      const raw = child(cell, 'v')?.textContent ?? '';
      const value = type === 'inlineStr' ? spreadsheetText(child(cell, 'is'))
        : type === 's' && raw ? strings[Number(raw)] ?? ''
          : type === 'b' && raw ? (raw === '1' ? 'TRUE' : 'FALSE') : raw;
      if (!value.trim()) continue;
      if (column >= MAX_COLUMNS) throw sizeError();
      values[column] = value;
    }
    yield values;
  }
}

async function workbookNotes(path, readXml, relationships, signal) {
  const workbook = await readXml(path, 'workbook');
  const relations = await relationships(path);
  const byId = new Map(relations.map(relation => [relation.id, relation]));
  const stringsPart = relations.find(relation => relation.type.endsWith('/sharedStrings'));
  const strings = stringsPart ? children(await readXml(stringsPart.path, 'sst'), 'si').map(spreadsheetText) : [];
  const notes = [];
  let length = 0;
  for (const sheet of children(child(workbook, 'sheets'), 'sheet')) {
    signal?.throwIfAborted();
    const id = RELATIONSHIP_ID.map(namespace => sheet.getAttributeNS(namespace, 'id')).find(Boolean);
    const relation = byId.get(id);
    if (!relation?.type.endsWith('/worksheet')) continue;
    const body = tableMarkdown(spreadsheetRows(await readXml(relation.path, 'worksheet'), strings));
    if (!body) continue;
    length += body.length;
    if (length > MAX_TEXT) throw sizeError();
    notes.push({ sheet: sheet.getAttribute('name'), body });
  }
  return notes;
}

export async function knowledgeFileNotes(file, subject, signal) {
  const match = file.name.match(/\.([^.]+)$/);
  const extension = match?.[1].toLowerCase();
  if (!KNOWLEDGE_FILE_ACCEPT.split(',').includes(`.${extension}`)) {
    throw new Error('请选择 TXT、Markdown、Word（DOCX）、CSV、TSV 或 Excel（XLSX）文件。旧版 DOC、XLS 请先另存为新版格式。');
  }
  if (file.size > MAX_FILE_BYTES) throw new Error('文件超过 32 MB，请分批导入。');
  const title = file.name.slice(0, match.index).trim() || file.name;
  let notes;
  if (extension === 'xlsx') notes = await withOffice(file, signal, workbookNotes);
  else if (extension === 'docx') notes = [{ body: await withOffice(file, signal, wordNotes) }];
  else {
    const bytes = new Uint8Array(await file.arrayBuffer());
    signal?.throwIfAborted();
    const text = decodeText(bytes);
    let body = text;
    if (extension === 'csv' || extension === 'tsv') {
      const { data, errors } = Papa.parse(text, { delimiter: extension === 'csv' ? ',' : '\t', skipEmptyLines: 'greedy' });
      if (errors.length) throw new Error('表格格式有误，请检查分隔符和引号后重试。');
      body = tableMarkdown(data);
    } else if (extension === 'txt') body = plainMarkdown(text);
    notes = [{ body }];
  }
  signal?.throwIfAborted();
  const items = notes.filter(note => note.body.trim()).map(note => ({
    title: note.sheet ? `${title} · ${note.sheet}` : title, body: note.body, subject, tags: [],
  }));
  if (!items.length) throw new Error('文件中没有可导入的正文或表格数据。');
  if (items.some(item => item.body.length > MAX_TEXT)) throw sizeError();
  return items;
}
