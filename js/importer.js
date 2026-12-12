// Đọc file câu hỏi (.docx hoặc .txt) → danh sách câu hỏi
import { escapeHtml, sanitize, compressImage } from "./richtext.js";
import { DEFAULT_TIME } from "./config.js";

const RE_Q = /^\s*(?:Câu|Cau|Question)\s*(\d+)\s*(?:\(([^)]*)\))?\s*[:.)\-–]?\s*/i;
const RE_OPT_START = /^\s*\*?\s*[A-D]\s*[.):]\s*/;
const RE_OPT = /(^|\s)(\*?)([A-D])\s*[.):](?=\s|$)/g;
const RE_KEY = /^\s*(?:Đáp án|Dap an|ĐA|DA|Đáp án đúng)\s*(?:đúng)?\s*[:：]\s*\*?\s*([A-D])\b/i;
const RE_EXPL = /^\s*(?:Giải thích|Giai thich|Lời giải|Loi giai|Hướng dẫn giải|HDG|Hướng dẫn)\s*[:：.]?\s*/i;
const RE_IMG = /^\s*(?:Ảnh|Anh|Hình|Hinh|Hình ảnh)\s*[:：]\s*(.+?)\s*$/i;
const RE_TIME = /^\s*(?:Thời gian|Thoi gian|Time)\s*[:：]\s*(\d+)/i;
const RE_TITLE = /^\s*(?:Tiêu đề|Tieu de|Tên bộ|Chủ đề|Title)\s*[:：]\s*(.+?)\s*$/i;

// ---- Cắt HTML theo vị trí ký tự của phần chữ (để giữ chỉ số dưới khi cắt "A. ... B. ...") ----
function container(html) {
  const d = document.createElement("div");
  d.innerHTML = html;
  return d;
}
function textNodes(root) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const arr = [];
  while (w.nextNode()) arr.push(w.currentNode);
  return arr;
}
function sliceHtml(html, start, end) {
  const root = container(html);
  const nodes = textNodes(root);
  const total = nodes.reduce((s, n) => s + n.nodeValue.length, 0);
  if (end == null || end > total) end = total;
  const r = document.createRange();
  let pos = 0, setStart = false, setEnd = false;
  for (const n of nodes) {
    const len = n.nodeValue.length;
    if (!setStart && start <= pos + len) { r.setStart(n, start - pos); setStart = true; }
    if (!setEnd && end <= pos + len) { r.setEnd(n, end - pos); setEnd = true; break; }
    pos += len;
  }
  if (!setStart) return "";
  if (!setEnd) r.setEndAfter(root.lastChild);
  const out = document.createElement("div");
  out.appendChild(r.cloneContents());
  return out.innerHTML;
}
const textOf = (html) => container(html).textContent.replace(/ /g, " ");
const clean = (html) => sanitize(html).replace(/^(\s|&nbsp;|<br>)+|(\s|&nbsp;|<br>)+$/g, "");

// ---- Chuyển file thành các "dòng" {html, text, images[]} ----
async function linesFromDocx(file) {
  const buf = await file.arrayBuffer();
  const res = await window.mammoth.convertToHtml({ arrayBuffer: buf });
  const root = container(res.value);
  const lines = [];
  const visit = (el) => {
    for (const n of el.children) {
      if (n.tagName === "TABLE" || n.tagName === "UL" || n.tagName === "OL") {
        for (const cell of n.querySelectorAll("p, li")) pushLine(cell);
        if (!n.querySelector("p, li")) pushLine(n);
      } else pushLine(n);
    }
  };
  const pushLine = (n) => {
    const images = [...n.querySelectorAll("img")].map((i) => i.getAttribute("src")).filter(Boolean);
    n.querySelectorAll("img").forEach((i) => i.remove());
    // mammoth tách mỗi đoạn Word thành <p>; xuống dòng mềm (Shift+Enter) thành <br>
    const parts = n.innerHTML.split(/<br\s*\/?>/i);
    parts.forEach((h, i) => lines.push({ html: h, text: textOf(h), images: i === 0 ? images : [] }));
  };
  visit(root);
  return { lines, warnings: res.messages.filter((m) => m.type === "error").map((m) => m.message) };
}

