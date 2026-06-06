/**
 * MCQ Extractor v6 — App.jsx
 * Full rewrite: card view, drawer editor, MathJax, react-hot-toast
 */

import { useState, useRef, useCallback, useEffect, useLayoutEffect } from "react";
import toast, { Toaster } from "react-hot-toast";

/* ─── MathJax CDN loader ─────────────────────────────────────────────────── */
function useMathJax() {
  useEffect(() => {
    if (window.MathJax) return;
    window.MathJax = {
      tex: { inlineMath: [["\\(", "\\)"], ["$", "$"]], displayMath: [["\\[", "\\]"], ["$$", "$$"]] },
      svg: { fontCache: "global" },
      startup: { typeset: false },
    };
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/mathjax@3/es5/tex-svg.js";
    s.async = true;
    document.head.appendChild(s);
  }, []);
}

function typesetMath() {
  if (window.MathJax?.typesetPromise) window.MathJax.typesetPromise().catch(() => {});
}

/* ─── Constants ──────────────────────────────────────────────────────────── */
/** In dev, Vite proxies /api → localhost:3001. In production, set same origin or VITE_API_BASE. */
const API_BASE = import.meta.env.VITE_API_BASE ?? "";

/* ─── MCQ / SSE helpers ──────────────────────────────────────────────────── */
function normalizeMcq(q, i = 0) {
  if (!q || typeof q !== "object") return null;
  const pick = (...keys) => {
    for (const k of keys) if (q[k] != null && String(q[k]).trim() !== "") return String(q[k]);
    return "";
  };
  const opts = q.options && typeof q.options === "object" ? q.options : null;
  const opt = (letter) => {
    const lo = letter.toLowerCase();
    if (opts?.[letter] != null && String(opts[letter]).trim()) return String(opts[letter]);
    if (opts?.[lo] != null && String(opts[lo]).trim()) return String(opts[lo]);
    return "";
  };
  return {
    ...q,
    _id: pick("_id", "id") || `MCQ_${String(i + 1).padStart(3, "0")}`,
    question: pick("question", "question_text", "stem"),
    original_question: pick("original_question", "originalQuestion", "extracted_question", "source_question"),
    options_A: pick("options_A", "optionA", "option_a") || opt("A"),
    options_B: pick("options_B", "optionB", "option_b") || opt("B"),
    options_C: pick("options_C", "optionC", "option_c") || opt("C"),
    options_D: pick("options_D", "optionD", "option_d") || opt("D"),
    correct_option: (pick("correct_option", "correctOption", "answer") || "A").toUpperCase().charAt(0),
  };
}

function normalizeMcqList(list) {
  if (!Array.isArray(list)) return [];
  return list.map((q, i) => normalizeMcq(q, i)).filter(Boolean);
}

function mergeMcqLists(existing, incoming) {
  const map = new Map();
  for (const q of existing) map.set(q._id, q);
  for (const raw of incoming) {
    const n = normalizeMcq(raw, map.size);
    if (n) map.set(n._id, n);
  }
  return [...map.values()];
}

