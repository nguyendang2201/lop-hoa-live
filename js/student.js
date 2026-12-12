import { createBackend, isConfigured } from "./backend.js";
import { BRAND } from "./config.js";
import { renderBrand } from "./brand.js";
import { renderRich, LETTERS, escapeHtml } from "./richtext.js";
import { TEAMS, MAX_OPEN_LEN, REACTIONS, CONFIDENCE } from "./teams.js";

// Khi nhúng vào LadiPage, giao diện nằm trong Shadow DOM (window.__LHL_ROOT)
const ROOT = window.__LHL_ROOT || document;
const $ = (id) => ROOT.getElementById(id);
renderBrand($("brand"));
document.title = `${BRAND} · Lớp học`;

const PKEY = "hs_profile_v1";
let profile = null;
try { profile = JSON.parse(localStorage.getItem(PKEY) || "null"); } catch { profile = null; }

if (!isConfigured()) { $("cfgWarn").classList.remove("hidden"); $("loginBtn").disabled = true; }
const be = isConfigured() ? createBackend("hocsinh") : null;

let live = null;
let registeredFor = null;   // run đã ghi thông tin
let stopLive = null;
let stopMine = null;
let mineKey = null;
let myChoice = null;        // đáp án đã gửi thành công (từ server)
let myText = null;          // câu trả lời mở đã gửi
let lastCalledAt = 0;
let pending = null;         // đáp án đang gửi
let myConf = null;          // độ tự tin: 0 chắc chắn · 1 phân vân · 2 đoán
let celebrated = null;      // đã hiện hiệu ứng cho lần công bố nào
let streak = 0, streakRun = null;
const FIELDS = ["name", "klass", "school", "phone", "email", "target"];
let renderedQid = null;
let tick = null;

function show(id) {
  for (const s of ["scrLogin", "scrWait", "scrQ", "scrEnd"]) $(s).classList.toggle("hidden", s !== id);
}

// ---------- Đăng nhập ----------
const form = $("loginForm");
if (profile) for (const k of FIELDS) form.elements[k].value = profile[k] || "";

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const v = Object.fromEntries(FIELDS.map((k) => [k, form.elements[k].value.trim().replace(/\s+/g, " ")]));
  const err = (m) => { $("loginErr").textContent = m; };
  if (v.name.length < 2) return err("Bạn nhập họ và tên nhé.");
  if (!v.klass) return err("Bạn nhập lớp nhé.");
  if (!v.school) return err("Bạn nhập tên trường nhé.");
  const digits = v.phone.replace(/\D/g, "");
  if (digits.length < 9 || digits.length > 11) return err("Số điện thoại chưa đúng.");
  v.phone = digits;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return err("Email chưa đúng.");
  const tg = parseFloat(v.target.replace(",", "."));
  if (!(tg >= 0 && tg <= 10)) return err("Điểm mục tiêu là một số từ 0 đến 10 nhé (VD: 8,5).");
  v.target = String(Math.round(tg * 100) / 100).replace(".", ",");
  err("");
  $("loginBtn").disabled = true;
  try {
    if (!be.uid()) await be.signInAnon();
    profile = v;
    localStorage.setItem(PKEY, JSON.stringify(v));
    registeredFor = null;
    enter();
  } catch (ex) {
    console.error(ex);
    err("Không kết nối được. Kiểm tra mạng rồi thử lại.");
  } finally { $("loginBtn").disabled = false; }
});

$("changeInfo").addEventListener("click", (e) => {
  e.preventDefault();
  if (stopLive) { stopLive(); stopLive = null; }
  clearMine();
  $("me").classList.add("hidden");
  show("scrLogin");
});

function enter() {
  $("meName").textContent = `${profile.name} · ${profile.klass}`;
  $("me").classList.remove("hidden");
  show("scrWait");
  if (stopLive) stopLive();
  stopLive = be.listen("live", onLive);
}

// tự vào lại khi tải lại trang
if (be) {
  let first = true;
  be.onAuth((u) => {
    if (!first) return;
    first = false;
    if (u && profile && profile.target) enter();   // thiếu điểm mục tiêu thì hiện lại form để điền
  });
}

// ---------- Theo dõi trạng thái lớp ----------
async function register(run) {
  registeredFor = run;
  try {
    await be.set(`students/${run}/${be.uid()}`, { ...profile, joinedAt: be.TS });
  } catch (e) { console.error(e); registeredFor = null; }
}

function clearMine() {
  if (stopMine) stopMine();
  stopMine = null; mineKey = null; myChoice = null; myText = null; pending = null; myConf = null;
}

