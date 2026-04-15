const fs = require('fs');
const path = require('path');
const os = require('os');

// ─────────────────────────────────────────────────────────────────
// PDF EXTRACTOR — Cross-platform (Windows + Linux/Mac)
//
// Strategy:
//   1. Try pdftotext -layout (Linux/Mac only — best for 3-column PDFs)
//   2. Fall back to pdf-parse (works everywhere — Windows compatible)
//
// The 3-column layout problem (statements I/II/III getting cut):
//   pdf-parse merges columns left-to-right, so statement text gets
//   interleaved with adjacent column content.
//   We fix this in the PROMPT — GPT is instructed to reconstruct
//   any statements that appear incomplete using its subject knowledge.
// ─────────────────────────────────────────────────────────────────

/**
 * Extract raw text from a PDF buffer or file path.
 * Automatically uses the best available extractor for the platform.
 *
 * @param {Buffer|string} input - PDF buffer or absolute file path
 * @returns {Promise<string>} Extracted text
 */
async function extractTextFromPDF(input) {
  let buffer;
  let filePath = null;

  if (typeof input === 'string') {
    filePath = input;
    buffer = fs.readFileSync(input);
  } else {
    buffer = input;
  }

  // Try pdftotext first (Linux/Mac — handles 3-column layout perfectly)
  if (process.platform !== 'win32') {
    try {
      const text = await extractWithPdftotext(buffer, filePath);
      if (text && text.trim().length > 100) {
        console.log('   Extractor: pdftotext -layout');
        return text;
      }
    } catch (e) {
      // pdftotext not available — fall through to pdf-parse
    }
  }

  // Fallback: pdf-parse (Windows + universal fallback)
  console.log('   Extractor: pdf-parse (Windows mode)');
  return extractWithPdfParse(buffer);
}

/**
 * Extract using pdftotext -layout (Linux/Mac only).
 * Preserves column order — fixes multi-statement question corruption.
 */
async function extractWithPdftotext(buffer, existingPath) {
  const { execSync } = require('child_process');

  let tempFile = null;
  let fileToUse = existingPath;

  if (!existingPath) {
    tempFile = path.join(os.tmpdir(), `pdf_extract_${Date.now()}.pdf`);
    fs.writeFileSync(tempFile, buffer);
    fileToUse = tempFile;
  }

  try {
    const text = execSync(
      `pdftotext -layout -enc UTF-8 "${fileToUse}" -`,
      { maxBuffer: 50 * 1024 * 1024 }
    ).toString('utf8');
    return text;
  } finally {
    if (tempFile && fs.existsSync(tempFile)) {
      fs.unlinkSync(tempFile);
    }
  }
}

/**
 * Extract using pdf-parse (cross-platform).
 * Works on Windows. Has column-merge issue for 3-column PDFs,
 * but GPT prompt handles reconstruction of incomplete statements.
 */
async function extractWithPdfParse(buffer) {
  const pdfParse = require('pdf-parse');
  const data = await pdfParse(buffer, { max: 0 });
  return data.text;
}

/**
 * Clean extracted PDF text.
 * Works for both pdftotext and pdf-parse output.
 *
 * @param {string} text
 * @returns {string}
 */
function cleanExtractedText(text) {
  return text
    // Normalize line endings (Windows CRLF → LF)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')

    // Remove form-feed / page break characters
    .replace(/\f/g, '\n\n')

    // Remove full-line headers/footers only (never partial content lines)
    .replace(/^[ \t]*SELF[ \t]+STUDY[ \t]+GUIDE[ \t]+BITSAT[ \t]*$/gim, '')
    .replace(/^[ \t]*BITSAT[ \t]+SELF[ \t]+STUDY[ \t]+GUIDE[ \t]*$/gim, '')
    .replace(/^[ \t]*Objective[ \t]+GENERAL[ \t]+STUDIES.*$/gim, '')
    .replace(/^[ \t]*INDIAN[ \t]+HISTORY[ \t]*$/gim, '')

    // Remove decorative separator lines
    .replace(/^[ \t]*[-=_]{4,}[ \t]*$/gm, '')

    // Collapse 3+ blank lines to 2
    .replace(/\n{3,}/g, '\n\n')

    .trim();
}

module.exports = { extractTextFromPDF, cleanExtractedText };