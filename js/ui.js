// Tiện ích giao diện nhỏ dùng chung cho trang giáo viên
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function toast(msg, ms = 2200) {
  const t = h("div", { class: "toast" }, msg);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

export function modal(content, { wide = false } = {}) {
  const box = h("div", { class: "modal", style: wide ? "max-width:900px" : "" }, content);
  const bg = h("div", { class: "modal-bg", onclick: (e) => { if (e.target === bg) close(); } }, box);
  const close = () => bg.remove();
  document.body.appendChild(bg);
  return { close, box };
}

export function fmtDate(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function download(blob, name) {
  if (window.DEMO_MODE) { toast(`Bản demo không tải file được. Trên web thật sẽ tải về: ${name}`, 3500); return; }
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function safeName(s) {
  return String(s).normalize("NFC").replace(/[\\/:*?"<>|#%&{}$!'@+`=]/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "file";
}

export async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch {
    const ta = h("textarea", { style: "position:fixed;left:-9999px" });
    ta.value = t; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy"); ta.remove(); return ok;
  }
}

// append bỏ qua null/false
export function add(parent, ...kids) {
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) parent.append(c);
  return parent;
}

// bỏ dấu tiếng Việt (tên file an toàn trên mọi máy)
export function unaccent(s) {
  return String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");
}
