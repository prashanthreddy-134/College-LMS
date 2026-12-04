'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const {
  validatePdf,
  scanAndExtractPdf,
  MAX_BYTES
} = require('../src/document_ingestion');

const { validateOffice, scanAndExtractDocument, extractOfficeOcr } =
  require('../src/document_ingestion');

/*
 * Small ZIP fixture writer for tests.
 * Supports stored and deflated entries.
 * It is not used by production document ingestion.
 */

function crc32(buffer) {
  let crc = 0xffffffff;

  for (const byte of buffer) {
    crc ^= byte;

    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const [entryName, value] of Object.entries(entries)) {
    const name = Buffer.from(entryName, 'utf8');
    const data = Buffer.isBuffer(value)
      ? value
      : Buffer.from(String(value), 'utf8');

    const compressed = zlib.deflateRawSync(data);
    const checksum = crc32(data);

    const local = Buffer.alloc(30);

    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x5021, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);

    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x5021, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    centralParts.push(central, name);

    offset += local.length + name.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const localData = Buffer.concat(localParts);
  const end = Buffer.alloc(22);

  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);

  const count = Object.keys(entries).length;

  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localData.length, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([localData, centralDirectory, end]);
}

/*
 * Test-only ZIP reader used by the fake "unzip" command.
 */
function readZipEntries(buffer) {
  const eocdSignature = 0x06054b50;
  let eocdOffset = -1;

  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (
      i + 4 <= buffer.length &&
      buffer.readUInt32LE(i) === eocdSignature
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP fixture');
  }

  const count = buffer.readUInt16LE(eocdOffset + 10);
  const centralOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries = new Map();

  let cursor = centralOffset;

  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid ZIP central directory');
    }

    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);

    const name = buffer
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString('utf8');

    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);

    const dataOffset =
      localOffset + 30 + localNameLength + localExtraLength;

    const compressedData = buffer.subarray(
      dataOffset,
      dataOffset + compressedSize
    );

    let data;

    if (method === 0) {
      data = Buffer.from(compressedData);
    } else if (method === 8) {
      data = zlib.inflateRawSync(compressedData);
    } else {
      throw new Error(`Unsupported ZIP method in test fixture: ${method}`);
    }

    if (data.length !== uncompressedSize) {
      throw new Error('ZIP fixture size mismatch');
    }

    entries.set(name, data);

    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

/*
 * Creates one Node.js script that simulates the external document tools.
 * Production commands are not replaced; only test options point to this helper.
 */
