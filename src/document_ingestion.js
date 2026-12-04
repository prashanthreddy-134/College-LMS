'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 300;
const MAX_UNCOMPRESSED_BYTES = 24 * 1024 * 1024;
const MAX_EXTRACTED_TEXT = 300000;

const TYPES = Object.freeze({
  pdf: {
    mime: 'application/pdf',
    extension: '.pdf'
  },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extension: '.docx'
  },
  pptx: {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    extension: '.pptx'
  }
});

const ALLOWED = new Set(Object.values(TYPES).map(x => x.mime));

function validatePdf(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16 || buffer.length > MAX_BYTES) {
    throw new Error('File must be a PDF no larger than 8 MB');
  }

  if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('File content does not match a PDF');
  }

  if (!buffer.includes(Buffer.from('%%EOF'))) {
    throw new Error('PDF appears incomplete');
  }

  return true;
}

function validateOffice(buffer, type) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22 || buffer.length > MAX_BYTES) {
    throw new Error('Office document must be no larger than 8 MB');
  }

  // OOXML documents are ZIP containers. Reject self-extracting and alternate archive formats.
  if (
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    ![0x03, 0x05, 0x07].includes(buffer[2]) ||
    ![0x04, 0x06, 0x08].includes(buffer[3])
  ) {
    throw new Error('File content does not match an Office Open XML archive');
  }

  if (!['docx', 'pptx'].includes(type)) {
    throw new Error('Unsupported Office document type');
  }

  return true;
}

/*
 * Production commands remain ordinary executable names:
 *   clamscan, unzip, pdftotext, pdfinfo, pdftoppm, tesseract, soffice
 *
 * Tests may pass an array:
 *   [process.execPath, helperScript, 'scanner']
 *
 * This allows portable Node.js test tools without changing production
 * command execution or enabling shell execution.
 */
function run(command, args, options = {}) {
  let executable;
  let prefixArgs;

  if (Array.isArray(command)) {
    if (
      command.length === 0 ||
      typeof command[0] !== 'string' ||
      command[0].length === 0 ||
      !command.every(value => typeof value === 'string')
    ) {
      throw new Error('Invalid document tool command');
    }

    executable = command[0];
    prefixArgs = command.slice(1);
  } else {
    executable = command;
    prefixArgs = [];
  }

  const r = spawnSync(executable, [...prefixArgs, ...args], {
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
    ...options
  });

  if (r.error) {
    throw new Error(`${executable} is unavailable or failed`);
  }

  if (r.status !== 0) {
    throw new Error(`${executable} rejected the document`);
  }

  return r.stdout || '';
}

