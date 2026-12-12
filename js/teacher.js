import { createBackend, isConfigured } from "./backend.js";
import { BRAND, DEFAULT_TIME } from "./config.js";
import { renderRich, sanitize, compressImage, LETTERS, richNode } from "./richtext.js";
import { importFiles } from "./importer.js";
import { h, add, toast, modal, fmtDate } from "./ui.js";
import { initLive } from "./tlive.js";
import { initReport } from "./treport.js";
import { renderBrand } from "./brand.js";

const $ = (id) => document.getElementById(id);
renderBrand($("brand"), "Bảng điều khiển giáo viên");

if (!isConfigured()) {
  $("cfgWarn").classList.remove("hidden");
  throw new Error("Chưa cấu hình Firebase");
}

const be = createBackend("giaovien");
export const ctx = { be, sets: {}, goto: null, onSets: [] };

// ---------- Đăng nhập ----------
$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  $("loginErr").textContent = "";
  try {
    await be.signInTeacher(f.email.value.trim(), f.pw.value);
  } catch (ex) {
    console.error(ex);
    $("loginErr").textContent = "Sai email hoặc mật khẩu.";
  }
});
$("logout").addEventListener("click", () => be.signOut());

let started = false;
be.onAuth(async (u) => {
  if (!u || u.anon) {
    $("app").classList.add("hidden");
    $("scrLogin").classList.remove("hidden");
    if (started) location.reload();
    return;
  }
  try {
    await be.get("sets");
  } catch (ex) {
    $("loginErr").textContent = `Tài khoản ${u.email} chưa được cấp quyền giáo viên (kiểm tra email trong Rules của Firebase).`;
    await be.signOut();
    return;
  }
  $("scrLogin").classList.add("hidden");
  $("app").classList.remove("hidden");
  $("who").textContent = u.email;
  if (!started) { started = true; start(); }
});

function start() {
  const tabs = document.querySelectorAll(".tab");
  ctx.goto = (name, arg) => {
    tabs.forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
    for (const s of ["sets", "live", "report"]) $(`tab-${s}`).classList.toggle("hidden", s !== name);
    ctx.current = name;
    ctx[`show_${name}`]?.(arg);
    history.replaceState(null, "", `#${name}`);
  };
  tabs.forEach((t) => t.addEventListener("click", () => ctx.goto(t.dataset.tab)));

  be.listen("sets", (v) => {
    ctx.sets = v || {};
    renderSetList();
    ctx.onSets.forEach((f) => f());
  });

  initSets();
  initLive(ctx);
  initReport(ctx);
  const first = (location.hash || "").slice(1);
  ctx.goto(["sets", "live", "report"].includes(first) ? first : "sets");
}

window.addEventListener("beforeunload", (e) => {
  if (editor.dirty) { e.preventDefault(); e.returnValue = ""; }
});

// =====================================================================
//  BỘ CÂU HỎI
// =====================================================================
const editor = { id: null, data: null, dirty: false };
let listBox, editBox;

function initSets() {
  const root = $("tab-sets");
  const fileIn = h("input", { type: "file", multiple: true, accept: ".docx,.txt,image/*", class: "hidden", onchange: onImport });
  listBox = h("div", { class: "list" });
  editBox = h("div");
  root.append(
    h("div", { class: "grid2" },
      h("div", {},
        h("div", { class: "card" },
          h("h2", {}, "Bộ câu hỏi"),
          h("p", { class: "small muted", style: "margin-top:-6px" },
            "Chọn file Word (.docx) hoặc .txt. Nếu dùng .txt có ảnh, chọn file ảnh cùng lúc (giữ Ctrl)."),
          h("div", { class: "row", style: "margin-bottom:14px" },
            h("button", { class: "btn primary", onclick: () => fileIn.click() }, "⬆ Nhập từ file"),
            h("button", { class: "btn", onclick: newEmptySet }, "+ Tạo bộ trống"),
          ),
          fileIn,
          listBox,
        ),
      ),
      editBox,
    ),
  );
  renderEditor();
}

function setCount(s) { return (s.questions || []).length; }

function renderSetList() {
  if (!listBox) return;
  const ids = Object.keys(ctx.sets).sort((a, b) => (ctx.sets[b].updatedAt || 0) - (ctx.sets[a].updatedAt || 0));
  listBox.innerHTML = "";
  if (!ids.length) listBox.append(h("div", { class: "muted small" }, "Chưa có bộ câu hỏi nào."));
  for (const id of ids) {
    const s = ctx.sets[id];
    listBox.append(h("div", { class: `list-item ${editor.id === id ? "active" : ""}`, onclick: () => openSet(id) },
      h("div", { class: "t" }, s.title || "(chưa đặt tên)"),
      h("div", { class: "small muted" }, `${setCount(s)} câu · sửa ${fmtDate(s.updatedAt)}`)));
  }
}