function createToolHelper(dir) {
  const helper = path.join(dir, 'document-tool-helper.js');

  const source = String.raw`
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

function readZipEntries(buffer) {
  let eocd = -1;

  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }

  if (eocd < 0) throw new Error('Invalid ZIP');

  const count = buffer.readUInt16LE(eocd + 10);
  let cursor = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();

  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Invalid ZIP directory');
    }

    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);

    const name = buffer
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString('utf8');

    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;

    const compressed = buffer.subarray(
      dataOffset,
      dataOffset + compressedSize
    );

    let data;

    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) data = zlib.inflateRawSync(compressed);
    else throw new Error('Unsupported ZIP compression');

    if (data.length !== uncompressedSize) throw new Error('ZIP size mismatch');

    entries.set(name, data);
    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

function fail(message) {
  process.stderr.write(message + '\n');
  process.exit(1);
}

const [mode, ...args] = process.argv.slice(2);

try {
  if (mode === 'scanner') {
    process.exit(0);
  }

  if (mode === 'extractor') {
    process.exit(0);
  }

  if (mode === 'pdfinfo' || mode === 'pdfinfo-limited') {
    process.stdout.write(
      mode === 'pdfinfo-limited'
        ? 'Pages:          11\n'
        : 'Pages:          1\n'
    );
    process.exit(0);
  }

  if (mode === 'rasterizer') {
    const prefix = args[args.length - 1];
    fs.writeFileSync(
      prefix + '-1.pgm',
      'P2\n1 1\n255\n0\n'
    );
    process.exit(0);
  }

  if (mode === 'ocr') {
    process.stdout.write(
      'Scanned course document contains readable text for students and teacher review with sufficient useful academic information. Office image contains readable text for the student learning material and the course teacher review process.\n'
    );
    process.exit(0);
  }

  if (mode === 'office-converter') {
    const outIndex = args.indexOf('--outdir');

    if (outIndex < 0 || !args[outIndex + 1]) {
      fail('Missing output directory');
    }

    const input = args[args.length - 1];
    const outputDir = args[outIndex + 1];
    const outputName = path.basename(input, path.extname(input)) + '.pdf';

    fs.writeFileSync(
      path.join(outputDir, outputName),
      '%PDF-1.4\nfixture PDF content\n%%EOF'
    );

    process.exit(0);
  }

  if (mode === 'unzip') {
    const archive = args.find(value => value.toLowerCase().endsWith('.docx') ||
      value.toLowerCase().endsWith('.pptx'));

    if (!archive) fail('Archive argument not found');

    const entries = readZipEntries(fs.readFileSync(archive));

    if (args[0] === '-Z' && args[1] === '-1') {
      process.stdout.write([...entries.keys()].join('\n') + '\n');
      process.exit(0);
    }

    if (args[0] === '-l') {
      process.stdout.write(
        'Archive: ' + archive + '\n' +
        ' Length   Date    Time    Name\n' +
        '--------  ---------- -----   ----\n'
      );

      for (const [name, data] of entries) {
        process.stdout.write(
          String(data.length).padStart(9) +
          ' 2026-12-04 00:00   ' + name + '\n'
        );
      }

      process.stdout.write('--------                     -------\n');
      process.exit(0);
    }

    if (args[0] === '-p') {
      const name = args[2];

      if (!entries.has(name)) fail('Entry not found');

      process.stdout.write(entries.get(name));
      process.exit(0);
    }

    fail('Unsupported unzip fixture arguments');
  }

  fail('Unknown helper mode: ' + mode);
} catch (error) {
  fail(error.message);
}
`;

  fs.writeFileSync(helper, source, 'utf8');

  return helper;
}

function tool(helper, mode) {
  return [process.execPath, helper, mode];
}

function makePdfFixture() {
  return Buffer.from(
    '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF',
    'utf8'
  );
}

test(
  'PDF ingestion rejects non-PDF, incomplete and oversized payloads before invoking tools',
  () => {
    assert.throws(
      () => validatePdf(Buffer.from('not a pdf')),
      /PDF/
    );

    assert.throws(
      () => validatePdf(Buffer.from('%PDF-1.7\nbody without trailer')),
      /incomplete/
    );

    assert.throws(
      () => validatePdf(Buffer.alloc(MAX_BYTES + 1)),
      /8 MB/
    );
  }
);

test(
  'PDF ingestion fails closed when malware scanner is unavailable',
  () => {
    const fixture = makePdfFixture();

    assert.throws(
      () =>
        scanAndExtractPdf(fixture, {
          scanner: 'bce-clamscan-not-installed'
        }),
      /unavailable or failed/
    );
  }
);

test(
  'Office Open XML uploads reject invalid archive signatures and unsupported types',
  () => {
    assert.throws(
      () =>
        validateOffice(
          Buffer.from('MZ-not-a-zip-'.padEnd(32, 'x')),
          'docx'
        ),
      /Office Open XML/
    );

    const zipSignature = Buffer.from([
      0x50, 0x4b, 0x03, 0x04,
      ...Array(30).fill(0)
    ]);

    assert.throws(
      () => validateOffice(zipSignature, 'xlsm'),
      /Unsupported/
    );

    assert.equal(
      validateOffice(zipSignature, 'docx'),
      true
    );
  }
);

