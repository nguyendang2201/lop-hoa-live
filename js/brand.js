// Header thương hiệu: logo ADVO | tên lớp + "cùng Anh Nguyên Đặng"
import { BRAND_TITLE, BRAND_SUB, LOGO } from "./config.js";
import { escapeHtml } from "./richtext.js";

// logo luôn lấy từ chỗ đặt code (GitHub Pages), kể cả khi trang chạy bên trong LadiPage
export const logoSrc = LOGO && !/^(data:|https?:)/.test(LOGO) ? new URL(`../${LOGO}`, import.meta.url).href : LOGO;

export function brandHTML(sub = BRAND_SUB) {
  return `${LOGO ? `<img src="${logoSrc}" alt="ADVO Singapore Education Centre"><span class="sep"></span>` : ""}`
    + `<span class="txt">${escapeHtml(BRAND_TITLE)}<small>${escapeHtml(sub)}</small></span>`;
}
export function renderBrand(el, sub) {
  el.classList.add("brandbar");
  el.innerHTML = brandHTML(sub);
}