function confirmLeave() {
  return !editor.dirty || confirm("Bộ câu hỏi đang sửa chưa lưu. Bỏ các thay đổi?");
}

function openSet(id) {
  if (editor.id === id) return;
  if (!confirmLeave()) return;
  editor.id = id;
  editor.data = structuredClone(ctx.sets[id]);
  editor.data.questions = (editor.data.questions || []).map(normQ);
  editor.dirty = false;
  editor.warnings = [];
  renderSetList();
  renderEditor();
}

function normQ(q) {
  const options = [...(q.options || [])];
  while (options.length < 4) options.push("");
  return {
    id: q.id || Math.random().toString(36).slice(2, 10),
    type: q.type === "open" ? "open" : "choice",
    html: q.html || "", options, correct: q.correct ?? null,
    explain: q.explain || "", image: q.image || "", explainImage: q.explainImage || "",
    time: q.time || DEFAULT_TIME,
  };
}

async function newEmptySet() {
  if (!confirmLeave()) return;
  const id = be.newKey("sets");
  editor.id = id;
  editor.data = { title: "Bộ câu hỏi mới", questions: [normQ({})] };
  editor.dirty = true;
  editor.warnings = [];
  renderEditor();
}

async function onImport(e) {
  const files = e.target.files;
  if (!files.length) return;
  if (!confirmLeave()) { e.target.value = ""; return; }
  try {
    toast("Đang đọc file…");
    const res = await importFiles(files);
    if (!res.questions.length) {
      alert("Không đọc được câu hỏi nào. Kiểm tra lại mỗi câu bắt đầu bằng \"Câu 1:\", \"Câu 2:\"… (xem file mẫu).");
      return;
    }
    editor.id = be.newKey("sets");
    editor.data = { title: res.title, questions: res.questions.map(normQ) };
    editor.warnings = res.warnings;
    editor.dirty = true;
    renderSetList();
    renderEditor();
    toast(`Đã đọc ${res.questions.length} câu. Kiểm tra lại rồi bấm Lưu.`, 3500);
  } catch (ex) {
    console.error(ex);
    alert(`Không đọc được file: ${ex.message}`);
  } finally { e.target.value = ""; }
}

function markDirty() {
  editor.dirty = true;
  const b = document.getElementById("saveBtn");
  if (b) { b.disabled = false; b.textContent = "💾 Lưu"; }
}

function cleanForSave(q) {
  if (q.type === "open") {
    return { id: q.id, type: "open", html: sanitize(q.html), options: [], correct: null, explain: sanitize(q.explain),
      image: q.image || "", explainImage: q.explainImage || "", time: Math.max(5, Math.min(600, +q.time || 90)) };
  }
  const options = q.options.map((o) => sanitize(o));
  while (options.length > 2 && !options[options.length - 1].replace(/<br>/g, "").trim()) options.pop();
  return {
    id: q.id, type: "choice", html: sanitize(q.html), options,
    correct: q.correct != null && q.correct < options.length ? q.correct : null,
    explain: sanitize(q.explain), image: q.image || "", explainImage: q.explainImage || "",
    time: Math.max(5, Math.min(600, +q.time || DEFAULT_TIME)),
  };
}

async function saveSet() {
  const qs = editor.data.questions.map(cleanForSave);
  const bad = qs.map((q, i) => (q.type !== "open" && q.correct == null ? i + 1 : null)).filter(Boolean);
  if (bad.length && !confirm(`Câu ${bad.join(", ")} chưa chọn đáp án đúng. Vẫn lưu?`)) return;
  const data = { title: editor.data.title.trim() || "Bộ câu hỏi", questions: qs, updatedAt: be.TS, createdAt: editor.data.createdAt || be.TS };
  const b = document.getElementById("saveBtn");
  b.disabled = true; b.textContent = "Đang lưu…";
  try {
    await be.set(`sets/${editor.id}`, data);
    editor.dirty = false;
    editor.data.createdAt = editor.data.createdAt || Date.now();
    b.textContent = "✓ Đã lưu";
    toast("Đã lưu bộ câu hỏi");
  } catch (ex) {
    console.error(ex);
    b.disabled = false; b.textContent = "💾 Lưu";
    alert(`Lưu không thành công: ${ex.message}\n(Nếu bộ có nhiều ảnh lớn, thử giảm bớt ảnh.)`);
  }
}

async function deleteSet() {
  if (!confirm(`Xóa bộ "${editor.data.title}"? Không khôi phục được.`)) return;
  if (ctx.sets[editor.id]) await be.remove(`sets/${editor.id}`);
  editor.id = null; editor.data = null; editor.dirty = false;
  renderEditor();
}

