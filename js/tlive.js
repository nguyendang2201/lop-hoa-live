// Tab "Dạy trực tiếp": bật câu hỏi, đếm giờ, xem thống kê, công bố đáp án
import { h, add, toast, copyText, fmtDate } from "./ui.js";
import { renderRich, richNode, toPlain, LETTERS } from "./richtext.js";
import { STUDENT_URL } from "./config.js";

export function initLive(ctx) {
  const be = ctx.be;
  const root = document.getElementById("tab-live");
  let live = null, run = null, students = {}, answers = {};
  let runSubs = [];
  let subRun = null;
  let preselect = null;
  let projector = localStorage.getItem("gv_projector") !== "0";
  let busy = false;

  ctx.show_live = (setId) => { if (setId) preselect = setId; render(); };
  ctx.onSets.push(() => { if (ctx.current === "live" && !isRunning()) render(); });

  be.listen("live", (v) => {
    live = v;
    const want = live && live.run && live.state !== "ended" ? live.run : null;
    if (want !== subRun) subscribeRun(want);
    if (ctx.current === "live") render();
  });

  function subscribeRun(id) {
    runSubs.forEach((u) => u());
    runSubs = [];
    subRun = id; run = null; students = {}; answers = {};
    if (!id) return;
    runSubs.push(be.listen(`runs/${id}`, (v) => { run = v; rerender(); }));
    runSubs.push(be.listen(`students/${id}`, (v) => { students = v || {}; rerender(); }));
    runSubs.push(be.listen(`answers/${id}`, (v) => { answers = v || {}; rerender(); }));
  }
  let rt;
  function rerender() { if (ctx.current !== "live") return; clearTimeout(rt); rt = setTimeout(render, 60); }

  const isRunning = () => !!(live && live.run && live.state !== "ended");
  const questions = () => (run && run.questions) || [];
  const studentLink = () => { try { if (window.DEMO_LINK) return window.DEMO_LINK; if (STUDENT_URL) return STUDENT_URL; return new URL("index.html", location.href).href; } catch { return "https://ten-web-cua-ban.netlify.app"; } };

  // ---------- Đồng hồ + tự đóng khi hết giờ ----------
  setInterval(() => {
    if (!live || live.state !== "open") return;
    const ms = live.endsAt - be.serverNow();
    const el = document.getElementById("gvTimer");
    if (el) { const s = Math.max(0, Math.ceil(ms / 1000)); el.textContent = `${s}s`; el.classList.toggle("low", s <= 5); }
    if (ms < -300 && !busy) { busy = true; be.update("live", { state: "closed" }).finally(() => { busy = false; }); }
  }, 200);

  // ---------- Hành động ----------
  async function startRun(setId, title) {
    const set = ctx.sets[setId];
    if (!set || !(set.questions || []).length) return alert("Bộ câu hỏi trống.");
    if (isRunning() && !confirm(`Buổi "${live.title}" đang diễn ra. Kết thúc buổi đó và bắt đầu buổi mới?`)) return;
    if (isRunning()) await be.update(`runs/${live.run}`, { endedAt: be.TS });
    const id = be.newKey("runs");
    await be.set(`runs/${id}`, { title, setId, setTitle: set.title || "", questions: set.questions, startedAt: be.TS });
    await be.set("live", { run: id, title, state: "idle", total: set.questions.length });
    toast("Đã bắt đầu buổi học. Gửi link cho học sinh nhé!");
  }

  async function openQuestion(i) {
    const q = questions()[i];
    if (!q) return;
    if (live.state === "open" && live.qid !== q.id && !confirm("Câu hiện tại vẫn đang mở. Đóng nó và bật câu mới?")) return;
    const prev = answers[q.id];
    if (prev && Object.keys(prev).length) {
      if (!confirm(`Câu ${i + 1} đã hỏi rồi (${Object.keys(prev).length} học sinh đã trả lời). Hỏi lại sẽ xóa các câu trả lời cũ của câu này. Tiếp tục?`)) return;
      await be.remove(`answers/${live.run}/${q.id}`);
    }
    const now = be.serverNow();
    await be.update("live", {
      state: "open", qid: q.id, index: i, total: questions().length,
      q: { html: q.html || "", options: q.options || [], image: q.image || "" },
      startedAt: now, endsAt: now + (q.time || 30) * 1000,
      correct: null, explain: null, explainImage: null,
    });
    await be.update(`runs/${live.run}/asked/${q.id}`, { index: i, at: now });
  }

  async function closeNow() { await be.update("live", { state: "closed", endsAt: be.serverNow() }); }
  async function addTime(sec) { await be.update("live", { endsAt: live.endsAt + sec * 1000 }); }
  async function reveal() {
    const q = questions()[live.index];
    if (!q) return;
    if (q.correct == null) return alert("Câu này chưa có đáp án đúng trong bộ câu hỏi.");
    await be.update("live", { state: "revealed", correct: q.correct, explain: q.explain || "", explainImage: q.explainImage || "", endsAt: Math.min(live.endsAt, be.serverNow()) });
  }
  async function backToWait() { await be.update("live", { state: "idle", qid: null, q: null, correct: null, explain: null, explainImage: null }); }
  async function endRun() {
    if (!confirm("Kết thúc buổi học? Học sinh sẽ thấy màn hình kết thúc và bạn có thể xem report.")) return;
    const id = live.run;
    await be.update(`runs/${id}`, { endedAt: be.TS });
    await be.update("live", { state: "ended", qid: null, q: null });
    ctx.goto("report", id);
  }

  // ---------- Vẽ giao diện ----------
  function render() {
    root.innerHTML = "";
    if (!isRunning()) return renderSetup();
    if (!run) return root.append(h("div", { class: "card muted" }, "Đang tải…"));
    renderRunning();
  }

  function renderSetup() {
    const ids = Object.keys(ctx.sets).sort((a, b) => (ctx.sets[b].updatedAt || 0) - (ctx.sets[a].updatedAt || 0));
    const sel = h("select", {}, ids.map((id) => {
      const o = h("option", { value: id }, `${ctx.sets[id].title} (${(ctx.sets[id].questions || []).length} câu)`);
      if (id === preselect) o.selected = true;
      return o;
    }));
    const d = new Date();
    const title = h("input", { type: "text", placeholder: "VD: Lớp 10 tối thứ 5 – Bài Nguyên tử" });
    const setTitle = () => { const s = ctx.sets[sel.value]; title.value = `${s ? s.title : "Buổi học"} – ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`; };
    sel.addEventListener("change", setTitle);
    setTitle();
    add(root,
      live && live.state === "ended" ? h("div", { class: "notice", style: "margin-bottom:14px" },
        `Buổi "${live.title}" đã kết thúc. `, h("a", { href: "#", onclick: (e) => { e.preventDefault(); ctx.goto("report", live.run); } }, "Xem report →")) : null,
      h("div", { class: "card", style: "max-width:620px" },
        h("h2", {}, "Bắt đầu buổi học mới"),
        ids.length ? [
          h("label", { class: "field" }, h("span", {}, "Bộ câu hỏi"), sel),
          h("label", { class: "field" }, h("span", {}, "Tên buổi học (hiện trên report)"), title),
          h("button", { class: "btn primary big", onclick: () => startRun(sel.value, title.value.trim() || "Buổi học") }, "▶ Bắt đầu buổi học"),
          h("p", { class: "small muted" }, "Sau khi bắt đầu, gửi link cho học sinh vào. Câu hỏi chỉ hiện khi bạn bấm Bật."),
        ] : h("p", { class: "muted" }, "Chưa có bộ câu hỏi nào. Vào tab 📚 Bộ câu hỏi để tạo."),
      ),
    );
  }

  function statsFor(q) {
    const a = answers[q.id] || {};
    const counts = [0, 0, 0, 0];
    let n = 0;
    for (const uid in a) { if (a[uid] && a[uid].c != null) { counts[a[uid].c]++; n++; } }
    return { counts, n };
  }

  function renderRunning() {
    const qs = questions();
    const nStudents = Object.keys(students).length;
    const asked = run.asked || {};
    const lastAskedIdx = Math.max(-1, ...Object.values(asked).map((x) => x.index));
    let nextIdx = qs.findIndex((q, i) => i > lastAskedIdx && !asked[q.id]);
    if (nextIdx < 0) nextIdx = qs.findIndex((q) => !asked[q.id]);

    // Cột trái
    const link = studentLink();
    const left = h("div", {},
      h("div", { class: "card", style: "margin-bottom:14px" },
        h("div", { class: "row" }, h("span", { class: "pill live" }, "● ĐANG DIỄN RA"), h("div", { class: "spacer" }),
          h("button", { class: "btn sm danger", onclick: endRun }, "Kết thúc buổi")),
        h("h2", { style: "margin-top:10px" }, run.title),
        h("div", { class: "small muted" }, "Link cho học sinh:"),
        h("div", { class: "row", style: "margin:4px 0 10px" },
          h("input", { type: "text", value: link, readonly: true, style: "flex:1;font-size:13px;padding:6px 8px", onclick: (e) => e.target.select() }),
          h("button", { class: "btn sm", onclick: async () => { await copyText(link); toast("Đã copy link"); } }, "Copy")),
        h("details", {},
          h("summary", { style: "cursor:pointer" }, h("b", {}, `${nStudents} học sinh đã vào lớp`)),
          h("ol", { class: "small", style: "max-height:220px;overflow:auto;margin:6px 0 0;padding-left:22px" },
            Object.values(students).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0)).map((s) => h("li", {}, `${s.name} · ${s.klass} · ${s.school}`)))),
      ),
      h("div", { class: "card" },
        h("h3", {}, "Danh sách câu hỏi"),
        h("div", { class: "list" }, qs.map((q, i) => {
          const isCur = live.qid === q.id;
          const st = statsFor(q);
          return h("div", { class: `live-q ${isCur ? "current" : ""}` },
            h("b", {}, `${i + 1}`),
            h("div", { class: "txt", title: toPlain(q.html) }, toPlain(q.html) || "(ảnh)"),
            isCur && live.state === "open" ? h("span", { class: "pill live" }, "đang mở")
              : asked[q.id] ? h("span", { class: "pill ok" }, `${st.n} trả lời`) : null,
            h("button", { class: "btn sm", onclick: () => openQuestion(i) }, asked[q.id] ? "Hỏi lại" : "Bật"));
        })),
      ),
    );

    // Cột phải
    const right = h("div", { class: "card" });
    if (!live.qid || live.state === "idle") {
      add(right,
        h("div", { class: "wait" },
          h("h2", {}, "Học sinh đang ở màn hình chờ"),
          h("p", { class: "muted" }, `${nStudents} học sinh trong lớp · đã hỏi ${Object.keys(asked).length}/${qs.length} câu`),
          nextIdx >= 0 ? h("button", { class: "btn primary big", onclick: () => openQuestion(nextIdx) }, `▶ Bật câu ${nextIdx + 1}`)
            : h("p", {}, "Đã hỏi hết các câu. Bấm “Kết thúc buổi” để xem report."),
        ),
      );
    } else {
      const q = qs[live.index];
      const st = statsFor(q);
      const showKey = !projector || live.state === "revealed";
      const max = Math.max(1, ...st.counts);
      const colors = ["var(--A)", "var(--B)", "var(--C)", "var(--D)"];
      const stateText = { open: "Đang nhận câu trả lời", closed: "Đã hết giờ", revealed: "Đã công bố đáp án" }[live.state];

      add(right,
        h("div", { class: "q-head" },
          h("div", { class: "q-num" }, `Câu ${live.index + 1} / ${qs.length}`),
          h("span", { class: `pill ${live.state === "open" ? "live" : live.state === "revealed" ? "ok" : ""}` }, stateText),
          live.state === "open" ? h("div", { class: "timer", id: "gvTimer" }, "") : null),
        richNode(q.html, "div", "q-text"),
        q.image ? h("img", { src: q.image, class: "q-img", style: "max-height:240px" }) : null,
        h("div", { class: "kpis", style: "margin:6px 0 4px" },
          h("div", { class: "kpi" }, h("div", { class: "v" }, `${st.n}/${nStudents}`), h("div", { class: "k" }, "đã trả lời")),
          showKey && q.correct != null && st.n ? h("div", { class: "kpi" }, h("div", { class: "v" }, `${Math.round((st.counts[q.correct] / st.n) * 100)}%`), h("div", { class: "k" }, "trả lời đúng")) : null),
        h("div", { class: "dist" }, (q.options || []).map((o, i) => {
          const pct = st.n ? Math.round((st.counts[i] / st.n) * 100) : 0;
          const ok = showKey && q.correct === i;
          return h("div", { class: `d ${ok ? "isok" : ""}` },
            h("div", { class: "L", style: `background:${colors[i]}` }, LETTERS[i]),
            h("div", {},
              h("div", { class: "small", style: "margin-bottom:2px" }, richNode(o, "span"), ok ? h("b", { style: "color:var(--ok)" }, "  ✓ đáp án đúng") : null),
              h("div", { class: "track" }, h("div", { class: "fill", style: `width:${(st.counts[i] / max) * 100}%;background:${colors[i]}` }))),
            h("div", { class: "small", style: "text-align:right" }, h("b", {}, st.counts[i]), ` (${pct}%)`));
        })),
        h("div", { class: "row", style: "margin-top:16px" },
          live.state === "open" ? [
            h("button", { class: "btn", onclick: () => addTime(10) }, "+10 giây"),
            h("button", { class: "btn", onclick: closeNow }, "⏹ Dừng sớm"),
          ] : null,
          live.state !== "revealed" ? h("button", { class: "btn primary big", onclick: reveal }, "👁 Hiện đáp án") : null,
          live.state === "revealed" && nextIdx >= 0 ? h("button", { class: "btn primary big", onclick: () => openQuestion(nextIdx) }, `▶ Bật câu ${nextIdx + 1}`) : null,
          live.state !== "open" ? h("button", { class: "btn", onclick: backToWait }, "Về màn hình chờ") : null,
          h("div", { class: "spacer" }),
          h("label", { class: "small row", style: "gap:6px", title: "Bật khi bạn chia sẻ màn hình này lên Zoom" },
            h("input", { type: "checkbox", checked: projector, onchange: (e) => { projector = e.target.checked; localStorage.setItem("gv_projector", projector ? "1" : "0"); render(); } }),
            "Ẩn đáp án đúng tới khi công bố (khi share màn hình)")),
        live.state === "revealed" && q.explain ? h("div", { class: "explain" }, h("b", { class: "h" }, "Giải thích"), richNode(q.explain)) : null,
      );
    }
    root.append(h("div", { class: "grid2" }, left, right));
  }
}