function decodeXml(value) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function officeXmlText(xml) {
  // Extract text nodes only. No Office document content is interpreted as HTML or executed.
  return decodeXml(
    xml
      .replace(/<\/w:p\s*>/gi, '\n')
      .replace(/<\/a:p\s*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  );
}

function extractOfficeOcr(
  file,
  dir,
  {
    officeConverter = 'soffice',
    pdfinfo = 'pdfinfo',
    rasterizer = 'pdftoppm',
    ocr = 'tesseract'
  } = {}
) {
  const profile = fs.mkdtempSync(path.join(dir, 'lo-profile-'));
  const pdfDir = fs.mkdtempSync(path.join(dir, 'office-pdf-'));

  fs.chmodSync(pdfDir, 0o700);

  const profileUri = pathToFileURL(profile).href;

  // Convert only after malware/package validation. A dedicated temporary profile
  // prevents cross-request profile access and avoids loading desktop configuration.
  run(
    officeConverter,
    [
      '--headless',
      '--nologo',
      '--nodefault',
      '--nofirststartwizard',
      `-env:UserInstallation=${profileUri}`,
      '--convert-to',
      'pdf',
      '--outdir',
      pdfDir,
      file
    ],
    {
      timeout: 60000,
      maxBuffer: 2 * 1024 * 1024
    }
  );

  const pdf = path.join(
    pdfDir,
    `${path.basename(file, path.extname(file))}.pdf`
  );

  if (!fs.existsSync(pdf)) {
    throw new Error('Office document could not be rendered for OCR');
  }

  const stat = fs.statSync(pdf);

  if (!stat.isFile() || stat.size < 16 || stat.size > 20 * 1024 * 1024) {
    throw new Error('Rendered Office document exceeds the safe OCR limit');
  }

  const info = run(pdfinfo, [pdf]);
  const pageMatch = /^Pages:\s+(\d+)$/m.exec(info);
  const pages = pageMatch ? Number(pageMatch[1]) : 0;

  if (!pages || pages > 10) {
    throw new Error('Image-only Office OCR is limited to 10 rendered pages per upload');
  }

  const prefix = path.join(dir, 'office-ocr-page');

  run(
    rasterizer,
    [
      '-f',
      '1',
      '-l',
      String(pages),
      '-r',
      '100',
      '-gray',
      '-scale-to',
      '1600',
      pdf,
      prefix
    ],
    {
      timeout: 60000,
      maxBuffer: 1024 * 1024
    }
  );

  const images = fs
    .readdirSync(dir)
    .filter(name => /^office-ocr-page-\d+\.pgm$/.test(name))
    .sort(
      (a, b) =>
        Number(a.match(/(\d+)\.pgm$/)[1]) -
        Number(b.match(/(\d+)\.pgm$/)[1])
    );

  if (images.length !== pages) {
    throw new Error('Office document OCR rasterization did not produce all expected pages');
  }

  return images
    .map(name =>
      run(
        ocr,
        [path.join(dir, name), 'stdout', '-l', 'eng'],
        {
          timeout: 60000,
          maxBuffer: 2 * 1024 * 1024
        }
      )
    )
    .join('\n');
}

function scanAndExtractDocument(
  buffer,
  type,
  {
    scanner = 'clamscan',
    extractor = 'pdftotext',
    unzip = 'unzip',
    pdfinfo = 'pdfinfo',
    rasterizer = 'pdftoppm',
    ocr = 'tesseract',
    officeConverter = 'soffice'
  } = {}
) {
  if (type === 'pdf') {
    validatePdf(buffer);
  } else {
    validateOffice(buffer, type);
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bce-lms-doc-'));
  const ext = TYPES[type].extension;
  const file = path.join(dir, `upload${ext}`);

  try {
    fs.writeFileSync(file, buffer, {
      mode: 0o600,
      flag: 'wx'
    });

    // No extraction or indexing unless the configured malware scanner explicitly reports clean.
    run(scanner, ['--no-summary', '--', file]);

    let extracted;

    if (type === 'pdf') {
      extracted = run(extractor, ['-enc', 'UTF-8', file, '-']);

      if (extracted.replace(/\s/g, '').length < 80) {
        // OCR is bounded to ten pages at reduced resolution to limit CPU and memory abuse.
        const info = run(pdfinfo, [file]);
        const pageMatch = /^Pages:\s+(\d+)$/m.exec(info);
        const pages = pageMatch ? Number(pageMatch[1]) : 0;

        if (!pages || pages > 10) {
          throw new Error('Scanned PDF OCR is limited to 10 pages per upload');
        }

        const prefix = path.join(dir, 'ocr-page');

        run(
          rasterizer,
          [
            '-f',
            '1',
            '-l',
            String(pages),
            '-r',
            '100',
            '-gray',
            '-scale-to',
            '1600',
            file,
            prefix
          ],
          {
            timeout: 60000,
            maxBuffer: 1024 * 1024
          }
        );

        const images = fs
          .readdirSync(dir)
          .filter(name => /^ocr-page-\d+\.pgm$/.test(name))
          .sort(
            (a, b) =>
              Number(a.match(/(\d+)\.pgm$/)[1]) -
              Number(b.match(/(\d+)\.pgm$/)[1])
          );

        if (images.length !== pages) {
          throw new Error('PDF rasterization did not produce all expected pages');
        }

        extracted = images
          .map(name =>
            run(
              ocr,
              [path.join(dir, name), 'stdout', '-l', 'eng'],
              {
                timeout: 60000,
                maxBuffer: 2 * 1024 * 1024
              }
            )
          )
          .join('\n');
      }
    } else {
      const listing = run(unzip, ['-Z', '-1', file]);
      const entries = listing.split(/\r?\n/).filter(Boolean);

      if (!entries.length || entries.length > MAX_ARCHIVE_ENTRIES) {
        throw new Error('Office archive has an invalid or excessive number of entries');
      }

      for (const entry of entries) {
        if (
          entry.startsWith('/') ||
          entry.includes('\\') ||
          entry.split('/').includes('..') ||
          entry.includes('\0')
        ) {
          throw new Error('Office archive contains an unsafe path');
        }

        if (/vbaProject|embeddings\/|oleObject|externalLinks\//i.test(entry)) {
          throw new Error('Macro-enabled, embedded-object and external-link documents are not accepted');
        }
      }

      if (
        !entries.includes('[Content_Types].xml') ||
        !entries.includes('_rels/.rels')
      ) {
        throw new Error('Office archive is missing required package metadata');
      }

      if (type === 'pptx' && !entries.includes('ppt/presentation.xml')) {
        throw new Error('PPTX is missing its presentation manifest');
      }

      const listingDetails = run(unzip, ['-l', file]);
      let total = 0;

      for (const line of listingDetails.split(/\r?\n/)) {
        const match = /^\s*(\d+)\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s+(.+)$/.exec(line);

        if (match) {
          const size = Number(match[1]);

          if (!Number.isSafeInteger(size) || size > MAX_UNCOMPRESSED_BYTES) {
            throw new Error('Office archive entry exceeds the safe extraction limit');
          }

          total += size;
        }
      }

      if (total > MAX_UNCOMPRESSED_BYTES) {
        throw new Error('Office archive expands beyond the 24 MB safety limit');
      }

      const wanted =
        type === 'docx'
          ? ['word/document.xml']
          : entries
              .filter(x => /^ppt\/slides\/slide\d+\.xml$/.test(x))
              .sort(
                (a, b) =>
                  Number(a.match(/slide(\d+)/)[1]) -
                  Number(b.match(/slide(\d+)/)[1])
              );

      if (type === 'docx' && !entries.includes(wanted[0])) {
        throw new Error('DOCX is missing its main document content');
      }

      if (type === 'pptx' && !wanted.length) {
        throw new Error('PPTX contains no presentation slides');
      }

      extracted = wanted
        .map(name => officeXmlText(run(unzip, ['-p', file, name])))
        .join('\n\n');

      if (extracted.replace(/\s/g, '').length < 80) {
        // Image-only DOCX/PPTX slides/pages are rendered in an isolated LibreOffice profile
        // and OCR'd with the same 10-page, 100-DPI and 1600px bounds as scanned PDFs.
        extracted = extractOfficeOcr(file, dir, {
          officeConverter: officeConverter,
          pdfinfo,
          rasterizer,
          ocr
        });
      }
    }

    const normalized = extracted
      .replace(/\u0000/g, '')
      .replace(/[\t\r ]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (normalized.length < 80) {
      throw new Error('Document contains too little extractable text; image-only files require OCR');
    }

    if (normalized.length > MAX_EXTRACTED_TEXT) {
      throw new Error('Extracted text exceeds the 300 KB processing limit');
    }

    return {
      text: normalized,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      bytes: buffer.length,
      scanStatus: 'clean',
      mimeType: TYPES[type].mime,
      type
    };
  } finally {
    try {
      fs.rmSync(dir, {
        recursive: true,
        force: true
      });
    } catch {}
  }
}

function scanAndExtractPdf(buffer, options = {}) {
  return scanAndExtractDocument(buffer, 'pdf', options);
}

module.exports = {
  MAX_BYTES,
  MAX_ARCHIVE_ENTRIES,
  MAX_UNCOMPRESSED_BYTES,
  MAX_EXTRACTED_TEXT,
  ALLOWED,
  TYPES,
  validatePdf,
  validateOffice,
  extractOfficeOcr,
  scanAndExtractPdf,
  scanAndExtractDocument
};