function stripHtml(text) {
  return (text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function parseExtractPayload(data) {
  if (!data) return { mcqs: [], meta: null };
  if (Array.isArray(data)) return { mcqs: normalizeMcqList(data), meta: null };
  const raw =
    data.mcqs ?? data.data ?? data.questions ?? data.items ?? [];
  const mcqs = normalizeMcqList(Array.isArray(raw) ? raw : []);
  const meta = data.meta ?? (mcqs.length ? { ...data, mcqs: undefined } : null);
  return { mcqs, meta };
}

function processSseEvent(raw, onEvent) {
  if (!raw.trim()) return;
  const lines = raw.split("\n");
  const eventLine = lines.find(l => l.startsWith("event:"));
  if (!eventLine) return;
  const event = eventLine.slice(6).trim();
  const jsonStr = lines
    .filter(l => l.startsWith("data:"))
    .map(l => l.replace(/^data:\s?/, ""))
    .join("");
  if (!jsonStr) return;
  try {
    onEvent(event, JSON.parse(jsonStr));
  } catch (err) {
    console.warn("SSE JSON parse failed:", err.message);
  }
}

function drainSseBuffer(buf, onEvent) {
  const parts = buf.split("\n\n");
  const tail = parts.pop() ?? "";
  for (const raw of parts) processSseEvent(raw, onEvent);
  return tail;
}

/* ─── Tiny components ────────────────────────────────────────────────────── */
const Spinner = ({ size = 14 }) => (
  <div className="spinner" style={{ width: size, height: size }} />
);

function Chip({ label, active }) {
  return <span className={active ? "chip chip-active" : "chip"}>{label}</span>;
}

function IconBtn({ label, onClick, danger }) {
  return (
    <button type="button" onClick={onClick} title={label} className={danger ? "btn-ghost-danger" : "btn-ghost"}>
      {label}
    </button>
  );
}

/* ─── MathJax-aware HTML renderer ───────────────────────────────────────── */
function HtmlRender({ html, className, style }) {
  const ref = useRef();
  useLayoutEffect(() => {
    if (ref.current) typesetMath();
  }, [html]);
  return <div ref={ref} className={className} style={style} dangerouslySetInnerHTML={{ __html: html || "" }} />;
}

/* ─── Question text (handles [IMAGE] markers) ────────────────────────────── */
function QText({ text, style }) {
  if (!text) return null;
  const hasHtml = /<[a-z][\s\S]*>/i.test(text);
  if (hasHtml && !text.includes("[IMAGE]") && !text.includes("[This question contains")) {
    return <span style={style} dangerouslySetInnerHTML={{ __html: text }} />;
  }
  if (!text.includes("[IMAGE]") && !text.includes("[This question contains")) {
    return <span style={style}>{text}</span>;
  }
  // Split on image markers and render them visually
  const parts = text.split(/(\[This question contains[^\]]+\])/g);
  return (
    <span style={style}>
      {parts.map((p, i) =>
        p.startsWith("[This question contains") ? (
          <span key={i} className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] text-warn bg-warn/10 border border-warn/20 align-middle mx-1">
            Image · {p.replace(/^\[/, "").replace(/\]$/, "")}
          </span>
        ) : <span key={i}>{p}</span>
      )}
    </span>
  );
}