// ---------- Soạn thảo ----------
let lastRich = null;
function richEditor(value, ph, onChange) {
  const el = h("div", { class: "rich", contenteditable: "true", "data-ph": ph });
  el.innerHTML = value || "";
  el.addEventListener("focus", () => { lastRich = el; });
  el.addEventListener("input", () => onChange(sanitize(el.innerHTML)));
  el.addEventListener("paste", (e) => {
    e.preventDefault();
    const html = e.clipboardData.getData("text/html");
    const text = e.clipboardData.getData("text/plain");
    const clean = html ? sanitize(html) : text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])).replace(/\r?\n/g, "<br>");
    document.execCommand("insertHTML", false, clean);
  });
  return el;
}

function toolbar() {
  const cmd = (c) => (e) => { e.preventDefault(); document.execCommand(c); lastRich?.dispatchEvent(new Event("input")); };
  const wrapCe = (e) => {
    e.preventDefault();
    const sel = window.getSelection();
    const t = sel && sel.toString();
    document.execCommand("insertText", false, `[[${t || "H2SO4"}]]`);
    lastRich?.dispatchEvent(new Event("input"));
  };
  return h("div", { class: "toolbar" },
    h("button", { onmousedown: cmd("subscript"), title: "Chỉ số dưới" }, "x₂"),
    h("button", { onmousedown: cmd("superscript"), title: "Chỉ số trên" }, "x²"),
    h("button", { onmousedown: cmd("bold"), title: "Đậm" }, h("b", {}, "B")),
    h("button", { onmousedown: cmd("italic"), title: "Nghiêng" }, h("i", {}, "I")),
    h("button", { onmousedown: wrapCe, title: "Công thức hóa học: [[Fe + 2HCl -> FeCl2 + H2]]" }, "⚗ [[công thức]]"),
  );
}

function imagePicker(q, field, label, onChange) {
  const wrap = h("div", { class: "row", style: "margin-top:8px" });
  const draw = () => {
    wrap.innerHTML = "";
    const inp = h("input", { type: "file", accept: "image/*", class: "hidden", onchange: async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      q[field] = await compressImage(f);
      onChange(); draw();
    } });
    if (q[field]) wrap.append(h("img", { src: q[field], class: "thumb" }));
    add(wrap, inp,
      h("button", { class: "btn sm", onclick: () => inp.click() }, q[field] ? "Đổi ảnh" : `+ ${label}`),
      q[field] ? h("button", { class: "btn sm danger", onclick: () => { q[field] = ""; onChange(); draw(); } }, "Xóa ảnh") : null);
  };
  draw();
  return wrap;
}

function previewOf(q) {
  const box = h("div", { class: "preview" }, h("div", { class: "small muted" }, "Học sinh sẽ thấy:"));
  box.append(richNode(q.html, "div", "q-text"));
  if (q.image) box.append(h("img", { src: q.image, class: "q-img", style: "max-height:200px" }));
  if (q.type === "open") {
    box.append(h("div", { class: "rich", style: "color:#999;min-height:56px" }, "Học sinh gõ câu trả lời ngắn (tối đa 200 ký tự)…"));
    return box;
  }
  q.options.forEach((o, i) => {
    if (!o && i >= 2) return;
    const line = h("div", { style: `margin:2px 0;${q.correct === i ? "color:var(--ok);font-weight:700" : ""}` }, `${LETTERS[i]}. `);
    line.append(richNode(o, "span"));
    if (q.correct === i) line.append(" ✓");
    box.append(line);
  });
  if (q.explain) { const ex = h("div", { class: "explain" }, h("b", { class: "h" }, "Giải thích")); ex.append(richNode(q.explain)); box.append(ex); }
  return box;
}