function onLive(v) {
  live = v;
  if (!live || !live.run) {
    renderedQid = null;
    $("waitTitle").textContent = "Chưa có buổi học nào đang mở";
    $("waitSub").textContent = "Khi thầy/cô bắt đầu buổi học, trang này sẽ tự cập nhật.";
    return show("scrWait");
  }
  if (live.state === "ended") { clearMine(); renderedQid = null; $("calledBox").classList.add("hidden"); $("reactBar").classList.add("hidden"); return show("scrEnd"); }
  if (registeredFor !== live.run) register(live.run);
  if (streakRun !== live.run) { streakRun = live.run; streak = 0; }
  $("reactBar").classList.remove("hidden");
  paintTeam();
  paintCalled();

  if (live.state === "idle" || !live.qid || !live.q) {
    renderedQid = null;
    clearMine();
    $("waitTitle").textContent = "Đang chờ câu hỏi…";
    $("waitSub").textContent = "Thầy/cô sẽ bật câu hỏi trong lúc giảng. Bạn cứ giữ trang này mở nhé.";
    return show("scrWait");
  }

  const key = `${live.run}/${QK()}/${live.startedAt}`;
  if (mineKey !== key) {
    clearMine();
    mineKey = key;
    stopMine = be.listen(`answers/${live.run}/${QK()}/${be.uid()}`, (a) => {
      // chỉ tính câu trả lời của lần bật hiện tại
      const fresh = a && a.at >= live.startedAt - 5000;
      myChoice = fresh && a.c != null ? a.c : null;
      myText = fresh && a.t != null ? a.t : null;
      myConf = fresh && a.f != null ? a.f : null;
      if (pending != null && myChoice === pending) pending = null;
      paint();
    });
  }
  if (renderedQid !== key) buildQuestion();
  show("scrQ");
  paint();
}

function buildQuestion() {
  renderedQid = mineKey;
  const q = live.q;
  $("qNum").textContent = `Câu ${live.index + 1}${live.total ? ` / ${live.total}` : ""}`;
  renderRich($("qText"), q.html || "");
  const img = $("qImg");
  if (q.image) { img.src = q.image; img.classList.remove("hidden"); } else img.classList.add("hidden");
  const box = $("opts");
  box.innerHTML = "";
  const isOpenQ = q.type === "open";
  box.classList.toggle("hidden", isOpenQ);
  $("openBox").classList.toggle("hidden", !isOpenQ);
  if (isOpenQ) { $("openText").value = ""; $("openCount").textContent = `0/${MAX_OPEN_LEN}`; }
  (isOpenQ ? [] : q.options || []).forEach((h, i) => {
    const b = document.createElement("button");
    b.className = "opt"; b.dataset.i = i; b.type = "button";
    b.innerHTML = `<span class="L">${LETTERS[i]}</span><span class="T"></span><span class="tag"></span>`;
    renderRich(b.querySelector(".T"), h);
    b.addEventListener("click", () => choose(i));
    box.appendChild(b);
  });
  if (tick) clearInterval(tick);
  tick = setInterval(paintTimer, 200);
}

function remaining() {
  if (!live || live.state !== "open") return 0;
  return Math.max(0, live.endsAt - be.serverNow());
}
function isOpen() { return live && live.state === "open" && remaining() > 0; }

async function choose(i) {
  if (!isOpen()) return;
  pending = i;
  paint();
  try {
    const v = { c: i, at: be.TS };
    if (myConf != null) v.f = myConf;
    await be.set(`answers/${live.run}/${QK()}/${be.uid()}`, v);
  } catch (e) {
    console.warn(e);
    pending = null;
    paint();
    flashStatus("Hết giờ — đáp án không được ghi nhận.");
  }
}

const QK = () => live.qkey || live.qid;
const isOpenNow = () => live && live.q && live.q.type === "open";

$("openText").addEventListener("input", () => { $("openCount").textContent = `${$("openText").value.length}/${MAX_OPEN_LEN}`; });
$("openSend").addEventListener("click", async () => {
  const t = $("openText").value.trim().slice(0, MAX_OPEN_LEN);
  if (!t || !isOpen()) return;
  $("openSend").disabled = true;
  try { await be.set(`answers/${live.run}/${QK()}/${be.uid()}`, { t, at: be.TS }); }
  catch (e) { console.warn(e); flashStatus("Hết giờ — câu trả lời không được ghi nhận."); }
  finally { $("openSend").disabled = false; }
});
$("calledOk").addEventListener("click", () => $("calledBox").classList.add("hidden"));

// ---------- Độ tự tin ----------
$("confBox").querySelectorAll("button").forEach((b) => b.addEventListener("click", async () => {
  const f = +b.dataset.f;
  const c = pending != null ? pending : myChoice;
  if (c == null || !isOpen()) return;
  myConf = f; paint();
  try { await be.set(`answers/${live.run}/${QK()}/${be.uid()}`, { c, f, at: be.TS }); }
  catch (e) { console.warn(e); }
}));