/* ─── Upload + Extract panel ─────────────────────────────────────────────── */
function ExtractPanel({ onDone, onChunk, onStart, onFinish }) {
  const [file, setFile]       = useState(null);
  const [drag, setDrag]       = useState(false);
  const [logs, setLogs]       = useState([]);
  const [running, setRunning] = useState(false);
  const [settings, setSettings] = useState({
    id_prefix: "MCQ", start_number: 1,
    subject: "General Studies", chapter: "",
    category: "PYQ", default_topic: "general",
  });
  const inputRef = useRef();
  const logsRef  = useRef();

  useEffect(() => { if (logsRef.current) logsRef.current.scrollTop = logsRef.current.scrollHeight; }, [logs]);

  const onDrop = useCallback(e => {
    e.preventDefault(); setDrag(false);
    const f = e.dataTransfer.files[0];
    if (f?.type === "application/pdf") { setFile(f); setLogs([]); }
  }, []);

  const extract = async () => {
    if (!file || running) return;
    setRunning(true); setLogs([]);
    onStart?.();
    const form = new FormData();
    form.append("pdf", file);
    Object.entries(settings).forEach(([k, v]) => form.append(k, String(v)));

    const tid = toast.loading("Extracting MCQs…");
    let finished = false;
    let downloadRef = null;

    const handleEvent = (event, data) => {
      if (event === "status") {
        setLogs(p => [...p, { msg: data.message, ok: data.message.startsWith("✓") }]);
      } else if (event === "chunk") {
        const { mcqs: chunk } = parseExtractPayload(data);
        if (chunk.length) onChunk?.(chunk, data.total_so_far);
      } else if (event === "error") {
        toast.error(data.message, { id: tid });
        setRunning(false);
        throw new Error(data.message);
      } else if (event === "done") {
        const { mcqs } = parseExtractPayload(data);
        finished = true;
        setRunning(false);
        if (mcqs.length > 0) {
          toast.success(`${data.total_mcqs ?? mcqs.length} MCQs extracted!`, { id: tid });
          onDone({ ...data, mcqs });
        } else if (data.total_mcqs > 0) {
          toast.success(`${data.total_mcqs} MCQs extracted!`, { id: tid });
          onDone(data);
        } else if (data.downloadUrl || data.outputId) {
          downloadRef = data;
        } else {
          toast.error("Extraction finished but no MCQs were returned.", { id: tid });
        }
      }
    };

    try {
      const r = await fetch(`${API_BASE}/api/extract`, { method: "POST", body: form });
      if (!r.ok) throw new Error(`Server error (${r.status})`);
      if (!r.body) throw new Error("No response stream from server");

      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";

      while (true) {
        const { done, value } = await reader.read();
        if (value) buf += dec.decode(value, { stream: true });
        buf = drainSseBuffer(buf, handleEvent);
        if (done) break;
      }

      // Final chunk may lack trailing blank line
      if (buf.trim()) processSseEvent(buf, handleEvent);

      if (!finished && downloadRef) {
        const url = downloadRef.downloadUrl || `/api/download/${downloadRef.outputId}`;
        const dl = await fetch(`${API_BASE}${url}`);
        if (!dl.ok) throw new Error(`Failed to load results (${dl.status})`);
        const doc = await dl.json();
        const { mcqs, meta } = parseExtractPayload(doc);
        if (!mcqs.length) throw new Error("Downloaded file contains no MCQs");
        finished = true;
        toast.success(`${mcqs.length} MCQs extracted!`, { id: tid });
        setRunning(false);
        onDone({ ...(meta || downloadRef), mcqs });
      }

      if (!finished) {
        toast.error("Stream ended before results were received. Check server logs.", { id: tid });
        setRunning(false);
      }
    } catch (e) {
      if (e.message !== "Abort") {
        toast.error(e.message, { id: tid });
      }
      setRunning(false);
    } finally {
      onFinish?.();
    }
  };

  return (
    <div className="w-full max-w-md mx-auto px-5 py-6">
      <div
        onDragOver={e => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        onClick={() => !running && inputRef.current.click()}
        className={`dropzone mb-5 ${running ? "opacity-50 cursor-not-allowed" : ""} ${
          drag ? "dropzone-active" : file ? "dropzone-ready" : ""
        }`}
      >
        <input ref={inputRef} type="file" accept=".pdf" hidden onChange={e => e.target.files[0] && (setFile(e.target.files[0]), setLogs([]))} />
        {file ? (
          <>
            <p className="text-sm font-semibold text-fg mb-1">{file.name}</p>
            <p className="text-xs text-subtle">{(file.size / 1024).toFixed(0)} KB</p>
          </>
        ) : (
          <>
            <p className="text-sm font-medium text-fg mb-1">Drop your PDF</p>
            <p className="text-xs text-subtle">or click to browse · 50 MB max</p>
          </>
        )}
      </div>

      <details className="panel mb-5 group">
        <summary className="px-4 py-3 cursor-pointer flex justify-between items-center text-xs text-muted list-none">
          <span className="font-medium">Settings</span>
          <span className="text-subtle">{settings.category} · {settings.subject}</span>
        </summary>
        <div className="px-4 pb-4 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-[var(--color-border)]">
          {[
            { key: "subject", label: "Subject", placeholder: "General Studies" },
            { key: "chapter", label: "Chapter", placeholder: "Modern India" },
            { key: "category", label: "Category", placeholder: "PYQ or Non-PYQ" },
            { key: "default_topic", label: "Default topic", placeholder: "modern-india" },
            { key: "id_prefix", label: "ID prefix", placeholder: "MCQ" },
            { key: "start_number", label: "Start number", placeholder: "1", type: "number" },
          ].map(({ key, label, placeholder, type }) => (
            <label key={key} className="flex flex-col gap-1.5">
              <span className="label-caps">{label}</span>
              <input
                value={settings[key]}
                type={type || "text"}
                placeholder={placeholder}
                onChange={e => setSettings(s => ({
                  ...s,
                  [key]: type === "number" ? (e.target.value === "" ? "" : Number(e.target.value)) : e.target.value,
                }))}
              />
            </label>
          ))}
        </div>
      </details>

      <button type="button" onClick={extract} disabled={!file || running} className="btn-primary mb-4">
        {running ? <><Spinner /> Extracting…</> : "Extract questions"}
      </button>

      {logs.length > 0 && (
        <div ref={logsRef} className="panel-inset px-4 py-3 max-h-36 overflow-y-auto text-xs text-muted space-y-1.5 font-mono">
          {logs.map((l, i) => (
            <div key={i} className={`flex gap-2 ${l.ok ? "text-success" : ""}`} style={{ animation: "fade-up 0.2s ease" }}>
              <span className="text-subtle shrink-0">·</span>
              <span>{l.msg}</span>
            </div>
          ))}
          {running && (
            <div className="flex gap-2 text-subtle">
              <Spinner size={10} />
              <span>Processing…</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ─── Edit Drawer ─────────────────────────────────────────────────────────── */
function EditDrawer({ question, onSave, onClose }) {
  const [form, setForm] = useState(() => JSON.parse(JSON.stringify(question)));

  const set = (key, val) => setForm(f => ({ ...f, [key]: val }));

  const handleSave = () => {
    onSave(form);
    toast.success("Question updated");
    onClose();
  };

  const Field = ({ label, fieldKey, multiline, rows = 3 }) => (
    <label className="flex flex-col gap-1.5">
      <span className="label-caps">{label}</span>
      {multiline
        ? <textarea rows={rows} value={form[fieldKey] || ""} onChange={e => set(fieldKey, e.target.value)} className="resize-y leading-relaxed" />
        : <input value={form[fieldKey] || ""} onChange={e => set(fieldKey, e.target.value)} />}
    </label>
  );

  return (
    <>
      <div onClick={onClose} className="fixed inset-0 z-[99] bg-black/60 backdrop-blur-sm" style={{ animation: "overlay-in 0.2s ease" }} />
      <div
        className="fixed top-0 right-0 bottom-0 z-[100] w-full max-w-lg flex flex-col bg-surface border-l border-[var(--color-border)] shadow-2xl"
        style={{ animation: "drawer-in 0.25s ease" }}
      >
        <div className="shrink-0 px-5 py-4 border-b border-[var(--color-border)] flex justify-between items-center">
          <div>
            <h2 className="text-sm font-semibold text-fg">Edit question</h2>
            <p className="text-xs text-subtle mt-0.5 font-mono">{form._id}</p>
          </div>
          <button type="button" onClick={onClose} className="btn-ghost text-lg leading-none px-2">×</button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Subject" fieldKey="subject" />
            <Field label="Chapter" fieldKey="chapter" />
            <Field label="Topic" fieldKey="topic" />
            <Field label="Category" fieldKey="category" />
            <Field label="Year" fieldKey="year" />
            <label className="flex flex-col gap-1.5">
              <span className="label-caps">Difficulty</span>
              <select value={form.difficulty || "medium"} onChange={e => set("difficulty", e.target.value)}>
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </label>
          </div>
          <Field label="Original (PDF)" fieldKey="original_question" multiline rows={4} />
          <Field label="Rewritten" fieldKey="question" multiline rows={4} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Option A" fieldKey="options_A" multiline rows={2} />
            <Field label="Option B" fieldKey="options_B" multiline rows={2} />
            <Field label="Option C" fieldKey="options_C" multiline rows={2} />
            <Field label="Option D" fieldKey="options_D" multiline rows={2} />
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="label-caps">Correct option</span>
            <select value={form.correct_option || "A"} onChange={e => set("correct_option", e.target.value)}>
              {["A", "B", "C", "D"].map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
          <Field label="Solution" fieldKey="solution" multiline rows={6} />
          <Field label="Direction HTML" fieldKey="directionHTML" multiline rows={3} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="ID" fieldKey="_id" />
            <label className="flex flex-col gap-1.5">
              <span className="label-caps">Has image</span>
              <select value={form.has_image ? "true" : "false"} onChange={e => set("has_image", e.target.value === "true")}>
                <option value="false">No</option>
                <option value="true">Yes</option>
              </select>
            </label>
          </div>
        </div>

        <div className="shrink-0 px-5 py-4 border-t border-[var(--color-border)] flex gap-2">
          <button type="button" onClick={handleSave} className="btn-primary flex-1 !w-auto">Save</button>
          <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        </div>
      </div>
    </>
  );
}

/* ─── Question block (original + rewritten) ─────────────────────────────────── */
function QuestionBlock({ label, sublabel, text }) {
  if (!text) return null;
  return (
    <section className="panel-inset p-4 sm:p-5">
      <div className="flex items-baseline justify-between gap-2 mb-3">
        <span className="label-caps">{label}</span>
        {sublabel && <span className="text-[10px] text-subtle">{sublabel}</span>}
      </div>
      <div className="text-sm sm:text-[15px] font-medium leading-relaxed text-fg/95">
        <QText text={text} />
      </div>
    </section>
  );
}

/* ─── Question Card View ─────────────────────────────────────────────────── */
function QuestionCard({ question, index, total, onPrev, onNext, onEdit, onDelete }) {
  const cardRef = useRef();
  useLayoutEffect(() => { typesetMath(); }, [question]);

  const q = question;
  const options = [
    { key: "A", text: q.options_A },
    { key: "B", text: q.options_B },
    { key: "C", text: q.options_C },
    { key: "D", text: q.options_D },
  ].filter(o => o.text);

  const hasOriginal = Boolean(q.original_question?.trim());
  const correctKey = (q.correct_option || "A").toUpperCase().charAt(0);
  const metaLine = [q.subject, q.chapter, q.topic].filter(Boolean).join(" · ");

  return (
    <div ref={cardRef} className="flex flex-col h-full overflow-hidden" style={{ animation: "slide-in 0.3s ease" }}>
      <div className="shrink-0 px-4 sm:px-8 py-4 border-b border-[var(--color-border)] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-subtle font-mono mb-1">
            {String(index + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
            <span className="mx-2 text-subtle/50">·</span>
            {q._id}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base sm:text-lg font-semibold tracking-tight text-fg">Question</h2>
            <Chip label={q.difficulty || "medium"} />
            {q.category && <Chip label={q.category} />}
            {q.has_image && <Chip label="Image" />}
          </div>
          {metaLine && <p className="text-xs text-muted mt-1 truncate">{metaLine}</p>}
        </div>
        <div className="flex gap-1 shrink-0">
          <IconBtn label="Edit" onClick={onEdit} />
          <IconBtn label="Delete" onClick={onDelete} danger />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-8">
        <div className="max-w-2xl mx-auto space-y-6">
          {q.year && <p className="text-xs text-muted">{q.year}</p>}

          {q.directionHTML && (
            <div className="direction-table panel-inset overflow-hidden" dangerouslySetInnerHTML={{ __html: q.directionHTML }} />
          )}

          <div className="space-y-4">
            <QuestionBlock
              label="From PDF"
              sublabel={hasOriginal ? null : "Re-extract to capture"}
              text={hasOriginal ? q.original_question : "Original text not available."}
            />
            <QuestionBlock label="Rewritten" sublabel="For publication" text={q.question} />
          </div>

          <div>
            <p className="label-caps mb-3">Options</p>
            <div className="space-y-2">
              {options.map(({ key, text }) => {
                const isCorrect = key === correctKey;
                return (
                  <div key={key} className={isCorrect ? "option-row option-row-correct" : "option-row"}>
                    <span className={`w-7 h-7 shrink-0 flex items-center justify-center rounded-md text-xs font-semibold ${
                      isCorrect ? "bg-success/20 text-success" : "bg-white/[0.04] text-muted"
                    }`}>
                      {key}
                    </span>
                    <span className={`text-sm leading-relaxed flex-1 pt-0.5 ${isCorrect ? "text-fg" : "text-muted"}`}>
                      {text}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {q.solution ? (
            <section>
              <p className="label-caps mb-3">Solution</p>
              <div className="panel-inset p-4 sm:p-5">
                <HtmlRender html={q.solution} className="solution-render" />
              </div>
            </section>
          ) : (
            <p className="text-xs text-subtle text-center py-6">No solution</p>
          )}
        </div>
      </div>

      <div className="shrink-0 px-4 sm:px-8 py-3 border-t border-[var(--color-border)] flex items-center justify-between gap-3 bg-surface/50">
        <button type="button" onClick={onPrev} disabled={index === 0} className="btn-secondary">
          Previous
        </button>
        <div className="flex items-center gap-2 text-xs text-subtle font-mono">
          <input
            type="number"
            min={1}
            max={total}
            defaultValue={index + 1}
            key={index}
            onKeyDown={e => {
              if (e.key === "Enter") {
                const v = parseInt(e.target.value, 10);
                if (v >= 1 && v <= total) {
                  const diff = v - 1 - index;
                  if (diff > 0) for (let i = 0; i < diff; i++) onNext();
                  else for (let i = 0; i < -diff; i++) onPrev();
                }
              }
            }}
            className="!w-11 !py-1.5 !text-center !text-xs"
          />
          <span>/ {total}</span>
        </div>
        <button type="button" onClick={onNext} disabled={index === total - 1} className="btn-secondary">
          Next
        </button>
      </div>
    </div>
  );
}

/* ─── Questions Sidebar ───────────────────────────────────────────────────── */
function Sidebar({ mcqs, currentIndex, onSelect, meta, extracting }) {
  const [search, setSearch] = useState("");
  const filtered = mcqs.map((q, i) => ({ q, i })).filter(({ q }) => {
    if (!search) return true;
    const s = search.toLowerCase();
    return (
      q.question?.toLowerCase().includes(s) ||
      q.original_question?.toLowerCase().includes(s) ||
      q._id?.toLowerCase().includes(s) ||
      q.topic?.toLowerCase().includes(s)
    );
  });

  return (
    <div className="flex flex-col h-full overflow-hidden bg-surface">
      <div className="shrink-0 p-4 border-b border-[var(--color-border)]">
        {extracting && (
          <div className="flex items-center gap-2 mb-3 text-xs text-muted">
            <Spinner size={12} />
            <span>Extracting…</span>
          </div>
        )}
        <p className="text-2xl font-semibold tracking-tight text-fg tabular-nums mb-3">
          {meta?.total_mcqs || mcqs.length}
        </p>
        <div className="flex gap-4 text-[10px] text-subtle uppercase tracking-wider mb-4">
          <span>{meta?.with_images ?? 0} images</span>
          {meta?.cost && <span>${meta.cost.usd}</span>}
        </div>
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search…"
          className="!text-sm"
        />
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2">
        {filtered.map(({ q, i }) => {
          const active = i === currentIndex;
          return (
            <button
              key={q._id || i}
              type="button"
              onClick={() => onSelect(i)}
              className={`nav-item w-full text-left mb-0.5 ${active ? "nav-item-active" : "nav-item-idle"}`}
            >
              <span className="text-[10px] font-mono text-subtle block mb-1">
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className={`text-xs leading-snug line-clamp-2 block ${active ? "text-fg" : "text-muted"}`}>
                {stripHtml(q.question || q.original_question).substring(0, 90)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ─── Header ──────────────────────────────────────────────────────────────── */
function Header({ mcqs, meta, onReset, onLoadOutput, extracting }) {
  const fileRef = useRef();

  const copyJSON = () => {
    const output = { meta: meta || { total_mcqs: mcqs.length, generated_at: new Date().toISOString() }, mcqs };
    navigator.clipboard.writeText(JSON.stringify(output, null, 2));
    toast.success("Full JSON copied to clipboard");
  };

  const downloadJSON = () => {
    const output = { meta: meta || { total_mcqs: mcqs.length, generated_at: new Date().toISOString() }, mcqs };
    const blob = new Blob([JSON.stringify(output, null, 2)], { type: "application/json" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url; a.download = `mcqs_${Date.now()}.json`; a.click();
    URL.revokeObjectURL(url);
    toast.success("JSON downloaded");
  };

  const loadFile = e => {
    const f = e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const data = JSON.parse(ev.target.result);
        onLoadOutput(data);
        const { mcqs: loaded } = parseExtractPayload(data);
        toast.success(`Loaded ${loaded.length} MCQs`);
      } catch {
        toast.error("Invalid JSON file");
      }
    };
    reader.readAsText(f);
    e.target.value = "";
  };

  return (
    <header className="shrink-0 h-14 px-4 sm:px-6 flex items-center justify-between border-b border-[var(--color-border)] bg-surface/80 backdrop-blur-md">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-8 h-8 rounded-full bg-fg flex items-center justify-center shrink-0">
          <span className="text-bg text-xs font-bold">M</span>
        </div>
        <div className="min-w-0">
          <h1 className="text-sm font-semibold tracking-tight text-fg truncate">MCQ Extractor</h1>
          <p className="text-[11px] text-subtle truncate">
            {extracting ? "Extracting…" : "PDF → structured questions"}
          </p>
        </div>
      </div>

      <nav className="flex items-center gap-0.5 shrink-0">
        <input ref={fileRef} type="file" accept=".json" hidden onChange={loadFile} />
        <IconBtn label="Import" onClick={() => fileRef.current.click()} />
        {mcqs.length > 0 && (
          <>
            <IconBtn label="Copy" onClick={copyJSON} />
            <IconBtn label="Export" onClick={downloadJSON} />
            <IconBtn label="Reset" onClick={onReset} danger />
          </>
        )}
      </nav>
    </header>
  );
}

/* ─── Root App ────────────────────────────────────────────────────────────── */
export default function App() {
  useMathJax();

  const [mcqs,    setMcqs]    = useState([]);
  const [meta,    setMeta]    = useState(null);
  const [idx,     setIdx]     = useState(0);
  const [editing, setEditing] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [showUpload, setShowUpload] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    if (!mcqs.length) { if (idx !== 0) setIdx(0); return; }
    if (idx >= mcqs.length) setIdx(mcqs.length - 1);
  }, [mcqs.length, idx]);

  const handleChunk = chunk => {
    setMcqs(prev => mergeMcqLists(prev, chunk));
    setShowUpload(false);
    setSidebarOpen(false);
  };

  const handleExtractStart = () => {
    setExtracting(true);
    setMcqs([]);
    setMeta(null);
    setIdx(0);
    setShowUpload(true);
  };

  const handleDone = data => {
    const { mcqs: list, meta } = parseExtractPayload(data);
    setExtracting(false);
    setMcqs(prev => (list.length ? list : prev));
    setMeta(meta ?? (data.total_mcqs ? data : null));
    setShowUpload(false);
    const count = list.length || data.total_mcqs || 0;
    if (!count) toast.error("No MCQs found in extraction result");
  };

  const handleLoadOutput = data => {
    const { mcqs: list, meta } = parseExtractPayload(data);
    setMcqs(list);
    setMeta(meta);
    setIdx(0);
    setExtracting(false);
    setShowUpload(false);
  };

  const handleSave = updated => {
    setMcqs(prev => prev.map((q, i) => i === idx ? updated : q));
  };

  const handleDelete = () => {
    if (mcqs.length === 1) { setMcqs([]); setShowUpload(true); toast.success("Question removed"); return; }
    toast((t) => (
      <span className="text-xs flex items-center gap-2">
        Remove this question?
        <button
          type="button"
          onClick={() => {
            setMcqs(prev => prev.filter((_, i) => i !== idx));
            setIdx(prev => Math.min(prev, mcqs.length - 2));
            toast.dismiss(t.id);
            toast.success("Removed");
          }}
          className="px-2 py-1 rounded bg-danger/90 text-fg text-[11px] font-medium"
        >
          Yes
        </button>
        <button type="button" onClick={() => toast.dismiss(t.id)} className="btn-ghost !px-2 !py-1 text-[11px]">
          Cancel
        </button>
      </span>
    ), { duration: 6000 });
  };

  const currentQ = mcqs[idx];

  return (
    <>
      <Toaster
        position="bottom-center"
        toastOptions={{
          className: "!bg-surface-2 !border !border-[var(--color-border)] !text-fg !text-xs !rounded-lg !shadow-xl !px-4 !py-3",
          success: { iconTheme: { primary: "#34d399", secondary: "#18181b" } },
          error: { iconTheme: { primary: "#f87171", secondary: "#18181b" } },
        }}
      />

      <div className="flex flex-col h-dvh max-h-dvh overflow-hidden">
        <Header
          mcqs={mcqs}
          meta={meta}
          extracting={extracting}
          onReset={() => {
            setMcqs([]); setMeta(null); setIdx(0); setExtracting(false);
            setShowUpload(true);
          }}
          onLoadOutput={handleLoadOutput}
        />

        <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-6 py-2.5 border-b border-[var(--color-border)]">
          <div className="flex items-center gap-2 min-w-0">
            {mcqs.length > 0 && (
              <button
                type="button"
                onClick={() => setSidebarOpen(o => !o)}
                className="md:hidden btn-secondary !py-1.5"
              >
                List · {mcqs.length}
              </button>
            )}
            <span className="text-xs text-muted hidden sm:inline truncate">
              {extracting ? "Streaming…" : mcqs.length ? `${mcqs.length} loaded` : "Ready"}
            </span>
          </div>
          <button type="button" onClick={() => setShowUpload(u => !u)} className="btn-ghost text-xs">
            {showUpload ? "Close" : "New PDF"}
          </button>
        </div>

        <div className="flex flex-1 min-h-0 relative">
          {/* Mobile sidebar overlay */}
          {sidebarOpen && mcqs.length > 0 && (
            <button
              type="button"
              aria-label="Close list"
              className="md:hidden fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
              onClick={() => setSidebarOpen(false)}
            />
          )}

          {/* Sidebar */}
          {mcqs.length > 0 && (
            <aside
              className={`
                z-50 md:z-auto shrink-0 w-[min(260px,88vw)] border-r border-[var(--color-border)] overflow-hidden
                md:relative md:translate-x-0
                fixed inset-y-0 left-0 transition-transform duration-200
                ${sidebarOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"}
              `}
            >
              <Sidebar
                mcqs={mcqs}
                currentIndex={idx}
                onSelect={i => { setIdx(i); setSidebarOpen(false); }}
                meta={meta}
                extracting={extracting}
              />
            </aside>
          )}

          {/* Main column */}
          <main className="flex flex-1 flex-col min-w-0 min-h-0">
            {showUpload && (
              <div className="shrink-0 border-b border-[var(--color-border)] max-h-[42vh] overflow-y-auto">
                <ExtractPanel
                  onStart={handleExtractStart}
                  onChunk={handleChunk}
                  onDone={handleDone}
                  onFinish={() => setExtracting(false)}
                />
              </div>
            )}

            {extracting && !mcqs.length && (
              <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-muted text-sm">
                <Spinner size={28} />
                <p>Preparing first questions…</p>
              </div>
            )}

            {!extracting && !mcqs.length && !showUpload && (
              <div className="flex-1 flex items-center justify-center p-8 text-subtle text-sm text-center max-w-xs">
                Import a JSON file or upload a PDF to get started
              </div>
            )}

            {mcqs.length > 0 && currentQ && (
              <div className="flex-1 min-h-0 overflow-hidden">
                <QuestionCard
                  question={currentQ}
                  index={idx}
                  total={mcqs.length}
                  onPrev={() => setIdx(i => Math.max(0, i - 1))}
                  onNext={() => setIdx(i => Math.min(mcqs.length - 1, i + 1))}
                  onEdit={() => setEditing(true)}
                  onDelete={handleDelete}
                />
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Edit drawer */}
      {editing && currentQ && (
        <EditDrawer
          question={currentQ}
          onSave={handleSave}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}