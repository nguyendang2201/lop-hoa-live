// Loader cho LadiPage: dựng trang học sinh trong một Shadow DOM phủ toàn màn hình,
// để CSS của LadiPage không ảnh hưởng tới lớp học (và ngược lại).
// Đoạn dán vào LadiPage chỉ cần nạp file này; mọi thứ khác lấy từ GitHub Pages.
const BASE = new URL("../", import.meta.url).href;

const link = (href, parent) => {
  const l = document.createElement("link");
  l.rel = "stylesheet"; l.href = href;
  parent.appendChild(l);
  return new Promise((ok) => { l.onload = ok; l.onerror = ok; });
};
const script = (src) => new Promise((ok, fail) => {
  const s = document.createElement("script");
  s.src = src; s.onload = ok; s.onerror = () => fail(new Error(src));
  document.head.appendChild(s);
});

async function boot() {
  if (document.getElementById("lhl-host")) return;
  // font (Be Vietnam Pro, KaTeX) phải khai báo ở trang chính mới dùng được trong Shadow DOM
  link("https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700;800&display=swap", document.head);
  link(`${BASE}vendor/katex/katex.min.css`, document.head);

  const host = document.createElement("div");
  host.id = "lhl-host";
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147480000;display:block;";
  document.body.appendChild(host);
  document.documentElement.style.overflow = "hidden";
  document.body.style.overflow = "hidden";

  const shadow = host.attachShadow({ mode: "open" });
  const app = document.createElement("div");
  app.id = "lhl";
  app.innerHTML = '<div style="padding:80px 20px;text-align:center;color:#666">Đang mở lớp học…</div>';
  await Promise.all([link(`${BASE}vendor/katex/katex.min.css`, shadow), link(`${BASE}css/style.scoped.css`, shadow)]);
  shadow.appendChild(app);

  const html = await (await fetch(`${BASE}index.html`, { cache: "no-cache" })).text();
  const doc = new DOMParser().parseFromString(html, "text/html");
  app.innerHTML = "";
  app.appendChild(document.importNode(doc.querySelector(".s-wrap"), true));

  await script(`${BASE}vendor/katex/katex.min.js`);
  await script(`${BASE}vendor/katex/mhchem.min.js`);
  await script(`${BASE}vendor/katex/auto-render.min.js`);
  window.__LHL_ROOT = shadow;
  await import(`${BASE}js/student.js`);
}

boot().catch((e) => {
  console.error(e);
  const h = document.getElementById("lhl-host");
  if (h) h.shadowRoot.innerHTML = '<div style="position:fixed;inset:0;background:#fff;padding:80px 20px;text-align:center;font:16px system-ui">Không mở được lớp học. Bạn tải lại trang giúp mình nhé.</div>';
});