async function linesFromText(file) {
  const t = await file.text();
  return { lines: t.split(/\r?\n/).map((l) => ({ html: escapeHtml(l), text: l.replace(/ /g, " "), images: [] })), warnings: [] };
}

// ---- Phân tích ----
export function parseLines(lines, imageFiles = {}) {
  const questions = [];
  const warnings = [];
  let title = "";
  let q = null;
  let section = null; // 'q' | 'opt' | 'expl'
  const pendingImages = []; // ảnh theo tên file: {q, field, name}

  const finish = () => { if (q) questions.push(q); };
  const addImage = (src) => {
    if (!q) return;
    if (section === "expl") { if (!q.explainImage) q.explainImage = src; }
    else if (!q.image) q.image = src;
    else if (!q.explainImage) q.explainImage = src;
  };
  const append = (field, html) => {
    if (!html) return;
    q[field] = q[field] ? `${q[field]}<br>${html}` : html;
  };

  for (const ln of lines) {
    const text = ln.text;
    const trimmed = text.trim();

    if (!q && RE_TITLE.test(trimmed)) { title = trimmed.match(RE_TITLE)[1]; continue; }

    const mq = text.match(RE_Q);
    if (mq && /^\s*(?:Câu|Cau|Question)\s*\d/i.test(text)) {
      finish();
      // trong ngoặc: thời gian (vd 30s) và/hoặc chữ "mở" cho câu hỏi tự luận ngắn
      const inParen = mq[2] || "";
      const isOpen = /(?:^|[^\p{L}])m[ởo](?!\p{L})|open/iu.test(inParen);
      const secs = inParen.match(/(\d+)/);
      q = { num: +mq[1], type: isOpen ? "open" : "choice", html: "", options: [], correct: null, explain: "", image: "", explainImage: "",
        time: secs ? +secs[1] : isOpen ? 90 : DEFAULT_TIME };
      section = "q";
      append("html", clean(sliceHtml(ln.html, mq[0].length)));
      // trường hợp đáp án nằm cùng dòng với câu hỏi: "Câu 1: ...? A. x B. y C. z D. w"
      splitInlineOptions();
      ln.images.forEach(addImage);
      continue;
    }
    if (!q) { ln.images.forEach(() => warnings.push("Có ảnh nằm trước câu hỏi đầu tiên — đã bỏ qua.")); continue; }

    if (!trimmed && !ln.images.length) continue;

    const mk = text.match(RE_KEY);
    if (mk) {
      q.correct = "ABCD".indexOf(mk[1].toUpperCase());
      section = "key";
      const restRaw = text.slice(mk[0].length);
      const lead = restRaw.match(/^[\s.;,\-–]*/)[0];
      const me = restRaw.slice(lead.length).match(RE_EXPL);
      if (me) { section = "expl"; append("explain", clean(sliceHtml(ln.html, mk[0].length + lead.length + me[0].length))); }
      ln.images.forEach(addImage);
      continue;
    }
    const me = text.match(RE_EXPL);
    if (me) {
      section = "expl";
      append("explain", clean(sliceHtml(ln.html, me[0].length)));
      ln.images.forEach(addImage);
      continue;
    }
    const mi = trimmed.match(RE_IMG);
    if (mi) {
      pendingImages.push({ q, field: section === "expl" ? "explainImage" : "image", name: mi[1] });
      continue;
    }
    const mt = trimmed.match(RE_TIME);
    if (mt) { q.time = +mt[1]; continue; }

    if ((section === "q" || section === "opt") && RE_OPT_START.test(text) && q.options.length < 4) {
      parseOptionLine(ln.html, text);
      section = "opt";
      ln.images.forEach(addImage);
      continue;
    }

    // dòng tiếp nối
    const h = clean(ln.html);
    if (section === "q") append("html", h);
    else if (section === "opt" && q.options.length) {
      const i = q.options.length - 1;
      q.options[i] = q.options[i] ? `${q.options[i]}<br>${h}` : h;
    } else if (section === "expl" || section === "key") { section = "expl"; append("explain", h); }
    ln.images.forEach(addImage);
  }
  finish();

  function parseOptionLine(html, text) {
    const marks = [];
    let m;
    RE_OPT.lastIndex = 0;
    while ((m = RE_OPT.exec(text))) {
      const letter = "ABCD".indexOf(m[3]);
      const expected = q.options.length + marks.length;
      if (letter === expected) marks.push({ letter, star: !!m[2], start: m.index + m[1].length, end: m.index + m[0].length });
    }
    marks.forEach((mk, i) => {
      const next = marks[i + 1];
      const body = clean(sliceHtml(html, mk.end, next ? next.start : null));
      if (mk.star) q.correct = mk.letter;
      q.options.push(body);
    });
  }
  function splitInlineOptions() {
    const text = textOf(q.html);
    RE_OPT.lastIndex = 0;
    let m, firstA = -1;
    while ((m = RE_OPT.exec(text))) if (m[3] === "A") { firstA = m.index + m[1].length; break; }
    if (firstA < 0) return;
    // chỉ tách khi thấy đủ A rồi B phía sau
    if (!/\sB\s*[.):]\s/.test(text.slice(firstA))) return;
    const full = q.html;
    q.html = clean(sliceHtml(full, 0, firstA));
    const rest = sliceHtml(full, firstA);
    parseOptionLine(rest, textOf(rest));
    section = "opt";
  }

  // gắn ảnh theo tên file (dòng "Ảnh: hinh1.png")
  for (const p of pendingImages) {
    const key = Object.keys(imageFiles).find((k) => k.toLowerCase() === p.name.toLowerCase());
    if (key) p.q[p.field] = imageFiles[key];
    else warnings.push(`Câu ${p.q.num}: không tìm thấy ảnh "${p.name}" — nhớ chọn file ảnh cùng lúc với file câu hỏi.`);
  }

  for (const x of questions) {
    if (x.type === "open") { x.options = []; x.correct = null; if (!x.html && !x.image) warnings.push(`Câu ${x.num}: nội dung câu hỏi trống.`); continue; }
    if (x.options.length < 2) warnings.push(`Câu ${x.num}: chỉ đọc được ${x.options.length} đáp án.`);
    if (x.correct == null || x.correct >= x.options.length) { warnings.push(`Câu ${x.num}: chưa có đáp án đúng.`); x.correct = null; }
    if (!x.html && !x.image) warnings.push(`Câu ${x.num}: nội dung câu hỏi trống.`);
  }
  return { title, questions, warnings };
}

