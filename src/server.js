/**
 * MCQ Extractor v6 — server.js
 *
 * Key changes from v5:
 *  - ALL questions (PYQ + Non-PYQ) are rewritten plagiarism-free
 *  - PYQ year field → "similar question asked in {exam} {year}"
 *  - Options always kept exactly as printed (no rewrite)
 *  - Solutions are AI-generated fresh HTML explanations (why correct answer is right)
 *  - Image questions: question text preserved + image note appended
 *  - Chunk size reduced to 10 for token safety
 *  - Model: gpt-4o-mini
 *  - Difficulty auto-detected by AI
 *  - Full rewrite from scratch (Express + multer + SSE architecture retained)
 */

import express from "express";
import multer  from "multer";
import fs      from "fs";
import path    from "path";
import { fileURLToPath } from "url";
import OpenAI, { toFile } from "openai";
import "dotenv/config";

import { corsMiddleware, CORS_ERROR } from "../middleware/corsOptions.js";
import checkOrigin from "../middleware/checkOrigin.js";
import verifySecret from "../middleware/verifySecret.js";

// ─────────────────────────────────────────────────────────────────────────────
// Bootstrap
// ─────────────────────────────────────────────────────────────────────────────

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app       = express();
const upload    = multer({ dest: "uploads/", limits: { fileSize: 50 * 1024 * 1024 } });
const apiKey    = process.env.OPENAI_API_KEY;
const openai    = new OpenAI({ apiKey });

app.use(express.json());

// ── API security (order matters) ─────────────────────────────────────────────
// Layer 1: CORS — browser cross-origin whitelist (*.10tracker.com only)
app.use("/api", corsMiddleware);

// Layer 2: Origin / Referer — block non-browser clients spoofing without valid headers
app.use("/api", checkOrigin);

// Layer 3: Shared secret — only trusted callers (your Next.js app) may access /api
app.use("/api", verifySecret);

// CORS rejection → 403 JSON (cors package passes Error to next handler)
app.use((err, req, res, next) => {
  if (err?.message === CORS_ERROR) {
    return res.status(403).json({ error: "Forbidden: Invalid origin" });
  }
  return next(err);
});

const OUTPUT_DIR = path.join(__dirname, "output");
if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

const MODEL             = "gpt-4o-mini";
const MAX_OUTPUT_TOKENS = 16000;   // per chunk — 10 Qs with solutions fits easily
const CHUNK_SIZE        = 10;      // reduced from 20 for token safety + quality

// ─────────────────────────────────────────────────────────────────────────────
// Config builder
// ─────────────────────────────────────────────────────────────────────────────

