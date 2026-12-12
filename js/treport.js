// Tab "Report": tổng hợp sau buổi học, xuất Excel (CSV), PDF từng học sinh, nội dung email
import { h, toast, modal, fmtDate, download, safeName, copyText, unaccent } from "./ui.js";
import { richNode, toPlain, LETTERS } from "./richtext.js";
import { BRAND, BRAND_TITLE, BRAND_SUB, LOGO } from "./config.js";
import { logoSrc } from "./brand.js";
import { TEAMS, attemptKey, CONFIDENCE } from "./teams.js";

export function initReport(ctx) {
  const be = ctx.be;
  const root = document.getElementById("tab-report");
  let runs = {};
  let selected = null;
  let data = null; // {run, students, answers}

  ctx.show_report = (runId) => { if (runId) selected = runId; renderList(); if (selected) load(selected); };

  be.listen("runs", (v) => { runs = v || {}; if (ctx.current === "report") renderList(); });

  const listBox = h("div", { class: "list" });
  const body = h("div");
  root.append(h("div", { class: "grid2" },
    h("div", { class: "card" }, h("h2", {}, "Các buổi học"), listBox),
    body));

  function renderList() {
    const ids = Object.keys(runs).sort((a, b) => (runs[b].startedAt || 0) - (runs[a].startedAt || 0));
    listBox.innerHTML = "";
    if (!ids.length) listBox.append(h("div", { class: "muted small" }, "Chưa có buổi học nào."));
    for (const id of ids) {
      const r = runs[id];
      listBox.append(h("div", { class: `list-item ${selected === id ? "active" : ""}`, onclick: () => { selected = id; renderList(); load(id); } },
        h("div", { class: "t" }, r.title),
        h("div", { class: "small muted" }, `${fmtDate(r.startedAt)} · ${Object.keys(r.asked || {}).length} câu đã hỏi`, r.endedAt ? "" : " · ", r.endedAt ? null : h("span", { class: "pill live" }, "đang diễn ra"))));
    }
    if (!selected) { body.innerHTML = ""; body.append(h("div", { class: "card muted" }, "Chọn một buổi học để xem report.")); }
  }

  async function load(id) {
    body.innerHTML = "";
    body.append(h("div", { class: "card muted" }, "Đang tải…"));
    const [run, students, answers] = await Promise.all([be.get(`runs/${id}`), be.get(`students/${id}`), be.get(`answers/${id}`)]);
    if (selected !== id) return;
    data = compute(run, students || {}, answers || {});
    data.id = id;
    renderBody();
  }

  // ---------- Tính toán ----------
  function compute(run, students, answers) {
    const asked = run.asked || {};
    const all = (run.questions || [])
      .map((q, i) => ({ ...q, origIndex: i, no: i + 1, attempts: (asked[q.id] && asked[q.id].attempts) || 1 })) // giữ đúng số câu như lúc hiện trên màn hình
      .filter((q) => asked[q.id])
      .sort((a, b) => asked[a.id].at - asked[b.id].at);
    const qs = all.filter((q) => q.type !== "open");
    const openQs = all.filter((q) => q.type === "open");
    const teamOf = run.teamOf || {};
    const hasTeams = Object.keys(teamOf).length > 0;
    const pick = (key, uid) => answers[key] && answers[key][uid];
    const rows = Object.entries(students).map(([uid, s]) => {
      // điểm tính theo lần hỏi đầu tiên; lần hỏi lại cuối cùng chỉ để so sánh
      const res = qs.map((q) => {
        const a = pick(q.id, uid);
        const c = a ? a.c : null;
        const ok = c != null && c === q.correct;
        let lastC = null;
        if (q.attempts > 1) { const b = pick(attemptKey(q.id, q.attempts), uid); lastC = b ? b.c : null; }
        return { q, c, ok, lastC, f: a && a.f != null ? a.f : null, fixed: q.attempts > 1 && !ok && lastC === q.correct };
      });
      const opens = openQs.map((q) => {
        let t = null;
        for (let k = q.attempts; k >= 1 && t == null; k--) { const a = pick(attemptKey(q.id, k), uid); if (a && a.t != null) t = a.t; }
        return { q, t };
      });
      const right = res.filter((r) => r.ok).length;
      const team = hasTeams && teamOf[uid] != null && TEAMS[teamOf[uid]] ? TEAMS[teamOf[uid]].name : "";
      return { uid, s, res, opens, team, right, fixedN: res.filter((r) => r.fixed).length,
        wrong: res.filter((r) => r.c != null && !r.ok).length, skip: res.filter((r) => r.c == null).length };
    }).sort((a, b) => (a.s.klass || "").localeCompare(b.s.klass || "", "vi") || a.s.name.localeCompare(b.s.name, "vi"));
    const qStats = qs.map((q, k) => {
      const answered = rows.filter((r) => r.res[k].c != null).length;
      const right = rows.filter((r) => r.res[k].ok).length;
      let lastPct = null;
      if (q.attempts > 1) {
        const ans = rows.filter((r) => r.res[k].lastC != null);
        lastPct = ans.length ? Math.round((ans.filter((r) => r.res[k].lastC === q.correct).length / ans.length) * 100) : null;
      }
      return { answered, right, lastPct };
    });
    return { run, rows, qs, openQs, qStats, hasTeams };
  }
  const score10 = (r, n) => (n ? Math.round((r.right / n) * 100) / 10 : 0);

  // ---------- Màn hình report ----------
  function renderBody() {
    const { run, rows, qs, openQs, qStats, hasTeams } = data;
    const n = qs.length;
    const avg = rows.length ? rows.reduce((s, r) => s + score10(r, n), 0) / rows.length : 0;
    body.innerHTML = "";

    const hardest = qs.map((q, k) => ({ q, k, pct: qStats[k].answered ? qStats[k].right / qStats[k].answered : 1 }))
      .sort((a, b) => a.pct - b.pct).slice(0, 3).filter((x) => x.pct < 0.7);

    const table = h("table", { class: "tbl" },
      h("thead", {}, h("tr", {},
        h("th", {}, "#"), h("th", {}, "Họ tên"), hasTeams ? h("th", {}, "Đội") : null, h("th", {}, "Lớp"), h("th", {}, "Trường"), h("th", {}, "SĐT"), h("th", {}, "Email"), h("th", {}, "Mục tiêu"),
        h("th", {}, "Đúng"), h("th", {}, "Điểm"),
        qs.map((q) => h("th", { class: "c", title: toPlain(q.html) }, `C${q.no}`)),
        h("th", {}, ""))),
      h("tbody", {},
        rows.map((r, i) => h("tr", {},
          h("td", {}, i + 1), h("td", {}, r.s.name), hasTeams ? h("td", {}, r.team) : null, h("td", {}, r.s.klass), h("td", {}, r.s.school), h("td", {}, r.s.phone), h("td", {}, r.s.email), h("td", { class: "c" }, r.s.target || ""),
          h("td", { class: "c" }, `${r.right}/${n}`), h("td", { class: "c" }, score10(r, n).toFixed(1)),
          r.res.map((x) => h("td", { class: "c", title: x.fixed ? "Sai ở lần đầu, đã đúng khi hỏi lại" : "" },
            x.c == null ? h("span", { class: "muted" }, "–") : h("span", { class: x.ok ? "y" : "n" }, LETTERS[x.c]),
            x.fixed ? h("span", { class: "y", style: "font-size:11px" }, `→${LETTERS[x.lastC]}`) : null)),
          h("td", {}, h("div", { class: "row", style: "gap:4px;flex-wrap:nowrap" },
            h("button", { class: "btn sm", onclick: () => viewOne(r) }, "Xem"),
            h("button", { class: "btn sm", onclick: () => pdfOne(r) }, "PDF"),
            h("button", { class: "btn sm", onclick: () => emailOne(r) }, "✉")))))),
      h("tfoot", {}, h("tr", {},
        h("td", { colspan: hasTeams ? 10 : 9 }, h("b", {}, "Tỉ lệ đúng từng câu (lần đầu)")),
        qStats.map((s) => h("td", { class: "c" }, s.answered ? `${Math.round((s.right / s.answered) * 100)}%` : "–")),
        h("td", {})),
        qStats.some((s) => s.lastPct != null) ? h("tr", {},
          h("td", { colspan: hasTeams ? 10 : 9 }, h("b", {}, "Sau khi hỏi lại")),
          qStats.map((s) => h("td", { class: "c" }, s.lastPct != null ? h("b", { class: "y" }, `${s.lastPct}%`) : "")),
          h("td", {})) : null));

    body.append(h("div", { class: "card" },
      h("div", { class: "row" },
        h("div", {}, h("h2", { style: "margin:0" }, run.title), h("div", { class: "small muted" }, `${fmtDate(run.startedAt)}${run.endedAt ? ` → ${fmtDate(run.endedAt)}` : " · đang diễn ra"}`)),
        h("div", { class: "spacer" }),
        h("button", { class: "btn sm", onclick: () => load(data.id) }, "↻ Tải lại")),
      h("div", { class: "kpis", style: "margin:14px 0" },
        h("div", { class: "kpi" }, h("div", { class: "v" }, rows.length), h("div", { class: "k" }, "học sinh")),
        h("div", { class: "kpi" }, h("div", { class: "v" }, n), h("div", { class: "k" }, "câu đã hỏi")),
        h("div", { class: "kpi" }, h("div", { class: "v" }, avg.toFixed(1)), h("div", { class: "k" }, "điểm TB (thang 10)"))),
      hardest.length ? h("div", { class: "notice", style: "margin-bottom:14px" },
        h("b", {}, "Câu nhiều bạn sai: "), hardest.map((x) => `Câu ${x.q.no} (${Math.round(x.pct * 100)}% đúng)`).join(", ")) : null,
      h("div", { class: "row", style: "margin-bottom:12px" },
        h("button", { class: "btn primary", onclick: exportXlsx }, "⬇ Tải bảng điểm (Excel)"),
        h("button", { class: "btn primary", onclick: pdfAll }, "⬇ Tải report PDF của tất cả (.zip)"),
        h("button", { class: "btn", onclick: async () => { await copyText(rows.map((r) => r.s.email).filter(Boolean).join(", ")); toast("Đã copy danh sách email"); } }, "Copy tất cả email")),
      rows.length && n ? h("div", { class: "tbl-wrap" }, table) : h("p", { class: "muted" }, "Chưa có dữ liệu (chưa có học sinh hoặc chưa hỏi câu nào)."),
      openQs.length ? h("div", { style: "margin-top:18px" }, h("h3", {}, "💬 Câu trả lời mở"),
        openQs.map((q, k) => h("details", { style: "margin-bottom:8px" },
          h("summary", { style: "cursor:pointer" }, h("b", {}, `Câu ${q.no}: `), toPlain(q.html), ` (${rows.filter((r) => r.opens[k].t != null).length} trả lời)`),
          h("div", { class: "open-list", style: "margin-top:8px" }, rows.filter((r) => r.opens[k].t != null).map((r) =>
            h("div", { class: "open-item" }, h("b", {}, r.s.name), h("div", {}, r.opens[k].t)))))))
        : null,
    ));
  }

  // ---------- Xuất Excel (.xlsx) ----------
  function exportXlsx() {
    const { run, rows, qs, openQs, qStats, hasTeams } = data;
    if (window.DEMO_MODE) return toast("Bản demo không tải file được. Trên web thật sẽ tải về file Excel bảng điểm.", 3500);
    const n = qs.length;
    const head = ["STT", "Họ tên", "Đội", "Lớp", "Trường", "SĐT", "Email", "Mục tiêu cuối kỳ 1", "Số câu đúng", "Tổng số câu", "Điểm (thang 10)", "Câu sai", "Câu không trả lời", "Sửa đúng khi hỏi lại",
      ...qs.map((q) => `Câu ${q.no}`), ...openQs.map((q) => `Câu ${q.no} (mở)`)];
    const aoa = [[run.title], [`Ngày: ${fmtDate(run.startedAt)}`], [], head];
    rows.forEach((r, i) => {
      aoa.push([i + 1, r.s.name, r.team, r.s.klass, r.s.school, String(r.s.phone), r.s.email, r.s.target || "", r.right, n, score10(r, n),
        r.res.filter((x) => x.c != null && !x.ok).map((x) => x.q.no).join(", "),
        r.res.filter((x) => x.c == null).map((x) => x.q.no).join(", "),
        r.res.filter((x) => x.fixed).map((x) => x.q.no).join(", "),
        ...r.res.map((x) => (x.c == null ? "-" : `${LETTERS[x.c]} ${x.ok ? "✓" : "✗"}${x.f != null ? ` (${CONFIDENCE[x.f].label.toLowerCase()})` : ""}${x.fixed ? ` → ${LETTERS[x.lastC]} ✓` : ""}`)),
        ...r.opens.map((o) => o.t || "")]);
    });
    aoa.push([]);
    aoa.push(["", "Đáp án đúng", ...Array(12).fill(""), ...qs.map((q) => (q.correct != null ? LETTERS[q.correct] : ""))]);
    aoa.push(["", "Tỉ lệ đúng (lần đầu)", ...Array(12).fill(""), ...qStats.map((s) => (s.answered ? `${Math.round((s.right / s.answered) * 100)}%` : ""))]);
    if (qStats.some((s) => s.lastPct != null)) aoa.push(["", "Tỉ lệ đúng sau khi hỏi lại", ...Array(12).fill(""), ...qStats.map((s) => (s.lastPct != null ? `${s.lastPct}%` : ""))]);
    const XLSX = window.XLSX;
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [6, 24, 10, 8, 22, 13, 26, 12, 10, 10, 12, 14, 16, 16, ...qs.map(() => 9), ...openQs.map(() => 40)].map((w) => ({ wch: w }));
    if (!hasTeams) ws["!cols"][2] = { wch: 4 };
    const qSheet = XLSX.utils.aoa_to_sheet([["Câu", "Nội dung", "A", "B", "C", "D", "Đáp án", "Tỉ lệ đúng", "Giải thích"],
      ...qs.map((q, k) => [q.no, toPlain(q.html), ...[0, 1, 2, 3].map((i) => (q.options[i] != null ? toPlain(q.options[i]) : "")),
        q.correct != null ? LETTERS[q.correct] : "", qStats[k].answered ? `${Math.round((qStats[k].right / qStats[k].answered) * 100)}%` : "", toPlain(q.explain)])]);
    qSheet["!cols"] = [6, 50, 18, 18, 18, 18, 8, 10, 50].map((w) => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Bảng điểm");
    XLSX.utils.book_append_sheet(wb, qSheet, "Câu hỏi");
    XLSX.writeFile(wb, `${safeName(unaccent(run.title))} - bang diem.xlsx`);
  }

  // ---------- Report từng học sinh ----------
  function buildReport(r) {
    const { run, qs } = data;
    const n = qs.length;
    const el = h("div", { class: "rep" });
    el.append(
      h("div", { class: "rhead" },
        LOGO ? [h("img", { src: logoSrc }), h("span", { class: "sep" })] : null,
        h("div", {}, h("b", {}, BRAND_TITLE), h("small", {}, BRAND_SUB))),
      h("h1", {}, "Kết quả buổi học"),
      h("div", { class: "sub" }, `${run.title} · ${fmtDate(run.startedAt).slice(0, 10)}`),
      h("div", { class: "info" },
        h("div", {}, h("b", {}, "Họ tên: "), r.s.name), h("div", {}, h("b", {}, "Lớp: "), r.s.klass),
        h("div", {}, h("b", {}, "Trường: "), r.s.school), h("div", {}, h("b", {}, "Email: "), r.s.email),
        r.s.target ? h("div", {}, h("b", {}, "Mục tiêu cuối kỳ 1: "), r.s.target) : null,
        r.team ? h("div", {}, h("b", {}, "Đội: "), r.team) : null),
      h("div", { class: "score" },
        h("div", {}, h("b", {}, `${r.right}/${n}`), "câu đúng"),
        h("div", {}, h("b", {}, score10(r, n).toFixed(1)), "điểm (thang 10)"),
        h("div", {}, h("b", {}, r.wrong), "câu sai"),
        h("div", {}, h("b", {}, r.skip), "chưa trả lời"),
        r.fixedN ? h("div", {}, h("b", { style: "color:#05603a" }, r.fixedN), "câu sửa đúng khi hỏi lại") : null),
    );
    const block = (x, kind) => {
      const q = x.q;
      const d = h("div", { class: `rq ${kind}` });
      const qt = h("div", { class: "qt" }, `Câu ${q.no}. `);
      qt.append(richNode(q.html, "span"));
      d.append(qt);
      if (q.image) d.append(h("img", { src: q.image }));
      (q.options || []).forEach((o, i) => {
        const cls = i === q.correct ? "k" : i === x.c ? "x" : "";
        const line = h("div", { class: `ro ${cls}` }, `${LETTERS[i]}. `);
        line.append(richNode(o, "span"));
        if (i === q.correct) line.append("  ✓");
        if (i === x.c && i !== q.correct) line.append("  (bạn chọn)");
        d.append(line);
      });
      d.append(h("div", { class: "verdict", style: `color:${kind === "r" ? "#05603a" : kind === "w" ? "#b42318" : "#475467"}` },
        kind === "r" ? `Bạn chọn ${LETTERS[x.c]} – Đúng` : kind === "w" ? `Bạn chọn ${LETTERS[x.c]} – Sai. Đáp án đúng: ${LETTERS[q.correct]}` : `Bạn chưa trả lời. Đáp án đúng: ${LETTERS[q.correct] ?? "?"}`));
      if (x.f != null) d.append(h("div", { class: "small", style: `color:${x.ok && x.f === 2 ? "#A85500" : "#667085"}` },
        `Độ tự tin bạn chọn: ${CONFIDENCE[x.f].icon} ${CONFIDENCE[x.f].label}${x.ok && x.f === 2 ? " (đúng nhưng còn đoán, nên ôn lại câu này)" : ""}${!x.ok && x.f === 0 ? " (chắc chắn mà chưa đúng, đây là chỗ cần ôn nhất)" : ""}`));
      if (x.fixed) d.append(h("div", { class: "verdict", style: "color:#05603a" }, `✓ Khi được hỏi lại, bạn đã chọn đúng (${LETTERS[x.lastC]}). Tiến bộ ngay trong buổi!`));
      if (q.explain || q.explainImage) {
        const ex = h("div", { class: "ex" }, h("b", {}, "Giải thích: "));
        if (q.explain) ex.append(richNode(q.explain, "span"));
        if (q.explainImage) ex.append(h("img", { src: q.explainImage }));
        d.append(ex);
      }
      return d;
    };
    const wrong = r.res.filter((x) => x.c != null && !x.ok);
    const skip = r.res.filter((x) => x.c == null);
    const right = r.res.filter((x) => x.ok);
    // tiêu đề mục luôn đi cùng câu đầu tiên của mục (không bị tách trang)
    const section = (title, list, kind) => {
      if (!list.length) return;
      el.append(h("div", { class: "keep" }, h("h2", {}, title), block(list[0], kind)));
      list.slice(1).forEach((x) => el.append(block(x, kind)));
    };
    section(`❗ Câu cần xem lại (${wrong.length})`, wrong, "w");
    section(`⏳ Câu chưa trả lời (${skip.length})`, skip, "s");
    section(`✅ Câu đã làm đúng (${right.length})`, right, "r");
    const opens = r.opens.filter((o) => o.t != null);
    if (opens.length) {
      const blk = (o) => h("div", { class: "rq s" }, h("div", { class: "qt" }, `Câu ${o.q.no}. `, richNode(o.q.html, "span")),
        h("div", { class: "ex" }, h("b", {}, "Bạn trả lời: "), o.t));
      el.append(h("div", { class: "keep" }, h("h2", {}, `💬 Câu trả lời mở của bạn (${opens.length})`), blk(opens[0])));
      opens.slice(1).forEach((o) => el.append(blk(o)));
    }
    return el;
  }

  function viewOne(r) {
    const rep = buildReport(r);
    const m = modal(h("div", {},
      h("div", { class: "row", style: "margin-bottom:12px" },
        h("b", {}, r.s.name), h("div", { class: "spacer" }),
        h("button", { class: "btn sm", onclick: () => pdfOne(r) }, "Tải PDF"),
        h("button", { class: "btn sm", onclick: () => emailOne(r) }, "✉ Email"),
        h("button", { class: "btn sm", onclick: () => m.close() }, "Đóng")),
      h("div", { style: "overflow:auto" }, rep)), { wide: true });
  }

  async function makePdf(r) {
    const rep = buildReport(r);
    const holder = h("div", { style: "position:fixed;left:-10000px;top:0" }, rep);
    document.body.appendChild(holder);
    await new Promise((res) => setTimeout(res, 50));
    try {
      return await window.html2pdf().set({
        margin: [8, 6, 8, 6],
        image: { type: "jpeg", quality: 0.9 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff" },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
        pagebreak: { mode: ["css", "legacy"], avoid: [".rq", ".keep"] },
      }).from(rep).outputPdf("blob");
    } finally { holder.remove(); }
  }
  const pdfName = (r) => `${safeName(unaccent(`${r.s.klass} - ${r.s.name}`))}.pdf`;

  async function pdfOne(r) {
    if (window.DEMO_MODE) return toast("Bản demo không tải file được. Trên web thật sẽ tải về file PDF.", 3500);
    toast("Đang tạo PDF…");
    download(await makePdf(r), pdfName(r));
  }

  async function pdfAll() {
    const { rows, run } = data;
    if (window.DEMO_MODE) return toast("Bản demo không tải file được. Trên web thật sẽ tải về file .zip chứa PDF của từng học sinh.", 3500);
    if (!rows.length) return;
    const prog = h("div", {}, "Đang tạo…");
    const m = modal(h("div", {}, h("h2", {}, "Tạo report PDF"), prog));
    const zip = new window.JSZip();
    const used = new Set();
    try {
      for (let i = 0; i < rows.length; i++) {
        prog.textContent = `Đang tạo ${i + 1}/${rows.length}: ${rows[i].s.name}`;
        let name = pdfName(rows[i]);
        while (used.has(name)) name = name.replace(/\.pdf$/, " (2).pdf");
        used.add(name);
        zip.file(name, await makePdf(rows[i]));
      }
      prog.textContent = "Đang nén…";
      const blob = await zip.generateAsync({ type: "blob" });
      download(blob, `${safeName(unaccent(run.title))} - report.zip`);
      m.close();
      toast("Xong! Đã tải file .zip");
    } catch (ex) {
      console.error(ex);
      prog.textContent = `Lỗi: ${ex.message}`;
    }
  }

  // ---------- Email ----------
  function emailText(r) {
    const { run, qs } = data;
    const n = qs.length;
    const L = (i) => (i == null ? "?" : LETTERS[i]);
    const opt = (q, i) => `${L(i)}. ${toPlain(q.options[i])}`;
    const lines = [
      `Chào ${r.s.name},`, "",
      `Đây là kết quả buổi học "${run.title}" ngày ${fmtDate(run.startedAt).slice(0, 10)} của bạn:`,
      `• Làm đúng: ${r.right}/${n} câu (điểm ${score10(r, n).toFixed(1)}/10)${r.s.target ? ` · Mục tiêu cuối kỳ 1 của bạn: ${r.s.target}` : ""}`,
      `• Sai: ${r.wrong} câu · Chưa trả lời: ${r.skip} câu`,
      ...(r.fixedN ? [`• Sửa đúng khi được hỏi lại: ${r.fixedN} câu 👏`] : []), "",
    ];
    const wrong = r.res.filter((x) => !x.ok);
    if (wrong.length) {
      lines.push("CÁC CÂU CẦN XEM LẠI:", "");
      for (const x of wrong) {
        const q = x.q;
        lines.push(`Câu ${q.no}: ${toPlain(q.html)}`);
        lines.push(x.c == null ? "  - Bạn chưa trả lời" : `  - Bạn chọn: ${opt(q, x.c)}`);
        lines.push(`  - Đáp án đúng: ${q.correct != null ? opt(q, q.correct) : "?"}`);
        if (x.fixed) lines.push("  - Khi được hỏi lại, bạn đã chọn đúng ✓");
        if (q.explain) lines.push(`  - Giải thích: ${toPlain(q.explain).replace(/\n/g, " ")}`);
        lines.push("");
      }
    } else lines.push("Bạn đã làm đúng tất cả các câu. Giỏi lắm! 🎉", "");
    if (r.right) lines.push(`Các câu đã làm đúng: ${r.res.filter((x) => x.ok).map((x) => x.q.no).join(", ")}.`, "");
    lines.push("Chi tiết từng câu có trong file PDF đính kèm.", "", BRAND);
    return lines.join("\n");
  }

  function emailOne(r) {
    const text = emailText(r);
    const subject = `Kết quả buổi học: ${data.run.title}`;
    const ta = h("textarea", { style: "width:100%;height:320px;font-size:14px" });
    ta.value = text;
    const m = modal(h("div", {},
      h("h2", {}, `Email cho ${r.s.name}`),
      h("div", { class: "small muted", style: "margin-bottom:8px" }, `Gửi tới: ${r.s.email} · Tiêu đề: ${subject}`),
      ta,
      h("div", { class: "row", style: "margin-top:12px" },
        h("button", { class: "btn primary", onclick: async () => { await copyText(ta.value); toast("Đã copy nội dung"); } }, "Copy nội dung"),
        h("a", { class: "btn", target: "_blank", href: `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(r.s.email)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(text.slice(0, 1800))}` }, "Mở Gmail"),
        h("a", { class: "btn", href: `mailto:${encodeURIComponent(r.s.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text.slice(0, 1800))}` }, "Mở ứng dụng mail"),
        h("button", { class: "btn", onclick: () => pdfOne(r) }, "Tải PDF để đính kèm"),
        h("div", { class: "spacer" }),
        h("button", { class: "btn", onclick: () => m.close() }, "Đóng")),
      text.length > 1800 ? h("p", { class: "small muted" }, "Nội dung dài: nút Mở Gmail/ứng dụng mail chỉ điền được một phần — hãy dùng Copy rồi dán vào email.") : null,
    ));
  }
}