function questionCard(q, idx) {
  const needKey = () => q.type !== "open" && q.correct == null;
  const card = h("div", { class: `qedit ${needKey() ? "bad" : ""}` });
  const prev = h("div");
  let tm;
  const changed = () => {
    markDirty();
    card.classList.toggle("bad", needKey());
    clearTimeout(tm);
    tm = setTimeout(() => { prev.innerHTML = ""; prev.append(previewOf(q)); }, 250);
  };
  const qs = editor.data.questions;
  const move = (d) => { const j = idx + d; if (j < 0 || j >= qs.length) return; [qs[idx], qs[j]] = [qs[j], qs[idx]]; markDirty(); renderQuestions(); };

  card.append(
    h("div", { class: "hdr" },
      h("span", { class: "pill blue" }, `Câu ${idx + 1}`),
      q.type === "open" ? h("span", { class: "pill blue" }, "Câu hỏi mở") : null,
      needKey() ? h("span", { class: "pill bad" }, "Chưa chọn đáp án đúng") : null,
      h("label", { class: "small row", style: "gap:4px", title: "Học sinh tự gõ câu trả lời ngắn, không chấm điểm" },
        h("input", { type: "checkbox", checked: q.type === "open", onchange: (e) => { q.type = e.target.checked ? "open" : "choice"; markDirty(); renderQuestions(); } }), "Câu mở"),
      h("div", { class: "spacer" }),
      h("label", { class: "small row", style: "gap:4px" }, "⏱",
        h("input", { type: "number", min: 5, max: 600, value: q.time, style: "width:76px;padding:4px 8px", oninput: (e) => { q.time = +e.target.value; markDirty(); } }), "giây"),
      h("button", { class: "btn sm", title: "Lên", onclick: () => move(-1) }, "↑"),
      h("button", { class: "btn sm", title: "Xuống", onclick: () => move(1) }, "↓"),
      h("button", { class: "btn sm danger", title: "Xóa câu", onclick: () => { if (confirm(`Xóa câu ${idx + 1}?`)) { qs.splice(idx, 1); markDirty(); renderQuestions(); } } }, "🗑"),
    ),
    richEditor(q.html, "Nội dung câu hỏi…", (v) => { q.html = v; changed(); }),
    imagePicker(q, "image", "Ảnh cho câu hỏi", changed),
  );
  const group = `ok_${q.id}`;
  if (q.type !== "open") q.options.forEach((o, i) => {
    const row = h("div", { class: `optrow ${q.correct === i ? "isok" : ""}` });
    const radio = h("input", { type: "radio", name: group, title: "Đáp án đúng", onchange: () => {
      q.correct = i;
      card.querySelectorAll(".optrow").forEach((r, k) => r.classList.toggle("isok", k === i));
      card.querySelector(".pill.bad")?.remove();
      changed();
    } });
    radio.checked = q.correct === i;
    row.append(h("label", { class: "row", style: "gap:2px;justify-content:center" }, radio, h("b", {}, LETTERS[i])),
      richEditor(o, `Đáp án ${LETTERS[i]}${i >= 2 ? " (để trống nếu không dùng)" : ""}`, (v) => { q.options[i] = v; changed(); }));
    card.append(row);
  });
  card.append(
    h("div", { class: "small", style: "margin:10px 0 4px;font-weight:600" }, q.type === "open" ? "Gợi ý trả lời (chỉ giáo viên thấy, có trong report)" : "Giải thích (hiện khi công bố đáp án)"),
    richEditor(q.explain, "Vì sao đáp án này đúng…", (v) => { q.explain = v; changed(); }),
    imagePicker(q, "explainImage", "Ảnh cho phần giải thích", changed),
    prev,
  );
  prev.append(previewOf(q));
  return card;
}

let qBox;
function renderQuestions() {
  qBox.innerHTML = "";
  editor.data.questions.forEach((q, i) => qBox.append(questionCard(q, i)));
}

function renderEditor() {
  editBox.innerHTML = "";
  if (!editor.data) {
    editBox.append(h("div", { class: "card muted" }, "Chọn một bộ câu hỏi bên trái, hoặc nhập từ file Word/txt."));
    return;
  }
  const d = editor.data;
  qBox = h("div");
  add(editBox,
    h("div", { class: "card", style: "position:sticky;top:62px;z-index:4;margin-bottom:12px;padding:14px 18px" },
      h("div", { class: "row" },
        h("input", { type: "text", value: d.title, style: "flex:1;min-width:220px;font-weight:700", oninput: (e) => { d.title = e.target.value; markDirty(); } }),
        h("button", { class: "btn primary", id: "saveBtn", onclick: saveSet, disabled: !editor.dirty }, editor.dirty ? "💾 Lưu" : "✓ Đã lưu"),
        h("button", { class: "btn ok", onclick: () => { if (editor.dirty) return alert("Lưu bộ câu hỏi trước đã."); ctx.goto("live", editor.id); } }, "▶ Dạy bộ này"),
        h("button", { class: "btn danger", onclick: deleteSet }, "Xóa bộ"),
      ),
      toolbar(),
      h("div", { class: "small muted" }, "Mẹo: bôi đen chữ rồi bấm x₂ để làm chỉ số dưới. Hoặc viết công thức trong [[ ]], vd [[Fe2(SO4)3]], [[2H2 + O2 -> 2H2O]], [[Fe^3+]]."),
    ),
    editor.warnings?.length ? h("div", { class: "notice", style: "margin-bottom:12px" },
      h("b", {}, "Cần kiểm tra:"), h("ul", { style: "margin:4px 0 0;padding-left:20px" }, editor.warnings.map((w) => h("li", {}, w)))) : null,
    qBox,
    h("button", { class: "btn", onclick: () => { d.questions.push(normQ({})); markDirty(); renderQuestions(); } }, "+ Thêm câu hỏi"),
  );
  renderQuestions();
}

export { renderRich };
