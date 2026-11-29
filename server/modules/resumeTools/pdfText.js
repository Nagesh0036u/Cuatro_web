'use strict';
/**
 * PDF text extraction for the score checker.
 * server/resumeParser.js uses the pdf-parse wrapper, which calls doc.destroy() after every file. With the bundled pdf.js that call shuts the
 * shared (fake) worker down, and every PDF read afterwards in the same process returns empty text. This version talks to pdf.js directly
 * and does not destroy the shared worker, so each uploaded PDF is read independently.
 */
let PDFJS = null;
const MAX_PAGES = 12;
const TIMEOUT_MS = 25000;

async function read(buffer) {
  PDFJS = PDFJS || require('pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js');
  PDFJS.disableWorker = true;
  const doc = await PDFJS.getDocument(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length).slice());
  const pages = Math.min(doc.numPages, MAX_PAGES);
  let text = '';
  for (let i = 1; i <= pages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
    let lastY; let pageText = '';
    for (const item of content.items) {
      if (lastY === item.transform[5] || lastY === undefined) pageText += item.str; else pageText += `\n${item.str}`;
      lastY = item.transform[5];
    }
    text += `${pageText}\n\n`;
    if (page.cleanup) page.cleanup();
  }
  return text;
}

/** Resolves with the document text, rejects when the file cannot be parsed. */
function pdfText(buffer) {
  return Promise.race([
    read(buffer),
    new Promise((_, reject) => { setTimeout(() => reject(new Error('PDF read timed out')), TIMEOUT_MS).unref(); })
  ]);
}

module.exports = { pdfText };
