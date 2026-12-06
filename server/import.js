import { execFile } from 'node:child_process';
import { access, mkdtemp, mkdir, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { gunzip } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const unzip = promisify(gunzip);
const root = fileURLToPath(new URL('../', import.meta.url));
const local = join(root, '.qiming');
const OCR_LANGUAGES = ['chi_sim+eng', 'chi_sim', 'eng'];
const FORMATS = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff', 'apkg'];
const UPLOAD_BYTES = 32_000_000;
const PDF_BATCH = 20;

class ImportError extends Error {}

async function readUpload(request) {
  if (Number(request.headers['content-length']) > UPLOAD_BYTES) throw new ImportError('文件超过 32 MB，请分批导入。');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > UPLOAD_BYTES) throw new ImportError('文件超过 32 MB，请分批导入。');
  }
  if (!size) throw new ImportError('上传文件为空。');
  return Buffer.concat(chunks);
}

function pageRange(params, pageCount) {
  const first = params.get('first') ? Number(params.get('first')) : 1;
  const last = params.get('last') ? Number(params.get('last')) : pageCount;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last < first || last > pageCount) {
    throw new ImportError(`这份 PDF 有 ${pageCount} 页，请填写有效页码。`);
  }
  if (last - first + 1 > PDF_BATCH) throw new ImportError(`这份 PDF 有 ${pageCount} 页。每批最多处理 ${PDF_BATCH} 页，请填写起止页码。`);
  return { first, last };
}

const models = new Map();

async function ensureModel(language) {
  if (!models.has(language)) {
    const provision = async () => {
      const folder = join(local, 'tessdata');
      const destination = join(folder, `${language}.traineddata`);
      try {
        await access(destination);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        await mkdir(folder, { recursive: true });
        const bundle = join(root, 'node_modules', '@tesseract.js-data', language, '4.0.0_best_int', `${language}.traineddata.gz`);
        const temporary = join(folder, `${language}.${randomUUID()}.tmp`);
        await writeFile(temporary, await unzip(await readFile(bundle)));
        await rename(temporary, destination);
      }
      return folder;
    };
    models.set(language, provision().catch(error => { models.delete(language); throw error; }));
  }
  return models.get(language);
}

async function ocr(image, language, options) {
  const folders = await Promise.all(language.split('+').map(ensureModel));
  const { stdout } = await run('tesseract', [image, 'stdout', '--tessdata-dir', folders[0], '-l', language], options);
  return stdout.trim()
    .replace(/(\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '$1')
    .replace(/(\p{Script=Han})[ \t]+(?=[。！？、，；：])/gu, '$1');
}

async function extractPDF(file, directory, language, params, options) {
  const info = await run('pdfinfo', [file], options);
  const pageCount = Number(info.stdout.match(/^Pages:\s+(\d+)/m)?.[1]);
  if (!pageCount) throw new ImportError('无法读取 PDF 页数。');
  const { first, last } = pageRange(params, pageCount);
  const extracted = await run('pdftotext', ['-layout', '-f', String(first), '-l', String(last), file, '-'], options);
  const textPages = extracted.stdout.split('\f');
  const output = [];
  let scannedPages = 0;
  for (let page = first; page <= last; page += 1) {
    let pageText = textPages[page - first]?.trim() || '';
    if ((pageText.match(/[\p{L}\p{N}]/gu)?.length || 0) < 12) {
      const prefix = join(directory, 'ocr-page');
      await run('pdftoppm', ['-f', String(page), '-l', String(page), '-scale-to', '2200', '-png', '-singlefile', file, prefix], options);
      const recognized = await ocr(prefix + '.png', language, options);
      if (recognized.length > pageText.length) pageText = recognized;
      scannedPages += 1;
    }
    if (pageText) output.push(pageText);
  }
  return { text: output.join('\n\n'), pages: last - first + 1, scannedPages };
}

async function extractAnki(file, options) {
  const python = process.env.QIMING_PYTHON || 'python3';
  const environment = { ...options.env, PYTHONPATH: [join(local, 'python'), process.env.PYTHONPATH].filter(Boolean).join(delimiter) };
  try {
    const result = await run(python, [join(root, 'server', 'anki_import.py'), file], {
      ...options, env: environment, maxBuffer: 40_000_000,
    });
    const payload = JSON.parse(result.stdout.trim().split('\n').at(-1));
    if (payload.error) throw new ImportError(payload.error);
    if (!Array.isArray(payload.items)) throw new ImportError('Anki 导入没有返回卡片。');
    return payload;
  } catch (error) {
    if (/No module named ['"]anki['"]/.test(error.stderr ?? '')) {
      throw new ImportError('缺少 Anki 导入组件，请运行 npm run setup:anki。');
    }
    throw error;
  }
}

export async function receiveImport(request, params, clientSignal) {
  const format = params.get('format');
  const language = params.get('language') || 'chi_sim+eng';
  if (!FORMATS.includes(format) || !OCR_LANGUAGES.includes(language)) throw new ImportError('请选择支持的 PDF、图片或 Anki 文件。');
  if (request.headers['content-type'] !== 'application/octet-stream') throw new ImportError('上传格式无效。');
  const bytes = await readUpload(request);
  clientSignal.throwIfAborted();
  const directory = await mkdtemp(join(tmpdir(), 'qiming-import-'));
  const file = join(directory, basename(`upload.${format}`));
  const options = { signal: AbortSignal.any([clientSignal, AbortSignal.timeout(180000)]),
    maxBuffer: 2_000_000, env: { ...process.env, LC_ALL: 'C', OMP_THREAD_LIMIT: '2' } };
  try {
    await writeFile(file, bytes, { signal: options.signal });
    if (format === 'apkg') return await extractAnki(file, options);
    const material = format === 'pdf'
      ? await extractPDF(file, directory, language, params, options)
      : { text: await ocr(file, language, options), pages: 1, scannedPages: 1 };
    if (!material.text.trim()) throw new ImportError('没有识别到文字。请检查页码、OCR 语言或图片清晰度。');
    if (material.text.length > 300000) throw new ImportError('识别出的文字过多，请缩小导入页码范围。');
    return material;
  } catch (error) {
    if (error instanceof ImportError) throw error;
    if (error.code === 'ENOENT') throw new ImportError('缺少本地导入工具，请检查 README 中的依赖。');
    if (error.name === 'AbortError') throw new ImportError('导入超时，请减少文件页数或改用较小的文件。');
    throw new ImportError('无法读取文件。请检查文件格式、密码保护和文件完整性。');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
