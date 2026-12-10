// Nội dung câu hỏi được lưu dạng HTML rút gọn (chỉ số dưới/trên, in đậm, nghiêng, xuống dòng)
// + công thức hóa học viết trong [[ ... ]]  (vd: [[H2SO4]], [[Fe + 2HCl -> FeCl2 + H2 ^]])
// + công thức toán viết trong $ ... $

const ALLOWED = new Set(["SUB", "SUP", "B", "STRONG", "I", "EM", "U", "BR"]);

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Giữ lại thẻ cho phép, bỏ mọi thẻ/thuộc tính khác nhưng giữ chữ
export function sanitize(html) {
  const doc = new DOMParser().parseFromString(`<div>${html ?? ""}</div>`, "text/html");
  const out = document.createElement("div");
  const walk = (src, dst) => {
    for (const n of src.childNodes) {
      if (n.nodeType === 3) dst.appendChild(document.createTextNode(n.nodeValue));
      else if (n.nodeType === 1) {
        const tag = n.tagName;
        if (tag === "BR") { dst.appendChild(document.createElement("br")); continue; }
        if (tag === "DIV" || tag === "P") {
          if (dst.childNodes.length) dst.appendChild(document.createElement("br"));
          walk(n, dst);
          continue;
        }
        if (ALLOWED.has(tag)) {
          const map = { STRONG: "b", EM: "i" };
          const el = document.createElement(map[tag] || tag.toLowerCase());
          walk(n, el);
          dst.appendChild(el);
        } else if (tag !== "SCRIPT" && tag !== "STYLE" && tag !== "IMG") walk(n, dst);
      }
    }
  };
  walk(doc.body.firstChild, out);
  return out.innerHTML.replace(/(<br>)+$/, "").trim();
}

function prepare(html) {
  // [[...]] → $\ce{...}$ cho KaTeX mhchem
  return sanitize(html).replace(/\[\[([\s\S]+?)\]\]/g, (_, f) => {
    const txt = f.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    return `$\\ce{${txt.replace(/\$/g, "")}}$`;
  });
}

export function renderRich(el, html) {
  el.innerHTML = prepare(html);
  if (window.renderMathInElement) {
    try {
      window.renderMathInElement(el, {
        delimiters: [{ left: "$$", right: "$$", display: true }, { left: "$", right: "$", display: false }],
        throwOnError: false,
      });
    } catch (e) { console.warn(e); }
  }
  return el;
}

export function richNode(html, tag = "div", cls = "") {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  return renderRich(el, html);
}

// ---- Chuyển sang chữ thường (dùng cho email, Excel) ----
const SUBS = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋", "(": "₍", ")": "₎" };
const SUPS = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", "(": "⁽", ")": "⁾" };
const conv = (s, m) => [...s].map((c) => m[c] ?? c).join("");

export function ceToUnicode(f) {
  return f
    .replace(/<=>/g, "⇌").replace(/->/g, "→").replace(/<-/g, "←")
    .replace(/\^\{?([0-9]*[+-])\}?/g, (_, x) => conv(x, SUPS))
    .replace(/\s\^(\s|$)/g, " ↑$1").replace(/\sv(\s|$)/g, " ↓$1")
    .replace(/([A-Za-z\)\]])(\d+)/g, (_, a, d) => a + conv(d, SUBS));
}

export function toPlain(html) {
  let s = String(html ?? "")
    .replace(/\[\[([\s\S]+?)\]\]/g, (_, f) => ceToUnicode(f.replace(/<[^>]+>/g, "")))
    .replace(/\$\\ce\{([^}]*)\}\$/g, (_, f) => ceToUnicode(f))
    .replace(/<sub>([\s\S]*?)<\/sub>/gi, (_, x) => conv(x.replace(/<[^>]+>/g, ""), SUBS))
    .replace(/<sup>([\s\S]*?)<\/sup>/gi, (_, x) => conv(x.replace(/<[^>]+>/g, ""), SUPS))
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  const t = document.createElement("textarea");
  t.innerHTML = s;
  return t.value.replace(/\$/g, "").trim();
}

// ---- Nén ảnh: trả về data URL JPEG (rộng tối đa maxW px) ----
export function compressImage(src, maxW = 1000, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const url = src instanceof Blob ? URL.createObjectURL(src) : src;
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxW / img.naturalWidth);
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      if (src instanceof Blob) URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => reject(new Error("Không đọc được ảnh"));
    img.src = url;
  });
}

export const LETTERS = ["A", "B", "C", "D"];