test(
  'DOCX text extraction scans first, extracts XML text without executing document content',
  () => {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'bce-docx-test-')
    );

    try {
      const helper = createToolHelper(dir);

      const archive = makeZip({
        '[Content_Types].xml': '<Types/>',
        '_rels/.rels': '<Relationships/>',
        'word/document.xml':
          '<w:document><w:p><w:r><w:t>Secure document extraction keeps macros and embedded objects out. It reads text nodes only and preserves student course material for review.</w:t></w:r></w:p></w:document>'
      });

      const result = scanAndExtractDocument(archive, 'docx', {
        scanner: tool(helper, 'scanner'),
        unzip: tool(helper, 'unzip')
      });

      assert.equal(result.scanStatus, 'clean');
      assert.equal(result.type, 'docx');
      assert.match(result.text, /Secure document extraction/);
      assert.match(result.text, /course material/);

      assert.equal(
        result.mimeType,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
    } finally {
      fs.rmSync(dir, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  'PPTX extraction reads slide XML in numeric order and rejects macro/embedded entries',
  () => {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'bce-pptx-test-')
    );

    try {
      const helper = createToolHelper(dir);

      const baseEntries = {
        '[Content_Types].xml': '<Types/>',
        '_rels/.rels': '<Relationships/>',
        'ppt/presentation.xml': '<p:presentation/>',
        'ppt/slides/slide2.xml':
          '<a:p><a:r><a:t>Second slide explains secure academic data lifecycle and review.</a:t></a:r></a:p>',
        'ppt/slides/slide1.xml':
          '<a:p><a:r><a:t>First slide introduces document processing with safe text extraction.</a:t></a:r></a:p>'
      };

      const archive = makeZip(baseEntries);

      const result = scanAndExtractDocument(archive, 'pptx', {
        scanner: tool(helper, 'scanner'),
        unzip: tool(helper, 'unzip')
      });

      assert.ok(
        result.text.indexOf('First slide') <
        result.text.indexOf('Second slide')
      );

      const unsafeArchive = makeZip({
        ...baseEntries,
        'ppt/embeddings/oleObject1.bin': 'embedded'
      });

      assert.throws(
        () =>
          scanAndExtractDocument(unsafeArchive, 'pptx', {
            scanner: tool(helper, 'scanner'),
            unzip: tool(helper, 'unzip')
          }),
        /embedded-object/
      );
    } finally {
      fs.rmSync(dir, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  'image-only PDFs use bounded OCR after antivirus scanning',
  () => {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'bce-ocr-test-')
    );

    try {
      const helper = createToolHelper(dir);

      const result = scanAndExtractDocument(
        makePdfFixture(),
        'pdf',
        {
          scanner: tool(helper, 'scanner'),
          extractor: tool(helper, 'extractor'),
          pdfinfo: tool(helper, 'pdfinfo'),
          rasterizer: tool(helper, 'rasterizer'),
          ocr: tool(helper, 'ocr')
        }
      );

      assert.match(result.text, /Scanned course document/);
      assert.equal(result.scanStatus, 'clean');
    } finally {
      fs.rmSync(dir, {
        recursive: true,
        force: true
      });
    }
  }
);

test(
  'image-only Office documents use isolated, page-bounded conversion and OCR',
  () => {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'bce-office-ocr-test-')
    );

    try {
      const helper = createToolHelper(dir);

      const input = path.join(dir, 'sample.docx');

      fs.writeFileSync(input, 'fixture');

      const result = extractOfficeOcr(input, dir, {
        officeConverter: tool(helper, 'office-converter'),
        pdfinfo: tool(helper, 'pdfinfo'),
        rasterizer: tool(helper, 'rasterizer'),
        ocr: tool(helper, 'ocr')
      });

      assert.match(
        result,
        /Office image contains readable text/
      );

      assert.throws(
        () =>
          extractOfficeOcr(input, dir, {
            officeConverter: tool(helper, 'office-converter'),
            pdfinfo: tool(helper, 'pdfinfo-limited'),
            rasterizer: tool(helper, 'rasterizer'),
            ocr: tool(helper, 'ocr')
          }),
        /limited to 10 rendered pages/
      );
    } finally {
      fs.rmSync(dir, {
        recursive: true,
        force: true
      });
    }
  }
);