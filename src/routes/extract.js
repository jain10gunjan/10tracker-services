const express = require('express');
const multer  = require('multer');
const path    = require('path');
const { extractTextFromPDF, cleanExtractedText } = require('../utils/pdfExtractor');
const { parseMCQsWithGPT }                       = require('../utils/mcqParser');

const router = express.Router();

// ── Multer config: memory storage, PDF only, max 50 MB ─────────────────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (path.extname(file.originalname).toLowerCase() !== '.pdf') {
      return cb(new Error('Only PDF files are allowed.'));
    }
    cb(null, true);
  },
});

/**
 * POST /api/extract
 *
 * Upload a PDF and receive extracted MCQs as JSON.
 *
 * Body (multipart/form-data):
 *   pdf          : PDF file (required)
 *   category     : string  (default "UPSC-PRELIMS")
 *   chapter      : string  (default "general")
 *   subject      : string  (default "history")
 *   id_prefix    : string  (default "CLP_UPSC")
 *   start_number : number  (default 1)
 *   default_topic: string  (default = chapter value)
 *   raw          : "true"  to include raw extracted text in response
 */
router.post('/extract', upload.single('pdf'), async (req, res) => {
  try {
    // ── Validate ──────────────────────────────────────────────────────────
    if (!req.file) {
      return res.status(400).json({
        success: false,
        error: 'No PDF file uploaded. Use field name "pdf".',
      });
    }

    // ── Parse options from request body ──────────────────────────────────
    const category     = (req.body.category      || 'UPSC-PRELIMS').trim().toUpperCase();
    const chapter      = (req.body.chapter       || 'general').trim().toLowerCase();
    const subject      = (req.body.subject       || 'history').trim().toLowerCase();
    const idPrefix     = (req.body.id_prefix     || 'CLP_UPSC').trim();
    const startNumber  = parseInt(req.body.start_number || '1', 10) || 1;
    const defaultTopic = (req.body.default_topic || chapter).trim().toLowerCase();
    const returnRaw    = req.body.raw === 'true';

    console.log(`\n📄 Processing: ${req.file.originalname}`);
    console.log(`   Category:     ${category}`);
    console.log(`   Chapter:      ${chapter}`);
    console.log(`   Subject:      ${subject}`);
    console.log(`   ID prefix:    ${idPrefix}`);
    console.log(`   Start number: ${startNumber}`);
    console.log(`   File size:    ${(req.file.size / 1024).toFixed(1)} KB`);

    // ── Step 1: Extract text from PDF ────────────────────────────────────
    console.log('\n🔍 Step 1: Extracting text from PDF...');
    const rawText     = await extractTextFromPDF(req.file.buffer);
    const cleanedText = cleanExtractedText(rawText);
    console.log(`   Extracted ${cleanedText.length} characters.`);

    if (cleanedText.length < 100) {
      return res.status(422).json({
        success: false,
        error:
          'PDF appears to be empty or text could not be extracted. ' +
          'Scanned / image-based PDFs are not supported.',
      });
    }

    // ── Step 2: Parse MCQs using GPT ─────────────────────────────────────
    console.log('\n🤖 Step 2: Parsing MCQs with GPT-4o-mini...');

    const mcqs = await parseMCQsWithGPT(cleanedText, {
      idPrefix,
      startNumber,
      subject,
      chapter,
      category,
      defaultTopic,
    });

    console.log(`\n✅ Extracted ${mcqs.length} MCQs successfully.\n`);

    // ── Response ──────────────────────────────────────────────────────────
    const response = {
      success: true,
      meta: {
        filename:     req.file.originalname,
        category,
        chapter,
        subject,
        id_prefix:    idPrefix,
        start_number: startNumber,
        total_mcqs:   mcqs.length,
        extracted_at: new Date().toISOString(),
      },
      data: mcqs,
    };

    if (returnRaw) {
      response.raw_text = cleanedText;
    }

    return res.status(200).json(response);

  } catch (err) {
    console.error('❌ Extraction error:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/health
 */
router.get('/health', (req, res) => {
  res.json({
    success:   true,
    status:    'ok',
    service:   'PDF MCQ Extractor',
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;