// files: FileList / mảng File (1 file .docx/.txt + có thể kèm ảnh)
export async function importFiles(files) {
  files = [...files];
  const doc = files.find((f) => /\.(docx|txt)$/i.test(f.name));
  if (!doc) throw new Error("Chưa chọn file câu hỏi (.docx hoặc .txt).");
  const imageFiles = {};
  for (const f of files.filter((f) => /^image\//.test(f.type) || /\.(png|jpe?g|gif|webp)$/i.test(f.name))) {
    imageFiles[f.name] = await compressImage(f);
  }
  const { lines, warnings: w0 } = /\.docx$/i.test(doc.name) ? await linesFromDocx(doc) : await linesFromText(doc);
  const res = parseLines(lines, imageFiles);
  // nén ảnh nhúng trong Word
  for (const q of res.questions) {
    for (const f of ["image", "explainImage"]) {
      if (q[f] && q[f].startsWith("data:") && !q[f].startsWith("data:image/jpeg")) {
        try { q[f] = await compressImage(q[f]); } catch { /* giữ nguyên */ }
      } else if (q[f] && q[f].length > 250000) {
        try { q[f] = await compressImage(q[f]); } catch { /* giữ nguyên */ }
      }
    }
  }
  res.title = res.title || doc.name.replace(/\.(docx|txt)$/i, "");
  res.warnings = [...w0, ...res.warnings];
  return res;
}
