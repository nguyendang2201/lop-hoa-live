// Tab "Dạy trực tiếp": bật câu hỏi, đếm giờ, thống kê, công bố đáp án
// + chế độ đội, gọi ngẫu nhiên, câu hỏi mở, so sánh trước – sau khi hỏi lại
import { h, add, toast, copyText, modal } from "./ui.js";
import { richNode, toPlain, escapeHtml, LETTERS } from "./richtext.js";
import { STUDENT_URL } from "./config.js";
import { TEAMS, attemptKey, REACTIONS, CONFIDENCE } from "./teams.js";

export function initLive(ctx) {
  const be = ctx.be;
  const root = document.getElementById("tab-live");
  let live = null, run = null, students = {}, answers = {}, reactions = {};
  let seenReact = null;
  let runSubs = [];
  let subRun = null;
  let preselect = null;
  let projector = localStorage.getItem("gv_projector") !== "0";
  let showNames = false;
  let teamN = 4;
  let busy = false;

  ctx.show_live = (setId) => { if (setId) preselect = setId; render(); };
  ctx.onSets.push(() => { if (ctx.current === "live" && !isRunning()) render(); });

  be.listen("live", (v) => {
    live = v;
    const want = live && live.run && live.state !== "ended" ? live.run : null;
    if (want !== subRun) subscribeRun(want);
    if (ctx.current === "live") rerender();
  });

  function subscribeRun(id) {
    runSubs.forEach((u) => u());
    runSubs = [];
    subRun = id; run = null; students = {}; answers = {}; reactions = {}; seenReact = null;
    if (!id) return;
    runSubs.push(be.listen(`reactions/${id}`, onReactions));
    runSubs.push(be.listen(`runs/${id}`, (v) => { run = v; rerender(); }));
    runSubs.push(be.listen(`students/${id}`, (v) => { students = v || {}; autoAssignTeams(); rerender(); }));
    runSubs.push(be.listen(`answers/${id}`, (v) => { answers = v || {}; rerender(); }));
  }
  let rt;
  function rerender() { if (ctx.current !== "live") return; clearTimeout(rt); rt = setTimeout(render, 60); }

  const isRunning = () => !!(live && live.run && live.state !== "ended");
  const questions = () => (run && run.questions) || [];
  const isOpenQ = (q) => q && q.type === "open";
  const studentLink = () => { try { if (window.DEMO_LINK) return window.DEMO_LINK; if (STUDENT_URL) return STUDENT_URL; return new URL("index.html", location.href).href; } catch { return "https://ten-web-cua-ban.netlify.app"; } };

  // ---------- Thả cảm xúc: bay lên ở góc phải + bộ đếm 2 phút gần nhất ----------
  const floatLayer = document.createElement("div");
  floatLayer.className = "float-layer";
  document.body.appendChild(floatLayer);
  function onReactions(v) {
    reactions = v || {};
    const keys = Object.keys(reactions);
    if (seenReact === null) { seenReact = new Set(keys); paintReactStrip(); return; } // lần đầu: không phát lại cảm xúc cũ
    for (const k of keys) {
      if (seenReact.has(k)) continue;
      seenReact.add(k);
      const r = reactions[k];
      if (!r || !REACTIONS[r.e] || ctx.current !== "live") continue;
      const sp = document.createElement("span");
      sp.textContent = REACTIONS[r.e].icon;
      sp.style.left = `${Math.random() * 110}px`;
      floatLayer.appendChild(sp);
      setTimeout(() => sp.remove(), 3300);
    }
    paintReactStrip();
  }
  function reactCounts() {
    const since = be.serverNow() - 120000;
    const c = [0, 0, 0, 0];
    for (const r of Object.values(reactions)) if (r && r.at >= since && c[r.e] != null) c[r.e]++;
    return c;
  }
  function reactStripEl() {
    const el = h("div", { class: "react-strip", id: "reactStrip" });
    fillStrip(el);
    return el;
  }
  function fillStrip(el) {
    const c = reactCounts();
    el.innerHTML = "";
    add(el, h("span", { class: "small muted" }, "Cảm xúc 2 phút qua:"),
      REACTIONS.map((r, i) => h("span", { class: `rc ${i === 1 && c[1] >= 3 ? "hot" : ""}`, title: r.label }, `${r.icon} ${c[i]}`)));
  }
  function paintReactStrip() { const el = document.getElementById("reactStrip"); if (el) fillStrip(el); }
  setInterval(paintReactStrip, 10000);

  // ---------- Đồng hồ + tự đóng khi hết giờ ----------
  setInterval(() => {
    if (!live || live.state !== "open") return;
    const ms = live.endsAt - be.serverNow();
    const el = document.getElementById("gvTimer");
    if (el) { const s = Math.max(0, Math.ceil(ms / 1000)); el.textContent = `${s}s`; el.classList.toggle("low", s <= 5); }
    if (ms < -300 && !busy) { busy = true; be.update("live", { state: "closed" }).finally(() => { busy = false; }); }
  }, 200);

  // ---------- Bắt đầu / kết thúc buổi ----------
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

  async function endRun() {
    if (!confirm("Kết thúc buổi học? Học sinh sẽ thấy màn hình kết thúc và bạn có thể xem report.")) return;
    const id = live.run;
    await be.update(`runs/${id}`, { endedAt: be.TS });
    await be.update("live", { state: "ended", qid: null, qkey: null, q: null, called: null });
    ctx.goto("report", id);
  }

  // ---------- Câu hỏi (kể cả hỏi lại nhiều lần) ----------
  async function openQuestion(i, qOverride) {
    const q = qOverride || questions()[i];
    if (!q) return;
    if (live.state === "open" && live.qid !== q.id && !confirm("Câu hiện tại vẫn đang mở. Đóng nó và bật câu mới?")) return;
    const prev = run && run.asked && run.asked[q.id];
    const attempt = prev ? (prev.attempts || 1) + 1 : 1;
    if (prev && !confirm(`Hỏi lại câu ${i + 1} (lần ${attempt})? Kết quả các lần trước vẫn được giữ để so sánh.`)) return;
    const now = be.serverNow();
    await be.update("live", {
      state: "open", qid: q.id, qkey: attemptKey(q.id, attempt), attempt, index: i, total: Math.max(questions().length, i + 1),
      q: { type: isOpenQ(q) ? "open" : "choice", html: q.html || "", options: q.options || [], image: q.image || "" },
      startedAt: now, endsAt: now + (q.time || 30) * 1000,
      correct: null, explain: null, explainImage: null,
    });
    await be.update(`runs/${live.run}/asked/${q.id}`, prev ? { index: i, attempts: attempt, lastAt: now } : { index: i, at: now, attempts: 1 });
  }

  async function closeNow() { await be.update("live", { state: "closed", endsAt: be.serverNow() }); }
  async function addTime(sec) { await be.update("live", { endsAt: live.endsAt + sec * 1000 }); }
  async function reveal() {
    const q = questions()[live.index];
    if (!q) return;
    if (q.correct == null) return alert("Câu này chưa có đáp án đúng trong bộ câu hỏi.");
    await be.update(`runs/${live.run}/asked/${q.id}`, { revealed: true });
    const scores = live.teamsN ? computeTeamScores({ ...(run.asked || {}), [q.id]: { ...(run.asked || {})[q.id], revealed: true } }) : null;
    await be.update("live", { state: "revealed", correct: q.correct, explain: q.explain || "", explainImage: q.explainImage || "",
      endsAt: Math.min(live.endsAt, be.serverNow()), teamScores: scores });
  }
  async function backToWait() { await be.update("live", { state: "idle", qid: null, qkey: null, q: null, correct: null, explain: null, explainImage: null }); }

  // ---------- Câu hỏi mở soạn nhanh tại chỗ ----------
  function askOpenDialog() {
    const ta = h("textarea", { rows: 3, placeholder: "VD: Phần nào hôm nay bạn vẫn chưa chắc?", style: "width:100%" });
    const sel = h("select", {}, [60, 90, 120, 180, 300].map((s) => { const o = h("option", { value: s }, `${s} giây`); if (s === 120) o.selected = true; return o; }));
    const m = modal(h("div", {},
      h("h2", {}, "💬 Hỏi câu mở"),
      h("p", { class: "small muted", style: "margin-top:-6px" }, "Học sinh gõ câu trả lời ngắn (tối đa 200 ký tự). Không chấm điểm, câu trả lời có trong report."),
      ta,
      h("div", { class: "row", style: "margin-top:12px" }, h("span", { class: "small" }, "Thời gian"), sel, h("div", { class: "spacer" }),
        h("button", { class: "btn", onclick: () => m.close() }, "Hủy"),
        h("button", { class: "btn primary", onclick: async () => {
          const text = ta.value.trim();
          if (!text) return ta.focus();
          const i = questions().length;
          const q = { id: be.newKey("q").slice(-10), type: "open", html: escapeHtml(text).replace(/\n/g, "<br>"), options: [], correct: null, explain: "", image: "", explainImage: "", time: +sel.value };
          m.close();
          await be.set(`runs/${live.run}/questions/${i}`, q);
          await openQuestion(i, q);
        } }, "Gửi cho cả lớp")),
    ));
    setTimeout(() => ta.focus(), 50);
  }

  // ---------- Chế độ đội ----------
  const teamOf = () => (live && live.teamOf) || {};
  function membersOf(t, m = teamOf()) { return Object.keys(m).filter((u) => m[u] === t && students[u]); }

  async function splitTeams(n) {
    const uids = Object.keys(students);
    if (uids.length < n) return alert(`Mới có ${uids.length} học sinh trong lớp, chưa đủ để chia ${n} đội.`);
    if (live.teamsN && !confirm("Chia lại đội từ đầu? Điểm các đội sẽ tính lại theo đội mới.")) return;
    for (let i = uids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [uids[i], uids[j]] = [uids[j], uids[i]]; }
    const map = {};
    uids.forEach((u, i) => { map[u] = i % n; });
    await be.update(`runs/${live.run}`, { teamsN: n, teamOf: map });
    await be.update("live", { teamsN: n, teamOf: map, teamScores: computeTeamScores(run.asked || {}, map, n) });
    toast(`Đã chia ${n} đội`);
  }
  async function stopTeams() {
    if (!confirm("Tắt chế độ đội?")) return;
    await be.update("live", { teamsN: null, teamOf: null, teamScores: null });
    await be.update(`runs/${live.run}`, { teamsN: null });
  }
  let assigning = false;
  async function autoAssignTeams() {
    // học sinh vào muộn: tự xếp vào đội đang ít người nhất
    if (!live || !live.teamsN || assigning) return;
    const m = teamOf();
    const missing = Object.keys(students).filter((u) => m[u] == null);
    if (!missing.length) return;
    assigning = true;
    const size = Array.from({ length: live.teamsN }, (_, t) => membersOf(t).length);
    const upd = {};
    for (const u of missing) { const t = size.indexOf(Math.min(...size)); upd[u] = t; size[t]++; }
    try {
      await be.update("live/teamOf", upd);
      await be.update(`runs/${live.run}/teamOf`, upd);
    } finally { assigning = false; }
  }
  function computeTeamScores(asked, map = teamOf(), n = live.teamsN || 0) {
    // điểm mỗi câu = % thành viên trả lời đúng ở lần hỏi đầu tiên (không trả lời = sai)
    const pts = Array(n).fill(0);
    for (const q of questions()) {
      if (isOpenQ(q) || q.correct == null || !asked[q.id] || !asked[q.id].revealed) continue;
      const a = answers[q.id] || {};
      for (let t = 0; t < n; t++) {
        const mem = membersOf(t, map);
        if (!mem.length) continue;
        const ok = mem.filter((u) => a[u] && a[u].c === q.correct).length;
        pts[t] += (ok / mem.length) * 100;
      }
    }
    return pts.map((p) => Math.round(p));
  }

  // ---------- Gọi ngẫu nhiên ----------
  function callRandom(onlyWrong) {
    let pool = Object.keys(students);
    const q = live.qid ? questions()[live.index] : null;
    if (onlyWrong) {
      if (!q || isOpenQ(q) || q.correct == null) return toast("Chọn “chỉ bạn sai” khi đang có câu trắc nghiệm.");
      const a = answers[live.qkey || live.qid] || {};
      pool = pool.filter((u) => a[u] && a[u].c !== q.correct);
      if (!pool.length) return toast("Không có bạn nào chọn sai câu này 🎉");
    }
    if (!pool.length) return toast("Chưa có học sinh nào trong lớp.");
    const called = (run && run.called) || {};
    const fresh = pool.filter((u) => !called[u]);
    const pickFrom = fresh.length ? fresh : pool;
    const winner = pickFrom[Math.floor(Math.random() * pickFrom.length)];

    const nameEl = h("div", { class: "call-name" }, "…");
    const metaEl = h("div", { class: "call-meta" }, "");
    const again = h("button", { class: "btn", disabled: true, onclick: () => { m.close(); callRandom(onlyWrong); } }, "🎲 Gọi bạn khác");
    const m = modal(h("div", { class: "call-box" },
      h("div", { class: "small muted" }, onlyWrong ? "Gọi ngẫu nhiên · bạn chọn sai câu này" : "Gọi ngẫu nhiên"),
      nameEl, metaEl,
      h("div", { class: "row", style: "justify-content:center;margin-top:18px" }, again, h("button", { class: "btn primary", onclick: () => m.close() }, "Xong"))));
    const names = pool.map((u) => students[u].name);
    let k = 0;
    const spin = setInterval(() => { nameEl.textContent = names[k++ % names.length]; }, 70);
    setTimeout(async () => {
      clearInterval(spin);
      const s = students[winner];
      nameEl.textContent = s.name;
      nameEl.classList.add("done");
      const t = live.teamsN && teamOf()[winner] != null ? TEAMS[teamOf()[winner]].name : "";
      metaEl.textContent = [s.klass, s.school, t].filter(Boolean).join(" · ");
      again.disabled = false;
      await be.update("live", { called: { uid: winner, name: s.name, at: be.serverNow() } });
      await be.update(`runs/${live.run}/called`, { [winner]: (called[winner] || 0) + 1 });
    }, 1800);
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

  function statsFor(key) {
    const a = answers[key] || {};
    const counts = [0, 0, 0, 0];
    const conf = [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
    let n = 0;
    const texts = [];
    for (const uid in a) {
      const x = a[uid];
      if (!x) continue;
      if (x.c != null) { counts[x.c]++; n++; if (x.f != null && conf[x.c][x.f] != null) conf[x.c][x.f]++; }
      if (x.t != null) { texts.push({ uid, t: x.t, at: x.at }); n++; }
    }
    texts.sort((p, q) => p.at - q.at);
    return { counts, n, texts, conf };
  }
  const pctRight = (q, key) => { const s = statsFor(key); return s.n ? Math.round((s.counts[q.correct] / s.n) * 100) : null; };

  function teamPanel() {
    const box = h("div", { class: "card", style: "margin-bottom:14px" });
    if (!live.teamsN) {
      const sel = h("select", { style: "width:auto", onchange: (e) => { teamN = +e.target.value; } },
        [2, 3, 4, 5, 6].map((n) => { const o = h("option", { value: n }, `${n} đội`); if (n === teamN) o.selected = true; return o; }));
      add(box, h("h3", {}, "👥 Chế độ đội"),
        h("p", { class: "small muted", style: "margin:-4px 0 10px" }, "Điểm mỗi câu = % thành viên của đội trả lời đúng (lần hỏi đầu tiên)."),
        h("div", { class: "row" }, sel, h("button", { class: "btn", onclick: () => splitTeams(teamN) }, "Chia đội")));
      return box;
    }
    const scores = live.teamScores || Array(live.teamsN).fill(0);
    const order = scores.map((s, t) => ({ s, t })).sort((a, b) => b.s - a.s);
    const max = Math.max(1, ...scores);
    add(box,
      h("div", { class: "row", style: "flex-wrap:nowrap" }, h("h3", { style: "margin:0;flex:1" }, "👥 Điểm đội"),
        h("button", { class: "btn sm", onclick: () => splitTeams(live.teamsN) }, "Chia lại"),
        h("button", { class: "btn sm", onclick: stopTeams }, "Tắt")),
      h("div", { class: "teamboard", style: "margin-top:10px" }, order.map(({ s, t }) => h("div", { class: "tb-row" },
        h("span", { class: "tb-dot", style: `background:${TEAMS[t].color}` }),
        h("span", { class: "tb-name", title: `${membersOf(t).length} bạn` }, TEAMS[t].name),
        h("span", { class: "tb-bar" }, h("i", { style: `width:${(s / max) * 100}%;background:${TEAMS[t].color}` })),
        h("b", { class: "tb-pts" }, s)))),
      h("details", { style: "margin-top:8px" }, h("summary", { class: "small", style: "cursor:pointer" }, "Xem thành viên"),
        Array.from({ length: live.teamsN }, (_, t) => h("div", { class: "small", style: "margin-top:4px" },
          h("b", { style: `color:${TEAMS[t].color}` }, `${TEAMS[t].name} (${membersOf(t).length}): `), membersOf(t).map((u) => students[u].name).join(", ") || "—"))));
    return box;
  }

  function actionsPanel() {
    const wrongOnly = h("input", { type: "checkbox" });
    return h("div", { class: "card", style: "margin-bottom:14px" },
      h("h3", {}, "Hoạt động lớp"),
      h("div", { class: "act-btns" },
        h("button", { class: "btn", onclick: () => callRandom(wrongOnly.checked) }, "🎲 Gọi ngẫu nhiên"),
        h("button", { class: "btn", onclick: askOpenDialog }, "💬 Hỏi câu mở")),
      h("label", { class: "small row", style: "gap:6px;margin-top:8px" }, wrongOnly, "Chỉ gọi bạn chọn sai câu đang hỏi"));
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
            Object.values(students).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0)).map((s) => h("li", {}, `${s.name} · ${s.klass} · ${s.school}${s.target ? ` · 🎯 ${s.target}` : ""}`)))),
      ),
      actionsPanel(),
      teamPanel(),
      h("div", { class: "card" },
        h("h3", {}, "Danh sách câu hỏi"),
        h("div", { class: "list" }, qs.map((q, i) => {
          const isCur = live.qid === q.id;
          const a = asked[q.id];
          const st = a ? statsFor(attemptKey(q.id, a.attempts || 1)) : null;
          return h("div", { class: `live-q ${isCur ? "current" : ""}` },
            h("b", {}, `${i + 1}`),
            h("div", { class: "txt", title: toPlain(q.html) }, isOpenQ(q) ? "💬 " : "", toPlain(q.html) || "(ảnh)"),
            isCur && live.state === "open" ? h("span", { class: "pill live" }, "đang mở")
              : a ? h("span", { class: "pill ok" }, `${st.n} trả lời${(a.attempts || 1) > 1 ? ` · lần ${a.attempts}` : ""}`) : null,
            h("button", { class: "btn sm", onclick: () => openQuestion(i) }, a ? "Hỏi lại" : "Bật"));
        })),
      ),
    );

    // Cột phải
    const right = h("div", { class: "card" });
    const projToggle = h("label", { class: "small row", style: "gap:6px", title: "Bật khi bạn chia sẻ màn hình này lên Zoom" },
      h("input", { type: "checkbox", checked: projector, onchange: (e) => { projector = e.target.checked; localStorage.setItem("gv_projector", projector ? "1" : "0"); render(); } }),
      "Ẩn đáp án đúng tới khi công bố (khi share màn hình)");

    if (!live.qid || live.state === "idle" || !qs[live.index]) {
      add(right,
        reactStripEl(),
        h("div", { class: "wait" },
          h("h2", {}, "Học sinh đang ở màn hình chờ"),
          h("p", { class: "muted" }, `${nStudents} học sinh trong lớp · đã hỏi ${Object.keys(asked).length}/${qs.length} câu`),
          nextIdx >= 0 ? h("button", { class: "btn primary big", onclick: () => openQuestion(nextIdx) }, `▶ Bật câu ${nextIdx + 1}`)
            : h("p", {}, "Đã hỏi hết các câu. Bấm “Kết thúc buổi” để xem report."),
        ),
      );
    } else if (isOpenQ(qs[live.index])) {
      const q = qs[live.index];
      const st = statsFor(live.qkey || live.qid);
      add(right,
        reactStripEl(),
        h("div", { class: "q-head" },
          h("div", { class: "q-num" }, `Câu ${live.index + 1} · 💬 câu hỏi mở${live.attempt > 1 ? ` · lần ${live.attempt}` : ""}`),
          h("span", { class: `pill ${live.state === "open" ? "live" : ""}` }, live.state === "open" ? "Đang nhận câu trả lời" : "Đã đóng"),
          live.state === "open" ? h("div", { class: "timer", id: "gvTimer" }, "") : null),
        richNode(q.html, "div", "q-text"),
        q.image ? h("img", { src: q.image, class: "q-img", style: "max-height:240px" }) : null,
        h("div", { class: "row", style: "margin:6px 0 10px" },
          h("div", { class: "kpi" }, h("div", { class: "v" }, `${st.n}/${nStudents}`), h("div", { class: "k" }, "đã trả lời")),
          h("div", { class: "spacer" }),
          h("label", { class: "small row", style: "gap:6px" },
            h("input", { type: "checkbox", checked: showNames, onchange: (e) => { showNames = e.target.checked; render(); } }), "Hiện tên học sinh")),
        h("div", { class: "open-list" }, st.texts.length ? st.texts.map((x) => h("div", { class: "open-item" },
          showNames && students[x.uid] ? h("b", {}, students[x.uid].name) : null, h("div", {}, x.t)))
          : h("div", { class: "muted small" }, "Chưa có câu trả lời nào.")),
        h("div", { class: "row", style: "margin-top:16px" },
          live.state === "open" ? [
            h("button", { class: "btn", onclick: () => addTime(30) }, "+30 giây"),
            h("button", { class: "btn primary", onclick: closeNow }, "⏹ Đóng câu hỏi"),
          ] : [
            nextIdx >= 0 ? h("button", { class: "btn primary big", onclick: () => openQuestion(nextIdx) }, `▶ Bật câu ${nextIdx + 1}`) : null,
            h("button", { class: "btn", onclick: backToWait }, "Về màn hình chờ"),
          ]),
        q.explain ? h("details", { style: "margin-top:12px" }, h("summary", { class: "small", style: "cursor:pointer" }, "Gợi ý trả lời (chỉ bạn thấy)"), richNode(q.explain)) : null,
      );
    } else {
      const q = qs[live.index];
      const key = live.qkey || live.qid;
      const st = statsFor(key);
      const showKey = !projector || live.state === "revealed";
      const max = Math.max(1, ...st.counts);
      const colors = ["var(--A)", "var(--B)", "var(--C)", "var(--D)"];
      const stateText = { open: "Đang nhận câu trả lời", closed: "Đã hết giờ", revealed: "Đã công bố đáp án" }[live.state];
      const attempts = live.attempt || 1;
      const compare = attempts > 1 && showKey && q.correct != null
        ? h("div", { class: "compare" }, h("b", {}, "So sánh các lần hỏi: "),
          Array.from({ length: attempts }, (_, k) => {
            const p = pctRight(q, attemptKey(q.id, k + 1));
            return h("span", { class: `cmp ${k + 1 === attempts ? "now" : ""}` }, `Lần ${k + 1}: ${p == null ? "–" : `${p}%`}`);
          }).flatMap((el, k) => (k ? [h("span", { class: "arrow" }, "→"), el] : [el])))
        : null;

      add(right,
        reactStripEl(),
        h("div", { class: "q-head" },
          h("div", { class: "q-num" }, `Câu ${live.index + 1} / ${qs.length}${attempts > 1 ? ` · lần ${attempts}` : ""}`),
          h("span", { class: `pill ${live.state === "open" ? "live" : live.state === "revealed" ? "ok" : ""}` }, stateText),
          live.state === "open" ? h("div", { class: "timer", id: "gvTimer" }, "") : null),
        richNode(q.html, "div", "q-text"),
        q.image ? h("img", { src: q.image, class: "q-img", style: "max-height:240px" }) : null,
        h("div", { class: "kpis", style: "margin:6px 0 4px" },
          h("div", { class: "kpi" }, h("div", { class: "v" }, `${st.n}/${nStudents}`), h("div", { class: "k" }, "đã trả lời")),
          showKey && q.correct != null && st.n ? h("div", { class: "kpi" }, h("div", { class: "v" }, `${Math.round((st.counts[q.correct] / st.n) * 100)}%`), h("div", { class: "k" }, "trả lời đúng")) : null),
        compare,
        showKey && q.correct != null && st.conf[q.correct].some(Boolean) ? (() => {
          const cc = st.conf[q.correct]; const tot = st.counts[q.correct] || 1;
          const guess = Math.round((cc[2] / tot) * 100);
          return h("div", { class: `compare`, title: "Tính trên các bạn chọn đúng và có bấm độ tự tin" },
            h("b", {}, "Trong số chọn đúng: "), CONFIDENCE.map((c, f) => h("span", { class: "cmp" }, `${c.icon} ${Math.round((cc[f] / tot) * 100)}% ${c.label.toLowerCase()}`)),
            guess >= 30 ? h("span", { style: "color:var(--bad);font-weight:600" }, " · nhiều bạn còn đoán, nên giảng lại") : null);
        })() : null,
        h("div", { class: "dist" }, (q.options || []).map((o, i) => {
          const pct = st.n ? Math.round((st.counts[i] / st.n) * 100) : 0;
          const ok = showKey && q.correct === i;
          return h("div", { class: `d ${ok ? "isok" : ""}` },
            h("div", { class: "L", style: `background:${colors[i]}` }, LETTERS[i]),
            h("div", {},
              h("div", { class: "small", style: "margin-bottom:2px" }, richNode(o, "span"), ok ? h("b", { style: "color:var(--ok)" }, "  ✓ đáp án đúng") : null),
              h("div", { class: "track" }, h("div", { class: "fill", style: `width:${(st.counts[i] / max) * 100}%;background:${colors[i]}` })),
              st.conf[i].some(Boolean) ? h("div", { class: "conf-line" }, CONFIDENCE.map((c, f) => `${c.icon} ${st.conf[i][f]}`).join("   ")) : null),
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
          projToggle),
        live.state === "revealed" && q.explain ? h("div", { class: "explain" }, h("b", { class: "h" }, "Giải thích"), richNode(q.explain)) : null,
      );
    }
    root.append(h("div", { class: "grid2" }, left, right));
  }
}