// ---------- Thả cảm xúc (không hiện tên) ----------
let reactCooldown = 0;
$("reactBar").querySelectorAll("button").forEach((b) => b.addEventListener("click", async () => {
  if (!live || !live.run || live.state === "ended" || Date.now() < reactCooldown) return;
  reactCooldown = Date.now() + 3000;
  const bar = $("reactBar");
  bar.classList.add("cool");
  setTimeout(() => bar.classList.remove("cool"), 3000);
  const e = +b.dataset.e;
  const pop = document.createElement("span");
  pop.className = "react-pop"; pop.textContent = REACTIONS[e].icon;
  b.appendChild(pop); setTimeout(() => pop.remove(), 900);
  try { await be.set(`reactions/${live.run}/${be.newKey(`reactions/${live.run}`)}`, { e, uid: be.uid(), at: be.TS }); }
  catch (err) { console.warn(err); }
}));

// ---------- Hiệu ứng khi công bố đáp án ----------
const PRAISE = ["Chính xác! 🎉", "Quá đỉnh! ✨", "Chuẩn luôn! 💯", "Tuyệt vời! 🌟", "Đúng rồi, giỏi lắm! 👏"];
const CHEER = ["Chưa đúng, không sao, sai đâu ôn đó nhé 💪", "Gần rồi! Xem giải thích bên dưới nha 👇", "Câu này nhiều bạn nhầm lắm, đọc kỹ giải thích nhé 📖"];
const pickOne = (a) => a[Math.floor(Math.random() * a.length)];
let revealMsg = null;
function confetti() {
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = $("confetti");
  const colors = ["#F59A1F", "#2B3691", "#C92A2A", "#2BB24C", "#F89524"];
  box.innerHTML = "";
  for (let i = 0; i < 46; i++) {
    const p = document.createElement("i");
    p.style.left = `${Math.random() * 100}%`;
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = `${Math.random() * 0.4}s`;
    p.style.animationDuration = `${1.6 + Math.random() * 1.2}s`;
    p.style.transform = `rotate(${Math.random() * 360}deg)`;
    box.appendChild(p);
  }
  setTimeout(() => { box.innerHTML = ""; }, 3200);
}
function onReveal(chosen) {
  if (celebrated === mineKey) return;
  celebrated = mineKey;
  if (chosen != null && chosen === live.correct) {
    streak += 1;
    confetti();
    revealMsg = { cls: "ok", text: myConf === 2 ? "Đúng rồi! Nhưng bạn đã đoán, đọc kỹ giải thích để lần sau chắc chắn nhé 🎲→🎯" : pickOne(PRAISE) };
  } else {
    streak = 0;
    revealMsg = chosen == null ? null
      : { cls: "bad", text: myConf === 0 ? `Bạn đã chắc chắn mà chưa đúng, đây là chỗ đáng ôn nhất! Đáp án đúng là ${LETTERS[live.correct]}` : `${pickOne(CHEER)} · Đáp án đúng là ${LETTERS[live.correct]}` };
  }
}

function paintTeam() {
  const b = $("teamBadge");
  const t = live && live.teamsN && live.teamOf ? live.teamOf[be.uid()] : null;
  if (t == null || !TEAMS[t]) { b.classList.add("hidden"); return; }
  b.textContent = TEAMS[t].name;
  b.style.background = TEAMS[t].color;
  b.classList.remove("hidden");
}
function paintCalled() {
  const c = live && live.called;
  if (!c || c.at <= lastCalledAt) return;
  lastCalledAt = c.at;
  if (c.uid === be.uid() && be.serverNow() - c.at < 60000) {
    $("calledBox").classList.remove("hidden");
    try { navigator.vibrate && navigator.vibrate(200); } catch { /* bỏ qua */ }
  }
}
function paintTeamBoard(show) {
  const el = $("teamBoard");
  const scores = live && live.teamsN && live.teamScores;
  if (!show || !scores) { el.classList.add("hidden"); return; }
  const mine = live.teamOf ? live.teamOf[be.uid()] : null;
  const max = Math.max(1, ...scores);
  el.innerHTML = "<h3>👥 Bảng điểm đội</h3>" + scores.map((s, t) => ({ s, t })).sort((a, b) => b.s - a.s).map(({ s, t }) =>
    `<div class="tb-row ${t === mine ? "mine" : ""}"><span class="tb-dot" style="background:${TEAMS[t].color}"></span>`
    + `<span class="tb-name">${escapeHtml(TEAMS[t].name)}${t === mine ? " <small>(đội bạn)</small>" : ""}</span>`
    + `<span class="tb-bar"><i style="width:${(s / max) * 100}%;background:${TEAMS[t].color}"></i></span><b class="tb-pts">${s}</b></div>`).join("");
  el.classList.remove("hidden");
}