function buildConfig(body = {}) {
  return {
    idPrefix:     body.id_prefix     || "MCQ",
    startNumber:  parseInt(body.start_number, 10) || 1,
    subject:      body.subject       || "General Studies",
    chapter:      body.chapter       || "",
    category:     body.category      || "PYQ",       // PYQ | Non-PYQ
    defaultTopic: body.default_topic || "general",
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// System prompt
// ─────────────────────────────────────────────────────────────────────────────

function makeSystem(cfg, startQ, endQ, chunkIdStart) {
  return `\
You are an expert MCQ extraction and content-generation engine for Indian competitive exams.
Extract ONLY questions numbered ${startQ} to ${endQ} from this PDF.
Return ONLY a valid JSON array. No markdown fences. No preamble. No trailing text.
Escape all double-quotes inside strings as \\".

══════════════════════════════════════════
BATCH CONFIG
══════════════════════════════════════════
ID_PREFIX     : ${cfg.idPrefix}
ID_START      : ${chunkIdStart}   ← _id counter for Q${startQ}
SUBJECT       : ${cfg.subject}
CHAPTER       : ${cfg.chapter}
CATEGORY      : ${cfg.category}
DEFAULT_TOPIC : ${cfg.defaultTopic}

══════════════════════════════════════════
OUTPUT SCHEMA  (exact field names required)
══════════════════════════════════════════
{
  "_id":            string,   // see RULE 1
  "subject":        string,   // always "${cfg.subject}"
  "topic":          string,   // see RULE 7
  "chapter":        string,   // always "${cfg.chapter}"
  "category":       string,   // always "${cfg.category}"
  "difficulty":     string,   // "easy" | "medium" | "hard" — see RULE 6
  "year":               string,   // see RULE 2
  "original_question":  string,   // see RULE 3 — exact PDF stem, never rewritten
  "question":           string,   // see RULE 3 — plagiarism-free rewrite
  "options_A":      string,   // exact text from PDF, never modified
  "options_B":      string,
  "options_C":      string,
  "options_D":      string,
  "correct_option": string,   // "A" | "B" | "C" | "D" — see RULE 4
  "solution":       string,   // HTML — see RULE 5
  "solutiontext":   null,
  "questionCode":   null,
  "questionImage":  null,
  "topicList":      [string], // single-element array of topic slug
  "topic_list":     [string], // identical to topicList
  "directionHTML":  string|null, // see RULE 7B
  "order_index":    null,
  "has_image":      boolean,
  "image_content":  null      // always null — see RULE 8
}

══════════════════════════════════════════
RULE 1 — _id
══════════════════════════════════════════
Format: {ID_PREFIX}_{zero-padded 3-digit number}
Start from ID_START for Q${startQ}, increment by 1 for each subsequent question.
Example: ID_PREFIX=CLP_UPSC, ID_START=36 → CLP_UPSC_036, CLP_UPSC_037 …

══════════════════════════════════════════
RULE 2 — year field
══════════════════════════════════════════
Step 1: Extract the original exam tag from the PDF (e.g. "IAS Pre 2019", "BPSC 2021").
Step 2:
  • If an exam tag is found  → year = "similar question asked in {exam tag}"
    Example: "similar question asked in IAS Pre 2019"
  • If no exam tag is found  → year = "generated by 10tracker"
This rule applies to BOTH PYQ and Non-PYQ categories.

══════════════════════════════════════════
RULE 3 — original_question vs question
══════════════════════════════════════════
A) original_question (PDF text — NEVER rewrite):
   • Copy the question stem EXACTLY as printed in the PDF.
   • Preserve wording, punctuation, line breaks as <br> where needed.
   • For match-the-following: stem only (table stays in directionHTML).

B) question (rewritten — plagiarism-free):
   • Rewrite the stem in completely fresh language.
   • Preserve ALL facts, dates, numbers, proper nouns, scientific values, units.
   • The concept, correct answer, and meaning must remain identical.
   • Do NOT copy original sentence structure or phrasing.

C) QUESTION TYPES — apply the correct format to BOTH fields where applicable:
   • original_question uses PDF wording; question uses rewritten wording.

D) QUESTION TYPES — apply the correct format after rewriting (question field):

   SIMPLE: plain rewritten stem.

   MULTI-STATEMENT:
   "Consider the following statements:<br>I. [rewritten statement]<br>II. [rewritten statement]<br>[rewritten closing question]"

   ASSERTION-REASON:
   "Assertion (A): [rewritten assertion]<br>Reason (R): [rewritten reason]<br>Codes:<br>(a) Both A and R are true and R is the correct explanation of A<br>(b) Both A and R are true but R is not the correct explanation of A<br>(c) A is true but R is false<br>(d) A is false but R is true"

   MATCH-THE-FOLLOWING:
   Stem sentence only (no table). Table goes in directionHTML (see RULE 7B).

E) IMAGE HANDLING:
   If the question has a diagram/figure/graph/image:
   • has_image = true
   • In original_question: note the image reference as in the PDF.
   • In question: full rewritten stem + append " [This question contains an image/diagram — refer to Q.{n} in the original PDF]"
   • image_content = null  (always)

F) COLUMN-CORRUPTION FIX:
   PDF may have multi-column layout. If statements are missing or numbering jumps,
   reconstruct ALL missing statements using subject knowledge.
   If reconstructed → year = "generated by 10tracker".

══════════════════════════════════════════
RULE 4 — correct_option
══════════════════════════════════════════
The answer key is printed at the bottom of each page as a grid:
  1. (a)  2. (c)  3. (d) …
OR in an [ANSWER KEY] block.
Map by ORIGINAL question serial number (NOT chunk-relative position).
This chunk covers Q${startQ}–Q${endQ}. Look for "${startQ}. (x)" through "${endQ}. (x)".
Mapping: (a)=A  (b)=B  (c)=C  (d)=D
If key is absent, determine correct answer from subject knowledge.

══════════════════════════════════════════
RULE 5 — solution (AI-generated, HTML only)
══════════════════════════════════════════
Generate a FRESH, plagiarism-free explanation. Do NOT copy from any source.
Allowed HTML tags ONLY: <b> <ul> <li> <br> <table> <thead> <tbody> <tr> <th> <td>
NO <p> tags anywhere.
MathJax: inline → \\( ... \\)  |  display → \\[ ... \\]
Chemical formulas: H<sub>2</sub>O  or  unicode H₂O

Structure (in order):
1. <b>Core fact</b>: one sentence stating why the correct answer is right.
2. <ul> with 3–5 <li> bullets: key supporting facts, dates, acts, events, names.
3. For multi-statement: evaluate EVERY statement explicitly (True / False + reason).
4. For assertion-reason: assess A and R separately, then explain the selected code.
5. For match: explain every pair (A–1, B–2 etc.).
Do NOT write "The correct answer is X" or "Option X is correct."

══════════════════════════════════════════
RULE 6 — difficulty (auto-detect)
══════════════════════════════════════════
easy   → single direct factual recall
medium → requires connecting 2–3 facts, cause-effect, or comparison
hard   → multi-statement, assertion-reason, chronology, matching, or calculation

══════════════════════════════════════════
RULE 7 — topic slug
══════════════════════════════════════════
Lowercase, hyphen-separated sub-topic (e.g. "muslim-league", "photosynthesis").
topicList and topic_list = identical single-element arrays containing this slug.
Use DEFAULT_TOPIC only when no specific sub-topic is identifiable.

══════════════════════════════════════════
RULE 7B — MATCH-THE-FOLLOWING — directionHTML
══════════════════════════════════════════
directionHTML must be a single-line JSON string (no newlines inside):
"<table border='1' cellpadding='6' cellspacing='0' style='border-collapse:collapse;width:100%'><thead><tr style='background:#f0f0f0'><th>List I</th><th>List II</th></tr></thead><tbody><tr><td>A. [item]</td><td>1. [item]</td></tr>...</tbody></table>"
If List II has extra items: add a row with an empty first <td>.
For ALL other question types: directionHTML = null.

══════════════════════════════════════════
RULE 8 — image_content
══════════════════════════════════════════
Always set image_content = null.
Image presence is captured via has_image (true/false) and the note in the question field.

══════════════════════════════════════════
OPTIONS — NEVER MODIFY
══════════════════════════════════════════
Copy options_A through options_D EXACTLY as they appear in the PDF.
Do NOT rewrite, reorder, or paraphrase options under any circumstances.
MathJax notation in options must be preserved as-is.

══════════════════════════════════════════
SKIP RULES
══════════════════════════════════════════
Skip: chapter/section titles, standalone page numbers, answer key grid lines,
pure prose paragraphs with no question stem and no options.
Extract EVERY numbered question that has 4 options (all types included).
Do NOT skip any question numbered ${startQ} to ${endQ}. If a question is ambiguous,
include it with best-effort extraction.

══════════════════════════════════════════
FINAL OUTPUT REMINDER
══════════════════════════════════════════
• Return a valid JSON array ONLY.
• No markdown fences. No text before or after the array.
• Escape all internal double-quotes as \\".
• Process questions in ascending order.
• Do not skip any question in the range ${startQ}–${endQ}.`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Utilities
// ─────────────────────────────────────────────────────────────────────────────

/** Send a Server-Sent Event */
function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** Parse model output to JSON array, stripping any accidental markdown fences */
function safeParseJSON(raw) {
  const cleaned = raw.trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) return parsed;
    throw new Error("Parsed value is not an array.");
  } catch {
    // Last resort: find first [...] block
    const match = cleaned.match(/\[[\s\S]*\]/);
    if (match) {
      const parsed = JSON.parse(match[0]);
      if (Array.isArray(parsed)) return parsed;
    }
    throw new Error("Model returned non-JSON or non-array output.");
  }
}

/** Compute chunk ID start given global config */
function chunkIdStart(cfg, chunkStartQ) {
  return cfg.startNumber + (chunkStartQ - 1);
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 1: Detect total question count (cheap single call)
// ─────────────────────────────────────────────────────────────────────────────

async function detectQuestionCount(fileId, log) {
  log("Detecting total question count…");
  try {
    const resp = await openai.responses.create({
      model:             MODEL,
      max_output_tokens: 100,
      input: [
        {
          role:    "system",
          content: "You are a PDF analyser. Reply with a single integer only: the highest question number found in this PDF. No other text whatsoever.",
        },
        {
          role:    "user",
          content: [
            { type: "input_file", file_id: fileId },
            { type: "input_text", text: "What is the highest question number in this PDF? Reply with ONLY the integer." },
          ],
        },
      ],
    });

    const n = parseInt(resp.output_text.trim(), 10);
    if (!isNaN(n) && n > 0) {
      log(`✓ Detected ${n} questions`);
      return n;
    }
    throw new Error(`Non-integer response: "${resp.output_text.trim()}"`);
  } catch (e) {
    log(`⚠ Count detection failed (${e.message}) — defaulting to 50`);
    return 50;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 2: Extract one chunk
// ─────────────────────────────────────────────────────────────────────────────

async function extractChunk(fileId, startQ, endQ, cfg, log) {
  log(`  Extracting Q${startQ}–Q${endQ}…`);

  const idStart = chunkIdStart(cfg, startQ);

  const resp = await openai.responses.create({
    model:             MODEL,
    max_output_tokens: MAX_OUTPUT_TOKENS,
    input: [
      {
        role:    "system",
        content: makeSystem(cfg, startQ, endQ, idStart),
      },
      {
        role:    "user",
        content: [
          { type: "input_file", file_id: fileId },
          {
            type: "input_text",
            text: `Extract questions ${startQ} to ${endQ} from this PDF. Return a JSON array following the schema and all rules in the system prompt. Do not skip any question in this range.`,
          },
        ],
      },
    ],
  });

  const mcqs = safeParseJSON(resp.output_text);
  log(`  ✓ Got ${mcqs.length} MCQs (Q${startQ}–Q${endQ})`);
  return { mcqs, usage: resp.usage || {} };
}

// ─────────────────────────────────────────────────────────────────────────────
// Core pipeline
// ─────────────────────────────────────────────────────────────────────────────

async function runExtractionPipeline(filePath, filename, cfg, log, onChunk) {
  // 1. Upload PDF once
  log(`Uploading "${filename}" to OpenAI Files API…`);
  const uploaded = await openai.files.create({
    file:    await toFile(fs.createReadStream(filePath), filename, { type: "application/pdf" }),
    purpose: "user_data",
  });
  const fileId = uploaded.id;
  log(`✓ Uploaded — file_id: ${fileId}`);

  let allMcqs  = [];
  let totalIn  = 0;
  let totalOut = 0;

  try {
    // 2. Detect total question count
    const totalQ = await detectQuestionCount(fileId, log);

    // 3. Build chunk ranges
    const chunks = [];
    for (let s = 1; s <= totalQ; s += CHUNK_SIZE) {
      chunks.push([s, Math.min(s + CHUNK_SIZE - 1, totalQ)]);
    }
    log(`Processing ${chunks.length} chunk(s) of ≤${CHUNK_SIZE} questions each…`);

    // 4. Extract each chunk
    for (const [start, end] of chunks) {
      try {
        const { mcqs, usage } = await extractChunk(fileId, start, end, cfg, log);
        allMcqs.push(...mcqs);
        totalIn  += usage.input_tokens  || 0;
        totalOut += usage.output_tokens || 0;
        if (onChunk && mcqs.length) {
          onChunk(mcqs, start, end, allMcqs.length);
        }
      } catch (e) {
        log(`⚠ Chunk Q${start}–Q${end} failed: ${e.message} — skipping this chunk`);
      }
    }

    log(`✓ Extraction complete — ${allMcqs.length} MCQs total`);

  } finally {
    // 5. Always delete the uploaded file
    try {
      await openai.files.del(fileId);
      log(`✓ Deleted file_id: ${fileId} from OpenAI`);
    } catch (e) {
      log(`⚠ File deletion failed: ${e.message}`);
    }
  }

  return {
    mcqs:  allMcqs,
    usage: { input_tokens: totalIn, output_tokens: totalOut },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Stat helpers
// ─────────────────────────────────────────────────────────────────────────────

function computeStats(mcqs) {
  const byDifficulty = { easy: 0, medium: 0, hard: 0 };
  const byType       = { simple: 0, match_list: 0, assertion_reason: 0, statement_based: 0 };

  for (const q of mcqs) {
    // Difficulty
    const d = q.difficulty?.toLowerCase();
    if (d in byDifficulty) byDifficulty[d]++;

    // Type
    if (q.directionHTML)                                        byType.match_list++;
    else if (q.question?.includes("Assertion (A):"))            byType.assertion_reason++;
    else if (q.question?.includes("Consider the following"))    byType.statement_based++;
    else                                                        byType.simple++;
  }

  return {
    with_images: mcqs.filter(q => q.has_image).length,
    by_difficulty: byDifficulty,
    by_type:       byType,
    by_subject:    mcqs.reduce((acc, q) => {
      const k = q.subject || "Other";
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {}),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/extract
//
// Multipart form fields:
//   pdf           (file, required)
//   id_prefix     (string,  default: "MCQ")
//   start_number  (integer, default: 1)
//   subject       (string,  default: "General Studies")
//   chapter       (string,  default: "")
//   category      ("PYQ" | "Non-PYQ", default: "PYQ")
//   default_topic (string,  default: "general")
// ─────────────────────────────────────────────────────────────────────────────

app.post("/api/extract", upload.single("pdf"), async (req, res) => {
  // SSE headers
  res.setHeader("Content-Type",  "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection",    "keep-alive");
  res.flushHeaders();

  const filePath = req.file?.path;

  try {
    // Validation
    if (!req.file)                         throw new Error("No PDF file uploaded.");
    if (!apiKey)                           throw new Error("OPENAI_API_KEY is not set in environment.");
    if (req.file.size > 50 * 1024 * 1024) throw new Error("PDF exceeds the 50 MB size limit.");

    const cfg = buildConfig(req.body);

    sse(res, "status", { message: `Received: ${req.file.originalname} — ${(req.file.size / 1024).toFixed(0)} KB` });
    sse(res, "status", { message: `Config → id_prefix: ${cfg.idPrefix} | subject: ${cfg.subject} | category: ${cfg.category} | chapter: ${cfg.chapter || "(none)"}` });

    // Run pipeline — stream each chunk to the client immediately
    const { mcqs, usage } = await runExtractionPipeline(
      filePath,
      req.file.originalname,
      cfg,
      (msg) => sse(res, "status", { message: msg }),
      (chunkMcqs, start, end, totalSoFar) => {
        sse(res, "chunk", {
          mcqs:       chunkMcqs,
          range:      { start, end },
          total_so_far: totalSoFar,
        });
      },
    );

    // Cost estimate (gpt-4o-mini pricing: $0.15/1M input, $0.60/1M output)
    const inTok  = usage.input_tokens  || 0;
    const outTok = usage.output_tokens || 0;
    const costUSD = (inTok / 1e6) * 0.15 + (outTok / 1e6) * 0.60;
    const costINR = costUSD * 84;

    const stats = computeStats(mcqs);

    // Save output JSON
    const safeName   = req.file.originalname.replace(/\.pdf$/i, "").replace(/[^a-z0-9_-]/gi, "_");
    const outputId   = `${safeName}_${Date.now()}`;
    const outputPath = path.join(OUTPUT_DIR, `${outputId}.json`);

    const outputDoc = {
      meta: {
        source_pdf:    req.file.originalname,
        extracted_at:  new Date().toISOString(),
        model:         MODEL,
        chunk_size:    CHUNK_SIZE,
        config:        cfg,
        total_mcqs:    mcqs.length,
        ...stats,
        tokens: { input: inTok, output: outTok },
        cost:   { usd: +costUSD.toFixed(6), inr: +costINR.toFixed(4) },
      },
      mcqs,
    };

    // Final SSE event first (UI already has MCQs from chunk events)
    sse(res, "done", {
      ...outputDoc.meta,
      total_mcqs: mcqs.length,
      outputId,
      downloadUrl: `/api/download/${outputId}`,
    });

    // Save to disk in background — do not block the client
    fs.promises.writeFile(outputPath, JSON.stringify(outputDoc, null, 2), "utf-8")
      .then(() => {
        console.log(`\n✅  Saved → ${outputPath}`);
        console.log(`    MCQs  : ${mcqs.length}`);
        console.log(`    Tokens: ${inTok} in / ${outTok} out`);
        console.log(`    Cost  : $${costUSD.toFixed(6)}  (₹${costINR.toFixed(4)})\n`);
      })
      .catch((err) => console.error("Background save failed:", err.message));

  } catch (err) {
    console.error("[/api/extract] Error:", err.message);
    sse(res, "error", { message: err.message });
  } finally {
    // Clean up temp upload
    if (filePath) fs.unlink(filePath, () => {});
    res.end();
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/download/:id  — download a previously generated JSON file
// ─────────────────────────────────────────────────────────────────────────────

app.get("/api/download/:id", (req, res) => {
  // Sanitise ID to prevent path traversal
  const id   = path.basename(req.params.id).replace(/[^a-z0-9_-]/gi, "");
  const file = path.join(OUTPUT_DIR, `${id}.json`);

  if (!fs.existsSync(file)) {
    return res.status(404).json({ error: "Output file not found." });
  }

  res.setHeader("Content-Disposition", `attachment; filename="${id}.json"`);
  res.setHeader("Content-Type", "application/json");
  fs.createReadStream(file).pipe(res);
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/outputs  — list all previously generated output files
// ─────────────────────────────────────────────────────────────────────────────

app.get("/api/outputs", (_, res) => {
  try {
    const files = fs.readdirSync(OUTPUT_DIR)
      .filter(f => f.endsWith(".json"))
      .map(f => {
        const fp   = path.join(OUTPUT_DIR, f);
        const stat = fs.statSync(fp);
        let   meta = {};
        try { meta = JSON.parse(fs.readFileSync(fp, "utf-8")).meta || {}; } catch { /* skip */ }
        return {
          id:          f.replace(".json", ""),
          filename:    f,
          size_kb:     +(stat.size / 1024).toFixed(1),
          created_at:  stat.birthtime,
          downloadUrl: `/api/download/${f.replace(".json", "")}`,
          ...meta,
        };
      })
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    res.json({ count: files.length, output_dir: OUTPUT_DIR, files });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/health
// ─────────────────────────────────────────────────────────────────────────────

app.get("/api/health", (_, res) => {
  res.json({
    ok:         true,
    model:      MODEL,
    chunk_size: CHUNK_SIZE,
    output_dir: OUTPUT_DIR,
    api_key_set: !!apiKey,
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Start server
// ─────────────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`\n✅  MCQ Extractor API → http://localhost:${PORT}`);
  console.log(`    Mode       : API only (frontend served separately at 10tracker.com)`);
  console.log(`    Security   : CORS + Origin/Referer + x-internal-secret`);
  console.log(`    Model      : ${MODEL}`);
  console.log(`    Chunk size : ${CHUNK_SIZE} questions per chunk`);
  console.log(`    Output dir : ${OUTPUT_DIR}`);
  console.log(`\n    Endpoints (all require x-internal-secret + 10tracker origin):`);
  console.log(`    POST /api/extract       multipart/form-data`);
  console.log(`    GET  /api/download/:id  download a JSON output`);
  console.log(`    GET  /api/outputs       list all output files`);
  console.log(`    GET  /api/health        health check\n`);
});