let flashMsg = null;
function flashStatus(m) { flashMsg = m; paint(); setTimeout(() => { flashMsg = null; paint(); }, 2500); }

function paintTimer() {
  if (!live) return;
  const t = $("timer"), bar = $("bar"), fill = $("barFill");
  if (live.state === "open") {
    const ms = remaining();
    const total = Math.max(1, live.endsAt - live.startedAt);
    const s = Math.ceil(ms / 1000);
    t.textContent = `${s}s`;
    t.classList.toggle("low", s <= 5);
    bar.classList.toggle("low", s <= 5);
    fill.style.width = `${(ms / total) * 100}%`;
    bar.classList.remove("hidden");
    if (ms <= 0 && !$("opts").classList.contains("locked")) paint();
  } else {
    t.textContent = "";
    bar.classList.add("hidden");
  }
}

function paint() {
  if (!live || !live.q || $("scrQ").classList.contains("hidden") && live.state === "idle") return;
  paintTimer();
  const open = isOpen();
  const revealed = live.state === "revealed";
  const chosen = pending != null ? pending : myChoice;
  const box = $("opts");
  box.classList.toggle("locked", !open);
  box.classList.toggle("revealed", revealed);
  if (revealed) onReveal(chosen);
  else if (celebrated !== mineKey) revealMsg = null;
  const cb = $("confBox");
  cb.classList.toggle("hidden", !(open && chosen != null));
  cb.querySelectorAll("button").forEach((b) => b.classList.toggle("on", +b.dataset.f === myConf));
  [...box.children].forEach((b, i) => {
    b.disabled = !open;
    b.classList.toggle("chosen", chosen === i);
    b.classList.toggle("correct", revealed && live.correct === i);
    b.classList.toggle("wrong", revealed && chosen === i && live.correct !== i);
    const tag = b.querySelector(".tag");
    tag.textContent = revealed && live.correct === i ? "✓ Đúng" : revealed && chosen === i ? "Bạn chọn" : "";
  });

  const st = $("status");
  let cls = "info", msg = "";
  if (isOpenNow()) {
    $("openText").disabled = !open;
    $("openSend").disabled = !open;
    $("openSend").textContent = myText != null ? "Gửi lại" : "Gửi";
    if (flashMsg) { cls = "bad"; msg = flashMsg; }
    else if (open) msg = myText != null ? "Đã gửi ✓ · có thể sửa và gửi lại trước khi hết giờ" : "Gõ câu trả lời rồi bấm Gửi";
    else { cls = "neutral"; msg = myText != null ? "Đã đóng câu hỏi · Cảm ơn bạn đã chia sẻ!" : "Đã đóng câu hỏi · Bạn chưa gửi câu trả lời"; }
    st.className = `status ${cls}`; st.textContent = msg; st.classList.remove("hidden");
    $("explain").classList.add("hidden");
    paintTeamBoard(false);
    return;
  }
  const L = (i) => LETTERS[i];
  if (flashMsg) { cls = "bad"; msg = flashMsg; }
  else if (open) msg = chosen == null ? "Chọn một đáp án" : `Bạn đã chọn ${L(chosen)}${myConf != null ? ` · ${CONFIDENCE[myConf].icon}` : ""} · có thể đổi trước khi hết giờ`;
  else if (live.state === "open" || live.state === "closed") {
    cls = "neutral";
    msg = chosen == null ? "Hết giờ · Bạn chưa trả lời câu này" : `Hết giờ · Bạn chọn ${L(chosen)}. Chờ thầy/cô công bố đáp án…`;
  } else if (revealed) {
    if (chosen == null) { cls = "neutral"; msg = `Bạn không trả lời · Đáp án đúng là ${L(live.correct)}`; }
    else if (revealMsg) { cls = revealMsg.cls; msg = revealMsg.text; }
    else if (chosen === live.correct) { cls = "ok"; msg = "Chính xác! 🎉"; }
    else { cls = "bad"; msg = `Chưa đúng · Đáp án đúng là ${L(live.correct)}`; }
    if (chosen === live.correct && streak >= 2) msg += ` · 🔥 ${streak} câu đúng liên tiếp`;
  }
  st.className = `status ${cls}`;
  st.textContent = msg;
  st.classList.toggle("hidden", !msg);

  const ex = $("explain");
  const hasEx = revealed && (live.explain || live.explainImage);
  ex.classList.toggle("hidden", !hasEx);
  if (hasEx && ex.dataset.k !== mineKey) {
    ex.dataset.k = mineKey;
    renderRich($("explainText"), live.explain || "");
    const ei = $("explainImg");
    if (live.explainImage) { ei.src = live.explainImage; ei.classList.remove("hidden"); } else ei.classList.add("hidden");
  }
  if (!hasEx) ex.dataset.k = "";
  paintTeamBoard(revealed);
}
