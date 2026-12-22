"use strict";
/* Agenda Escola Vitória — app real (Supabase). Três perfis: professora, responsável e diretora. */
const CFG = window.APP_CONFIG;
const sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
const $app = document.getElementById("app");
const LOGO = "icons/logo.jpg";
const COLORS = ["#E53935", "#2EA84A", "#1F4FC4", "#F061A8", "#F59E0B", "#8e44ad"];

/* ---------- datas e utilitários ---------- */
const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const addDays = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return iso(d); };
let TODAY = iso(new Date());
const fmtDay = s => new Date(s + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
const fmtShort = s => new Date(s + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
const fmtTime = t => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const isWeekend = s => [0, 6].includes(new Date(s + "T12:00:00").getDay());
const prevSchoolDay = s => { let d = addDays(s, -1); while (isWeekend(d)) d = addDays(d, -1); return d; };
const nextSchoolDay = s => { let d = addDays(s, 1); while (isWeekend(d)) d = addDays(d, 1); return d > TODAY ? TODAY : d; };
const first = n => String(n).split(" ")[0];
const ini = n => String(n).replace(/^Prof\.\s*/, "").trim()[0] || "?";
const colorOf = id => COLORS[[...String(id)].reduce((a, c) => a + c.charCodeAt(0), 0) % 6];

/* ---------- opções da agenda ---------- */
const HUMOR = [["😄", "Feliz"], ["🙂", "Tranquilo"], ["😢", "Chorou"], ["😴", "Sonolento"]];
const COMEU = ["Comeu tudo", "Comeu bem", "Comeu pouco", "Não comeu"];
const SONO = ["Não dormiu", "Até 1h", "1h a 2h", "Mais de 2h"];
const LEVAR = ["Fralda", "Lenço umedecido", "Muda de roupa", "Pomada", "Leite", "Mamadeira lavada"];
const humorEmoji = h => (HUMOR.find(x => x[1] === h) || ["–"])[0];
const isDone = e => !!(e && e.humor && e.almoco && e.atividades);

/* ---------- estado ---------- */
let S = null;       // dados carregados do banco
let me = null;      // meu acesso (papel, turma…)
let sess = null;    // visão atual
let ui = {};        // estado de interface
let booting = true;
let installEvt = null;

const ent = (date, sid) => S.entries[date + "|" + sid];
const stu = id => S.students.find(s => s.id === id);
const cls = id => S.classes.find(c => c.id === id);
const teacherOf = clsId => S.teachers.find(t => t.cls === clsId) || { id: clsId, name: "Sem professora", cls: clsId, has: false, color: "#999" };

function toast(m) {
  document.querySelectorAll(".toast").forEach(x => x.remove());
  const t = document.createElement("div"); t.className = "toast"; t.textContent = m; document.body.appendChild(t);
  setTimeout(() => t.remove(), 2600);
}
function errMsg(e) {
  const m = (e && (e.message || e.error_description)) || "";
  if (e instanceof TypeError || /fetch|network/i.test(m)) return "Sem conexão com a internet. Tente de novo.";
  if (/permission|row-level|Sem permiss/i.test(m)) return "Você não tem permissão para isso.";
  return m || "Algo deu errado. Tente de novo.";
}
/* executa uma chamada ao banco; mostra erro em toast e devolve null se falhar */
async function run(promise, okMsg) {
  try {
    const r = await promise;
    if (r.error) throw r.error;
    if (okMsg) toast(okMsg);
    return r;
  } catch (e) { toast(errMsg(e)); return null; }
}

/* ---------- carregar dados ---------- */
async function fetchAll(make) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make().range(from, from + 999);
    if (error) return { data: null, error };
    out.push(...data);
    if (data.length < 1000) break;
  }
  return { data: out, error: null };
}
async function loadAll() {
  TODAY = iso(new Date());
  const isParent = me && me.papel === "responsavel";
  const since = addDays(TODAY, isParent ? -120 : -10), sinceMsg = addDays(TODAY, -120);
  const r = await Promise.all([
    sb.from("turmas").select("*").order("ordem"),
    fetchAll(() => sb.from("alunos").select("*").order("nome").order("id")),
    fetchAll(() => sb.from("agendas").select("*").gte("data", since).order("id")),
    sb.from("avisos").select("*").order("criado_em", { ascending: false }).limit(60),
    fetchAll(() => sb.from("avisos_lidos").select("*").order("lido_em").order("aviso_id")),
    fetchAll(() => sb.from("mensagens").select("*").gte("criado_em", sinceMsg + "T00:00:00").order("criado_em").order("id")),
    sb.from("lembretes").select("*").eq("data", TODAY),
    fetchAll(() => sb.from("acessos").select("*").order("criado_em").order("id")),
  ]);
  const bad = r.find(x => x.error); if (bad) throw bad.error;
  const [tu, al, ag, av, lid, ms, le, ac] = r.map(x => x.data);

  const classes = tu.map(t => ({ id: t.id, name: t.nome, prof: t.professora_nome, aux: t.auxiliar_nome }));
  const teachers = classes.map((c, i) => ({
    id: c.id, cls: c.id, has: !!c.prof, color: COLORS[i % 6], aux: c.aux ? (/^aux/i.test(c.aux) ? c.aux : "Aux. " + c.aux) : "",
    name: c.prof ? (/^prof/i.test(c.prof) ? c.prof : "Prof. " + c.prof) : "Sem professora",
  }));
  const respByAluno = {}; ac.filter(a => a.papel === "responsavel" && a.aluno_id).forEach(a => respByAluno[a.aluno_id] = a);
  const students = al.map(a => ({ id: a.id, name: a.nome, cls: a.turma_id, color: colorOf(a.id), code: respByAluno[a.id]?.codigo || "", accessId: respByAluno[a.id]?.id }));
  const profAc = {}, auxAc = {}; ac.filter(a => a.papel === "professora").forEach(a => profAc[a.turma_id] = a); ac.filter(a => a.papel === "auxiliar").forEach(a => auxAc[a.turma_id] = a);
  const entries = {};
  ag.forEach(e => entries[e.data + "|" + e.aluno_id] = {
    humor: e.humor || "", almoco: e.almoco || "", lanche: e.lanche || "", soneca: e.soneca || "", higiene: e.higiene || "",
    atividades: e.atividades || "", saude: e.saude || "", recado: e.recado || "", turma: e.turma_recado || "",
    levar: e.levar || [], at: Date.parse(e.atualizado_em), ciente: !!e.ciente,
  });
  const readMap = {}; lid.forEach(l => (readMap[l.aviso_id] = readMap[l.aviso_id] || []).push(l.acesso_id));
  const avisos = av.map(a => ({ id: a.id, text: a.texto, to: a.turma_id || "all", at: Date.parse(a.criado_em), readBy: readMap[a.id] || [] }));
  const messages = ms.map(m => ({ id: m.id, sid: m.aluno_id, from: m.de === "prof" ? "prof" : "pai", text: m.texto, at: Date.parse(m.criado_em), seen: m.lida }));
  const lembretes = {}; le.forEach(l => lembretes[l.turma_id] = Date.parse(l.criado_em));
  S = { classes, teachers, students, entries, avisos, messages, lembretes, profAc, auxAc };
}

async function start(uid) {
  const { data, error } = await sb.from("acessos").select("*").eq("user_id", uid).maybeSingle();
  if (error || !data) throw error || new Error("Acesso não encontrado");
  me = data;
  await loadAll();
  reconcile();
}
function reconcile() {
  if (me.papel === "diretora") sess = { role: "director" };
  else if (me.papel === "professora" || me.papel === "auxiliar") sess = { role: "teacher", id: me.turma_id };
  else {
    const ids = S.students.map(s => s.id);
    sess = { role: "parent", ids, cur: ids.includes(sess?.cur) ? sess.cur : ids[0] };
  }
}
async function boot() {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (session) await start(session.user.id);
  } catch (e) {
    await sb.auth.signOut().catch(() => {}); sess = null; me = null; ui.err = "Sua sessão expirou. Entre novamente com o código.";
  }
  booting = false; render();
}
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT" && sess && !ui.leaving) { S = null; me = null; sess = null; ui = { err: "Sua sessão terminou. Entre novamente." }; document.getElementById("modal")?.remove(); render(); } });
function isAuthErr(e) { return e && (e.status === 401 || e.code === "PGRST301" || /jwt|expired|not authenticated/i.test(e.message || "")); }
async function refresh() {
  if (!sess || document.hidden) return;
  try { await loadAll(); reconcile(); } catch (e) { if (isAuthErr(e)) { await sb.auth.signOut().catch(() => {}); } return; }
  const a = document.activeElement;
  const typing = a && ["INPUT", "TEXTAREA", "SELECT"].includes(a.tagName) && $app.contains(a);
  if (!ui.form && !typing && !document.getElementById("modal")) render();
  if (ui.chat) {
    const mine = sess.role === "teacher" ? "prof" : "pai";
    if (S.messages.some(m => m.sid === ui.chat && m.from !== mine && !m.seen)) markRead(ui.chat);
    drawChat();
  }
}
setInterval(refresh, 15000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });

/* ---------- login / sair ---------- */
async function login() {
  const code = (document.getElementById("code").value || "").trim();
  if (!code) { ui.err = "Digite o código de acesso."; render(); return; }
  ui.busy = true; ui.err = null; render();
  try {
    const r = await fetch(CFG.url + "/functions/v1/entrar", { method: "POST", headers: { "Content-Type": "application/json", apikey: CFG.key }, body: JSON.stringify({ codigo: code }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erro || "Não foi possível entrar.");
    const { error } = await sb.auth.setSession({ access_token: j.access_token, refresh_token: j.refresh_token });
    if (error) throw error;
    const { data: { user } } = await sb.auth.getUser();
    await start(user.id);
    ui = { cur: sess.cur };
  } catch (e) { ui.err = errMsg(e); sess = null; me = null; }
  ui.busy = false; render();
}
async function logout() {
  ui.leaving = true;
  await sb.auth.signOut().catch(() => {});
  S = null; me = null; sess = null; ui = {}; document.getElementById("modal")?.remove(); render();
}

/* ---------- componentes ---------- */
function header(title, sub) {
  return `<div class="top"><img class="logo" src="${LOGO}" alt=""><div><h2>${esc(title)}</h2><small>${esc(sub)}</small></div><div class="sp"></div><button class="out" onclick="logout()">Sair</button></div><div class="rainbow"></div>`;
}
function tabs(items, cur, key) {
  return `<nav class="tabs">${items.map(([id, e, l, n]) => `<button class="${cur === id ? "on" : ""}" onclick="ui.${key}='${id}';render()"><span class="e">${e}</span>${l}${n ? `<span class="dot">${n}</span>` : ""}</button>`).join("")}</nav>`;
}
function datebar() {
  const d = ui.date || TODAY;
  return `<div class="datebar"><button aria-label="Dia anterior" onclick="ui.date=prevSchoolDay('${d}');render()">‹</button><div>${fmtDay(d)}<small>${d === TODAY ? "Hoje" : "Dia anterior"}</small></div><button aria-label="Próximo dia" ${d === TODAY ? "disabled" : ""} onclick="ui.date=nextSchoolDay('${d}');render()">›</button></div>`;
}
const footer = `<div class="foot">Escola de Educação Infantil Vitória · Qualidade e responsabilidade</div>`;
function modal(html, closeFn) {
  let m = document.getElementById("modal"); if (!m) { m = document.createElement("div"); m.id = "modal"; document.body.appendChild(m); }
  m.innerHTML = `<div class="sheet-bg" onclick="if(event.target===this)${closeFn || "closeModal()"}"><div class="sheet">${html}</div></div>`;
}
function closeModal() { document.getElementById("modal")?.remove(); ui.chat = null; ui.form = null; }
async function copyText(txt) {
  try { await navigator.clipboard.writeText(txt); return true; } catch (e) { return false; }
}

/* ---------- login (tela inicial) ---------- */
function loginView() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent), standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  let inst = "";
  if (!standalone) {
    if (installEvt) inst = `<div class="install row"><span style="font-size:26px">📲</span><div class="grow"><b>Instale o app</b><div class="muted">Fica na tela inicial do celular.</div></div><button class="btn sm blue" onclick="doInstall()">Instalar</button></div>`;
    else if (ios) inst = `<div class="install">📲 <b>Para instalar no iPhone:</b> toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.</div>`;
  }
  const head = `<div class="login"><img src="${LOGO}" alt="Escola de Educação Infantil Vitória"><h1>Agenda Escolar</h1><p class="sub">Onde o amor ensina e os valores crescem</p>`;
  const err = ui.err ? `<div class="err">${esc(ui.err)}</div>` : "";
  const btn = (fn, txt, busyTxt) => `<div style="margin-top:14px"><button class="btn full" ${ui.busy ? "disabled" : ""} onclick="${fn}">${ui.busy ? busyTxt : txt}</button></div>`;
  const inp = (id, label, type, extra) => `<div class="lbl" style="margin-top:12px">${label}</div><input type="${type}" id="${id}" ${extra || ""}>`;
  if (ui.mode === "dir") {
    return head + `<div class="picker" style="margin-top:6px"><button class="back" onclick="setMode(null)">‹ Voltar</button><h3>Entrada da direção</h3>
    ${inp("dmail", "E-mail", "email", `autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(ui.email || "")}" oninput="ui.email=this.value"`)}
    ${inp("dpass", "Senha", "password", `autocomplete="current-password" onkeydown="if(event.key==='Enter')dirLogin()"`)}
    ${err}${btn("dirLogin()", "Entrar", "Entrando…")}
    <p class="muted" style="margin-top:14px;font-size:13px">Primeira vez aqui? <button class="back" style="margin:0;font-size:13px" onclick="setMode('setup')">Criar meu acesso da direção</button></p></div>${inst}</div>`;
  }
  if (ui.mode === "setup") {
    return head + `<div class="picker" style="margin-top:6px"><button class="back" onclick="setMode('dir')">‹ Voltar</button><h3>Primeiro acesso da direção</h3>
    <p class="muted" style="margin:6px 0 0">Use o código inicial que você recebeu uma única vez. Depois disso você entra só com e-mail e senha, e o código deixa de funcionar.</p>
    ${inp("scode", "Código inicial", "text", `autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="VIT-0000-0000" value="${esc(ui.scode || "")}" oninput="ui.scode=this.value" style="text-transform:uppercase;font-weight:800;letter-spacing:.08em"`)}
    ${inp("smail", "Seu e-mail", "email", `autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(ui.email || "")}" oninput="ui.email=this.value"`)}
    ${inp("spass", "Crie uma senha (mínimo 8 caracteres)", "password", `autocomplete="new-password"`)}
    ${inp("spass2", "Repita a senha", "password", `autocomplete="new-password" onkeydown="if(event.key==='Enter')dirSetup()"`)}
    ${err}${btn("dirSetup()", "Criar acesso", "Salvando…")}</div>${inst}</div>`;
  }
  return head + `<div class="picker" style="margin-top:6px"><h3>Entrar</h3><p class="muted" style="margin:6px 0 12px">Digite o código de acesso entregue pela escola. Ele já mostra a sua tela: professora, auxiliar ou responsável.</p>
  <input type="text" id="code" placeholder="VIT-0000-0000" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(ui.code || "")}" oninput="ui.code=this.value" style="text-transform:uppercase;font-weight:800;letter-spacing:.08em;font-size:18px" onkeydown="if(event.key==='Enter')login()">
  ${err}${btn("login()", "Entrar", "Entrando…")}
  <p class="muted" style="margin-top:12px;font-size:12px">Perdeu o código? Peça à secretaria da escola.</p></div>
  <button class="back" style="margin-top:16px" onclick="setMode('dir')">👑 Sou da direção (entrar com e-mail e senha)</button>${inst}</div>`;
}
function setMode(m) { ui.mode = m; ui.err = null; render(); }
async function afterAuth() {
  const { data: { user } } = await sb.auth.getUser();
  await start(user.id);
  ui = { cur: sess.cur };
}
async function dirLogin() {
  const email = (document.getElementById("dmail").value || "").trim(), pass = document.getElementById("dpass").value;
  if (!email || !pass) { ui.err = "Digite o e-mail e a senha."; render(); return; }
  ui.busy = true; ui.err = null; ui.email = email; render();
  try {
    const { error } = await sb.auth.signInWithPassword({ email, password: pass });
    if (error) throw new Error(/invalid|credentials/i.test(error.message) ? "E-mail ou senha incorretos." : error.message);
    await afterAuth();
    if (sess.role !== "director") { await logout(); ui.err = "Este e-mail não é da direção. Use o código de acesso na tela inicial."; ui.mode = null; }
  } catch (e) { ui.err = errMsg(e); sess = null; me = null; }
  ui.busy = false; render();
}
async function dirSetup() {
  const codigo = (document.getElementById("scode").value || "").trim(), email = (document.getElementById("smail").value || "").trim();
  const p1 = document.getElementById("spass").value, p2 = document.getElementById("spass2").value;
  if (!codigo || !email || !p1) { ui.err = "Preencha todos os campos."; render(); return; }
  if (p1.length < 8) { ui.err = "A senha precisa ter pelo menos 8 caracteres."; render(); return; }
  if (p1 !== p2) { ui.err = "As senhas não são iguais."; render(); return; }
  ui.busy = true; ui.err = null; ui.email = email; ui.scode = codigo; render();
  try {
    const r = await fetch(CFG.url + "/functions/v1/primeiro_acesso", { method: "POST", headers: { "Content-Type": "application/json", apikey: CFG.key }, body: JSON.stringify({ codigo, email, senha: p1 }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erro || "Não foi possível criar o acesso.");
    const { error } = await sb.auth.signInWithPassword({ email: email.toLowerCase(), password: p1 });
    if (error) throw error;
    await afterAuth(); toast("Acesso da direção criado ✅");
  } catch (e) { ui.err = errMsg(e); sess = null; me = null; }
  ui.busy = false; render();
}
async function doInstall() { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; render(); }
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; if (!sess && !booting) render(); });

/* ---------- PROFESSORA ---------- */
function teacherView() {
  const t = teacherOf(sess.id), c = cls(sess.id) || { name: "Turma" }, kids = S.students.filter(s => s.cls === sess.id);
  const tab = ui.tt || "hoje", date = ui.date || TODAY;
  const done = kids.filter(k => isDone(ent(date, k.id))).length;
  const unread = S.messages.filter(m => m.from === "pai" && kids.some(k => k.id === m.sid) && !m.seen).length;
  let body = "";
  if (tab === "hoje") {
    body = datebar();
    if (!kids.length) body += `<div class="card empty">👶<br><b>Ainda não há crianças nesta turma.</b><br>A direção vai cadastrar as crianças.</div>`;
    else {
      body += `<div class="card"><div class="row"><div class="grow"><b>${esc(c.name)}</b><div class="muted">${done} de ${kids.length} agendas completas</div></div><b style="font-size:22px;color:var(--green)">${Math.round(done / kids.length * 100)}%</b></div><div class="progress" style="margin-top:10px"><i style="width:${done / kids.length * 100}%"></i></div></div>`;
      if (date === TODAY && S.lembretes[sess.id] && done < kids.length) body += `<div class="banner">🔔<div class="grow">A direção pediu para completar as agendas pendentes (${kids.length - done}).</div></div>`;
      if (date === TODAY) { const a = S.avisos.find(a => a.to === "all" || a.to === sess.id); if (a) body += `<div class="card aviso"><b>📢 Aviso da direção</b><div>${esc(a.text)}</div></div>`; }
      body += `<div class="h">Crianças</div>` + kids.map(k => {
        const e = ent(date, k.id), d = isDone(e);
        return `<button class="card row" style="width:100%;text-align:left" onclick="openForm('${k.id}','${date}')"><span class="avatar" style="background:${k.color}">${esc(k.name[0])}</span><div class="grow"><b>${esc(k.name)}</b><div class="muted">${e && e.humor || e && e.atividades ? (d ? `${humorEmoji(e.humor)} Atualizado às ${fmtTime(e.at)}` : "Em andamento…") : "Ainda não preenchida"}</div></div>${d ? `<span class="badge b-ok">✓ pronta</span>` : (e && (e.humor || e.atividades)) ? `<span class="badge b-pend">incompleta</span>` : `<span class="badge b-pend">pendente</span>`}</button>`;
      }).join("");
      if (date === TODAY) body += `<div style="margin-top:18px"><button class="btn blue full" onclick="openClassNote()">📝 Recado para toda a turma</button></div>`;
    }
  }
  if (tab === "msgs") {
    body = `<div class="h">Mensagens dos pais</div>`;
    const withMsg = kids.filter(k => S.messages.some(m => m.sid === k.id));
    body += withMsg.length ? withMsg.map(k => {
      const ms = S.messages.filter(m => m.sid === k.id), last = ms[ms.length - 1], un = ms.filter(m => m.from === "pai" && !m.seen).length;
      return `<button class="card row" style="width:100%;text-align:left" onclick="openChat('${k.id}')"><span class="avatar" style="background:${k.color}">${esc(k.name[0])}</span><div class="grow"><b>${esc(k.name)}</b><div class="muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${last.from === "prof" ? "Você: " : ""}${esc(last.text)}</div></div>${un ? `<span class="badge b-late">${un} nova</span>` : ""}</button>`;
    }).join("") : `<div class="empty">Nenhuma mensagem ainda 💬</div>`;
  }
  return header(me.nome, c.name + (me.papel === "auxiliar" ? " · Auxiliar" : "")) + `<div class="wrap">${body}${footer}</div>` + tabs([["hoje", "📒", "Agenda"], ["msgs", "💬", "Mensagens", unread]], tab, "tt");
}
function openForm(sid, date) {
  const e = JSON.parse(JSON.stringify(ent(date, sid) || { levar: [] }));
  ui.form = { sid, date, e }; drawForm();
}
function drawForm() {
  if (!ui.form) return;
  const { sid, date, e } = ui.form, k = stu(sid);
  const opts = (f, list) => `<div class="opts">${list.map(o => `<button class="opt ${e[f] === o ? "on" : ""}" onclick="setF('${f}','${o}')">${o}</button>`).join("")}</div>`;
  const sc = document.querySelector("#modal .sheet")?.scrollTop || 0;
  modal(`<div class="row"><span class="avatar" style="background:${k.color}">${esc(k.name[0])}</span><div class="grow"><h3>${esc(k.name)}</h3><div class="muted">${fmtDay(date)}</div></div><button onclick="closeModal()" aria-label="Fechar" style="font-size:26px">✕</button></div>
   <button class="btn ghost sm" style="margin-top:12px" onclick="copyPrev()">↺ Copiar do dia anterior</button>
   <div class="lbl">😊 Como foi o humor?</div>
   <div class="mood">${HUMOR.map(m => `<button class="opt ${e.humor === m[1] ? "on" : ""}" onclick="setF('humor','${m[1]}')"><span>${m[0]}</span>${m[1]}</button>`).join("")}</div>
   <div class="lbl">🍽️ Almoço</div>${opts("almoco", COMEU)}
   <div class="lbl">🍎 Lanche</div>${opts("lanche", COMEU)}
   <div class="lbl">😴 Soneca</div>${opts("soneca", SONO)}
   <div class="lbl">🚽 Higiene (fraldas / banheiro)</div><input type="text" maxlength="300" value="${esc(e.higiene || "")}" placeholder="Ex.: Xixi 3x, cocô 1x" oninput="ui.form.e.higiene=this.value">
   <div class="lbl">🎨 O que fizemos hoje</div><textarea rows="3" maxlength="2000" placeholder="Atividades e brincadeiras do dia" oninput="ui.form.e.atividades=this.value">${esc(e.atividades || "")}</textarea>
   <div class="lbl">🎒 Precisa trazer</div>
   <div class="opts">${LEVAR.map(o => `<button class="opt chk ${(e.levar || []).includes(o) ? "on" : ""}" onclick="togLevar('${o}')">${o}</button>`).join("")}</div>
   <div class="lbl">🩺 Saúde (febre, machucado, remédio)</div><input type="text" maxlength="500" value="${esc(e.saude || "")}" placeholder="Se estiver tudo bem, deixe em branco" oninput="ui.form.e.saude=this.value">
   <div class="lbl">💌 Recado para a família</div><textarea rows="2" maxlength="1000" placeholder="Uma mensagem carinhosa ou aviso" oninput="ui.form.e.recado=this.value">${esc(e.recado || "")}</textarea>
   <div style="margin-top:20px"><button class="btn full" id="savebtn" onclick="saveForm()">Salvar e enviar aos pais</button></div>`);
  const n = document.querySelector("#modal .sheet"); if (n) n.scrollTop = sc;
}
function copyPrev() {
  const { sid, date, e } = ui.form; let d = prevSchoolDay(date), p = null, n = 0;
  while (!(p = ent(d, sid)) && n++ < 7) d = prevSchoolDay(d);
  if (!p) { toast("Sem agenda anterior para copiar"); return; }
  ["humor", "almoco", "lanche", "soneca", "higiene"].forEach(f => e[f] = p[f] || "");
  e.levar = [...(p.levar || [])]; drawForm(); toast("Copiado de " + fmtShort(d) + " — revise antes de salvar");
}
function setF(f, v) { ui.form.e[f] = ui.form.e[f] === v ? "" : v; drawForm(); }
function togLevar(o) { const l = ui.form.e.levar = ui.form.e.levar || []; const i = l.indexOf(o); i >= 0 ? l.splice(i, 1) : l.push(o); drawForm(); }
async function saveForm() {
  const { sid, date, e } = ui.form;
  const btn = document.getElementById("savebtn"); if (btn) btn.disabled = true;
  const row = {
    aluno_id: sid, data: date, humor: e.humor || null, almoco: e.almoco || null, lanche: e.lanche || null, soneca: e.soneca || null,
    higiene: e.higiene || null, atividades: e.atividades || null, saude: e.saude || null, recado: e.recado || null, levar: e.levar || [],
  };
  const r = await run(sb.from("agendas").upsert(row, { onConflict: "aluno_id,data" }).select().single());
  if (!r) { if (btn) btn.disabled = false; return; }
  const d = r.data;
  S.entries[date + "|" + sid] = { ...e, turma: d.turma_recado || "", at: Date.parse(d.atualizado_em), ciente: !!d.ciente };
  closeModal(); render(); toast(isDone(e) ? "Agenda enviada! ✅" : "Salvo (faltam itens principais)");
}
function openClassNote() {
  modal(`<h3>📝 Recado para a turma</h3><p class="muted">Será adicionado à agenda de hoje de todas as crianças da turma.</p><div class="lbl">Mensagem</div><textarea id="cn" rows="4" maxlength="1000" placeholder="Ex.: Amanhã é dia do brinquedo, tragam um brinquedo favorito!"></textarea><div style="margin-top:18px"><button class="btn full" onclick="sendClassNote()">Enviar</button></div>`);
}
async function sendClassNote() {
  const txt = document.getElementById("cn").value.trim(); if (!txt) return;
  const r = await run(sb.rpc("recado_turma", { p_texto: txt, p_data: TODAY }), "Recado enviado à turma 📨");
  if (r) { closeModal(); await refresh(); render(); }
}

/* ---------- mensagens ---------- */
async function markRead(sid) {
  const mine = sess.role === "teacher" ? "prof" : "pai";
  let changed = false;
  S.messages.forEach(m => { if (m.sid === sid && m.from !== mine && !m.seen) { m.seen = true; changed = true; } });
  if (changed) await sb.rpc("marcar_lidas", { p_aluno: sid });
}
function openChat(sid) { ui.chat = sid; markRead(sid); drawChat(); render(); }
function drawChat() {
  const sid = ui.chat; if (!sid) return;
  const k = stu(sid); if (!k) { closeModal(); return; }
  const mine = sess.role === "teacher" ? "prof" : "pai";
  const ms = S.messages.filter(m => m.sid === sid);
  const old = document.getElementById("chatin");
  const val = old ? old.value : "", had = old && document.activeElement === old;
  modal(`<div class="row"><span class="avatar" style="background:${k.color}">${esc(k.name[0])}</span><div class="grow"><h3>${esc(k.name)}</h3><div class="muted">${sess.role === "teacher" ? "Família de " + esc(first(k.name)) : "Conversa com a professora"}</div></div><button onclick="closeModal();render()" aria-label="Fechar" style="font-size:26px">✕</button></div>
  <div id="msgs" style="margin:14px 0;min-height:120px">${ms.length ? ms.map(x => `<div class="bubble ${x.from === mine ? "me" : "them"}">${esc(x.text)}<small>${fmtTime(x.at)}</small></div>`).join("") : `<div class="empty">Escreva a primeira mensagem 💬</div>`}</div>
  <div class="row"><input type="text" id="chatin" maxlength="2000" placeholder="Digite sua mensagem" style="flex:1" onkeydown="if(event.key==='Enter')sendMsg()"><button class="btn" onclick="sendMsg()">Enviar</button></div>`, "closeModal();render()");
  const i = document.getElementById("chatin"); i.value = val; if (had) i.focus();
  const box = document.querySelector("#modal .sheet"); if (box) box.scrollTop = box.scrollHeight;
}
async function sendMsg() {
  const i = document.getElementById("chatin"), txt = i.value.trim(); if (!txt) return;
  i.value = "";
  const r = await run(sb.from("mensagens").insert({ aluno_id: ui.chat, de: sess.role === "teacher" ? "prof" : "resp", texto: txt }).select().single());
  if (!r) { i.value = txt; return; }
  S.messages.push({ id: r.data.id, sid: ui.chat, from: sess.role === "teacher" ? "prof" : "pai", text: txt, at: Date.parse(r.data.criado_em), seen: false });
  drawChat();
}

/* ---------- RESPONSÁVEL ---------- */
function parentView() {
  const k = stu(sess.cur);
  if (!k) return header(me.nome, "Escola Vitória") + `<div class="wrap"><div class="card empty">👶<br><b>Nenhuma criança vinculada a este código.</b><br>Fale com a secretaria da escola.</div></div>`;
  const c = cls(k.cls) || { name: "" }, t = teacherOf(k.cls);
  const tab = ui.pt || "hoje";
  const unreadMsgs = S.messages.filter(m => m.sid === k.id && m.from === "prof" && !m.seen).length;
  const avs = S.avisos.filter(a => a.to === "all" || sess.ids.some(i => stu(i)?.cls === a.to));
  const unreadAv = avs.filter(a => !a.readBy.includes(me.id)).length;
  let body = "";
  if (tab === "hoje") {
    const date = ui.date || TODAY, e = ent(date, k.id);
    body = (sess.ids.length > 1 ? `<div class="opts" style="margin-top:14px">${sess.ids.map(i => `<button class="opt ${i === sess.cur ? "on" : ""}" onclick="switchChild('${i}')">${esc(first(stu(i).name))}</button>`).join("")}</div>` : "") + datebar();
    if (e && date === TODAY && !e.ciente && isDone(e)) body += `<button class="btn blue full" style="margin-top:14px" onclick="ciente('${date}')">👍 Marcar como visto</button>`;
    if (!e || !(e.humor || e.atividades || e.turma || e.recado)) body += `<div class="card empty">🕒<br><b>A agenda ${date === TODAY ? "de hoje ainda" : "deste dia"} não foi preenchida.</b><br>${date === TODAY ? `Assim que ${esc(t.name)} atualizar, você verá aqui.` : ""}</div>`;
    else body += dayCard(e, k, t);
    body += `<div style="margin-top:22px;text-align:center"><button class="btn ghost sm" onclick="openAddChild()">➕ Adicionar outra criança</button></div>`;
  }
  if (tab === "hist") {
    const days = Object.keys(S.entries).filter(x => x.endsWith("|" + k.id)).map(x => x.split("|")[0]).sort().reverse();
    body = `<div class="h">Dias anteriores</div>` + (days.length ? days.map(d => { const e = ent(d, k.id); return `<button class="card row" style="width:100%;text-align:left" onclick="ui.pt='hoje';ui.date='${d}';render()"><span style="font-size:34px">${humorEmoji(e.humor)}</span><div class="grow"><b style="text-transform:capitalize">${fmtShort(d)}</b><div class="muted">${esc((e.atividades || "").slice(0, 60))}</div></div><span class="muted">›</span></button>`; }).join("") : `<div class="empty">Ainda não há dias registrados</div>`);
  }
  if (tab === "avisos") {
    const un = avs.filter(a => !a.readBy.includes(me.id));
    un.forEach(a => { a.readBy.push(me.id); sb.rpc("marcar_aviso_lido", { p_aviso: a.id }).then(() => {}, () => { a.readBy = a.readBy.filter(x => x !== me.id); }); });
    body = `<div class="h">Mural da escola</div>` + (avs.length ? avs.map(a => `<div class="card aviso"><b>📢 Direção</b> <span class="muted">${new Date(a.at).toLocaleDateString("pt-BR")}</span><div style="margin-top:4px">${esc(a.text)}</div></div>`).join("") : `<div class="empty">Sem avisos</div>`);
  }
  if (tab === "msg") {
    const ms = S.messages.filter(m => m.sid === k.id);
    body = `<div class="h">Fale com a professora</div><div class="card"><div class="row"><span class="avatar" style="background:var(--blue)">${esc(ini(t.name))}</span><div class="grow"><b>${esc(t.name)}</b><div class="muted">${esc(c.name)}</div></div></div></div><div class="card">${ms.length ? ms.slice(-4).map(x => `<div class="bubble ${x.from === "pai" ? "me" : "them"}">${esc(x.text)}<small>${fmtTime(x.at)}</small></div>`).join("") : `<div class="empty">Nenhuma mensagem ainda</div>`}</div><button class="btn full" style="margin-top:14px" onclick="openChat('${k.id}')">💬 Abrir conversa</button>`;
  }
  return header(k.name, c.name + " · " + t.name + (t.aux ? " e " + t.aux : "")) + `<div class="wrap">${body}${footer}</div>` + tabs([["hoje", "📒", "Hoje"], ["hist", "📅", "Histórico"], ["avisos", "📢", "Avisos", unreadAv], ["msg", "💬", "Mensagens", unreadMsgs]], tab, "pt");
}
function switchChild(id) { sess.cur = id; ui.cur = id; ui.date = null; ui.pt = "hoje"; render(); }
async function ciente(d) {
  const r = await run(sb.rpc("marcar_visto", { p_aluno: sess.cur, p_data: d }), "Obrigado! A professora foi avisada 💙");
  if (r) { ent(d, sess.cur).ciente = true; render(); }
}
function dayCard(e, k, t) {
  const row = (i, l, v) => v ? `<div class="sect"><div class="i">${i}</div><div class="grow"><b>${l}</b>${v}</div></div>` : "";
  return `<div class="card"><div class="row" style="margin-bottom:6px"><span class="avatar" style="background:${k.color};width:56px;height:56px;font-size:28px">${humorEmoji(e.humor)}</span><div class="grow"><b style="font-size:18px">${e.humor ? `Dia ${esc(e.humor === "Chorou" ? "com choro" : e.humor.toLowerCase())}` : "Dia em andamento"}</b><div class="muted">Atualizado às ${fmtTime(e.at)} por ${esc(t.name)}</div></div></div>
  <div class="chips">${e.almoco ? `<div class="chip"><small>Almoço</small>${esc(e.almoco)}</div>` : ""}${e.soneca ? `<div class="chip"><small>Soneca</small>${esc(e.soneca)}</div>` : ""}${e.lanche ? `<div class="chip"><small>Lanche</small>${esc(e.lanche)}</div>` : ""}</div>
  ${row("🚽", "Higiene", esc(e.higiene))}${row("🎨", "O que fizemos", esc(e.atividades))}
  ${(e.levar && e.levar.length) ? `<div class="sect"><div class="i">🎒</div><div class="grow"><b>Precisa trazer</b><div class="opts" style="margin-top:4px">${e.levar.map(l => `<span class="badge b-late" style="font-size:13px">${esc(l)}</span>`).join("")}</div></div></div>` : ""}
  ${row("🩺", "Saúde", esc(e.saude))}${row("💌", "Recado", esc(e.recado))}${row("📢", "Recado da turma", esc(e.turma))}</div>
  ${e.ciente ? `<div class="muted" style="text-align:center;margin-top:10px">✓ Visto pela família</div>` : ""}`;
}
function openAddChild() {
  modal(`<h3>Adicionar outra criança</h3><p class="muted">Tem mais de um filho(a) na escola? Digite o código da outra criança.</p><div class="lbl">Código de acesso</div><input type="text" id="code2" placeholder="VIT-0000-0000" autocapitalize="characters" style="text-transform:uppercase" onkeydown="if(event.key==='Enter')addChildCode()"><div style="margin-top:16px"><button class="btn full" onclick="addChildCode()">Adicionar</button></div>`);
}
async function addChildCode() {
  const c = document.getElementById("code2").value.trim(); if (!c) return;
  const r = await run(sb.rpc("vincular_codigo", { p_codigo: c }));
  if (!r) return;
  await loadAll(); sess.cur = r.data; ui.cur = r.data; reconcile(); closeModal(); ui.pt = "hoje"; ui.date = null; render(); toast(first(stu(r.data).name) + " adicionado(a) ✅");
}

/* ---------- DIRETORA ---------- */
function directorView() {
  const tab = ui.dt || "painel", date = ui.date || TODAY;
  const rows = S.teachers.map(t => {
    const kids = S.students.filter(s => s.cls === t.cls), es = kids.map(k => ent(date, k.id));
    const done = es.filter(isDone).length, last = Math.max(0, ...es.filter(Boolean).map(e => e.at)), seen = es.filter(e => e && e.ciente).length;
    return { t, c: cls(t.cls), kids, es, done, total: kids.length, pct: done / (kids.length || 1), last, seen, pend: kids.filter((k, i) => !isDone(es[i])) };
  });
  const tot = rows.reduce((a, r) => a + r.total, 0), dn = rows.reduce((a, r) => a + r.done, 0), sn = rows.reduce((a, r) => a + r.seen, 0);
  const msgs = S.messages.filter(m => m.from === "pai" && !m.seen).length;
  let body = "";
  if (tab === "painel") {
    if (!tot) body += `<div class="card onboard"><b>👋 Bem-vinda!</b><div class="muted" style="margin:4px 0 12px">Para começar, cadastre as professoras e as crianças. Cada pessoa recebe um código de acesso.</div><button class="btn blue sm" onclick="ui.dt='cad';render()">Ir para o Cadastro</button></div>`;
    body += datebar() + `<div class="stats">
    <div class="stat" style="background:var(--green)"><b>${Math.round(dn / (tot || 1) * 100)}%</b><span>Agendas completas (${dn}/${tot})</span></div>
    <div class="stat" style="background:var(--blue)"><b>${dn ? Math.round(sn / dn * 100) : 0}%</b><span>Vistas pelos pais</span></div>
    <div class="stat" style="background:var(--red)"><b>${tot - dn}</b><span>Pendentes</span></div>
    <div class="stat" style="background:var(--pink)"><b>${msgs}</b><span>Mensagens sem leitura</span></div></div>
    <div class="h">Turmas e professoras</div><div class="grid">` + rows.map(r => {
      const col = r.pct >= 1 ? "var(--green)" : r.pct >= .5 ? "var(--yellow)" : "var(--red)";
      return `<div class="card" style="text-align:left;margin:0;cursor:pointer" onclick="ui.dc='${r.t.id}';ui.dt='turma';render()">
       <div class="row"><span class="avatar" style="background:${r.t.color}">${esc(ini(r.t.name))}</span><div class="grow"><b>${esc(r.t.name)}</b><div class="muted">${esc(r.c.name)} · ${r.total} crianças</div></div><b style="font-size:22px">${Math.round(r.pct * 100)}%</b></div>
       <div class="progress" style="margin:12px 0 8px"><i style="width:${r.pct * 100}%;background:${col}"></i></div>
       <div class="muted">${r.last ? `Última atualização às ${fmtTime(r.last)}` : "Sem atualizações"} · ${r.seen} vistas</div>
       <div style="margin-top:6px">${!r.total ? `<span class="badge b-info">Sem crianças</span>` : r.pend.length ? r.pend.map(k => `<span class="chipst" style="background:#ffe9c4">⏳ ${esc(first(k.name))}</span>`).join("") : `<span class="badge b-ok">Tudo em dia 🎉</span>`}</div>
       ${(r.pend.length && date === TODAY && r.t.has) ? `<div style="margin-top:10px"><button class="btn ghost sm" onclick="event.stopPropagation();lembrar('${r.t.id}')">${S.lembretes[r.t.id] ? "🔔 Lembrete enviado" : "🔔 Lembrar professora"}</button></div>` : ""}</div>`;
    }).join("") + `</div>`;
    body += `<div class="h">Agendas completas na semana</div><div class="card">${weekChart()}</div>`;
    body += `<div class="h">Atividade recente</div><div class="card">` + (recent().map(x => `<div class="sect" style="padding:8px 0"><div class="i" style="font-size:22px">${x.i}</div><div class="grow">${x.t}<div class="muted">${fmtTime(x.at)}</div></div></div>`).join("") || `<div class="empty">Nada por aqui ainda</div>`) + `</div>`;
  }
  if (tab === "turma") {
    const r = rows.find(r => r.t.id === ui.dc) || rows[0];
    body = r ? datebar() + `<div class="opts" style="margin-top:14px">${rows.map(x => `<button class="opt ${x.t.id === r.t.id ? "on" : ""}" onclick="ui.dc='${x.t.id}';render()">${esc(x.c.name)}</button>`).join("")}</div>
    <div class="card"><b>${esc(r.t.name)}</b> <span class="muted">· ${esc(r.c.name)} · somente leitura</span></div>` +
      (r.kids.length ? r.kids.map((k, i) => { const e = r.es[i]; return `<div class="card"><div class="row"><span class="avatar" style="background:${k.color}">${esc(k.name[0])}</span><div class="grow"><b>${esc(k.name)}</b></div>${isDone(e) ? `<span class="badge b-ok">✓ pronta</span>` : `<span class="badge b-pend">${e && (e.humor || e.atividades) ? "incompleta" : "pendente"}</span>`}</div>${e && (e.humor || e.atividades) ? `<div style="margin-top:10px;font-size:14px">${humorEmoji(e.humor)} ${esc(e.humor || "")} · 🍽️ ${esc(e.almoco || "–")} · 😴 ${esc(e.soneca || "–")}<br><span class="muted">${esc(e.atividades || "")}</span>${e.saude ? `<br><span class="badge b-late">🩺 ${esc(e.saude)}</span>` : ""}</div>` : ""}</div>`; }).join("") : `<div class="card empty">Nenhuma criança nesta turma</div>`) : `<div class="card empty">Nenhuma turma cadastrada</div>`;
  }
  if (tab === "avisos") {
    body = `<div class="h">Novo aviso</div><div class="card"><div class="lbl" style="margin-top:0">Para quem?</div><div class="opts"><button class="opt ${(ui.to || "all") === "all" ? "on" : ""}" onclick="ui.to='all';ui.txt=document.getElementById('avtxt').value;render()">Toda a escola</button>${S.classes.map(c => `<button class="opt ${ui.to === c.id ? "on" : ""}" onclick="ui.to='${c.id}';ui.txt=document.getElementById('avtxt').value;render()">${esc(c.name)}</button>`).join("")}</div>
    <div class="lbl">Mensagem</div><textarea id="avtxt" rows="3" maxlength="2000" placeholder="Ex.: Reunião de pais no sábado, às 9h.">${esc(ui.txt || "")}</textarea><div style="margin-top:14px"><button class="btn full" onclick="sendAviso()">📢 Publicar aviso</button></div></div>
    <div class="h">Avisos enviados</div>` + (S.avisos.length ? S.avisos.map(a => { const n = S.students.filter(s => a.to === "all" || a.to === s.cls).length; return `<div class="card aviso"><div class="row"><b>${a.to === "all" ? "Toda a escola" : esc(cls(a.to)?.name || "Turma")}</b><span class="muted grow">${new Date(a.at).toLocaleDateString("pt-BR")}</span><span class="badge b-info">${a.readBy.length}/${n} leram</span></div><div style="margin-top:4px">${esc(a.text)}</div></div>`; }).join("") : `<div class="empty">Nenhum aviso enviado</div>`);
  }
  if (tab === "cad") body = cadastroView();
  return header("Painel da Direção", "Escola Vitória") + `<div class="wrap wide">${body}${footer}</div>` + tabs([["painel", "📊", "Painel"], ["turma", "🧒", "Turmas"], ["avisos", "📢", "Avisos"], ["cad", "⚙️", "Cadastro"]], tab, "dt");
}
function cadastroView() {
  const pessoa = (c, papel) => {
    const nome = papel === "prof" ? c.prof : c.aux, ac = (papel === "prof" ? S.profAc : S.auxAc)[c.id], rot = papel === "prof" ? "professora" : "auxiliar";
    return `<div style="padding:10px 0;border-top:1px solid var(--line);margin-top:10px"><div class="muted" style="font-size:12px;text-transform:uppercase;font-weight:800">${rot}</div><b>${nome ? esc(nome) : "Não cadastrada"}</b>${ac ? `<div class="muted" style="font-size:12px">Código: <span class="code">${esc(ac.codigo)}</span></div>` : ""}
    <div class="opts" style="margin-top:8px"><button class="btn ghost sm" onclick="openProf('${c.id}','${papel}')">${nome ? "Trocar" : "Adicionar"} ${rot}</button>${ac ? `<button class="btn ghost sm" onclick="copyInvite('${papel}','${c.id}')">Copiar convite</button><button class="btn ghost sm" onclick="newCode('${ac.id}')">Novo código</button>` : ""}</div></div>`;
  };
  let b = `<div class="h">Turmas, professoras e auxiliares</div>` + S.classes.map(c => `<div class="card"><b style="font-size:17px">${esc(c.name)}</b>${pessoa(c, "prof")}${pessoa(c, "aux")}</div>`).join("");
  b += `<div class="card"><div class="lbl" style="margin-top:0">Nova turma</div><input type="text" id="ncl" maxlength="60" placeholder="Ex.: Berçário"><div style="margin-top:12px"><button class="btn blue full" onclick="addClass()">Criar turma</button></div></div>`;
  b += `<div class="h">Nova criança</div><div class="card"><div class="lbl" style="margin-top:0">Nome da criança</div><input type="text" id="nn" maxlength="100" placeholder="Nome completo"><div class="lbl">Turma</div><select id="nc">${S.classes.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select><div style="margin-top:14px"><button class="btn full" onclick="addStudent()">Adicionar criança e gerar código</button></div></div>`;
  b += `<div class="h">Crianças matriculadas (${S.students.length})</div>` + S.classes.map(c => {
    const ks = S.students.filter(s => s.cls === c.id);
    return `<div class="card"><b>${esc(c.name)}</b> <span class="muted">· ${ks.length}</span>${ks.map(k => `<div style="padding:10px 0;border-top:1px solid var(--line);margin-top:10px"><div class="row"><span class="avatar" style="background:${k.color};width:34px;height:34px;font-size:15px">${esc(k.name[0])}</span><div class="grow">${esc(k.name)}<div class="muted" style="font-size:12px">Código: <span class="code">${esc(k.code)}</span></div></div></div><div class="opts" style="margin-top:8px"><button class="btn ghost sm" onclick="copyInvite('aluno','${k.id}')">Copiar convite</button><button class="btn ghost sm" onclick="newCode('${k.accessId}')">Novo código</button><button class="btn ghost sm" onclick="confirmDel('${k.id}')">Remover</button></div></div>`).join("") || `<div class="muted" style="margin-top:6px">Nenhuma criança</div>`}</div>`;
  }).join("");
  return b;
}
function weekChart() {
  const days = [TODAY]; let d = TODAY; for (let i = 0; i < 4; i++) { d = prevSchoolDay(d); days.unshift(d); }
  const n = S.students.length || 1;
  return `<div class="chart">` + days.map(day => {
    const dn = S.students.filter(s => isDone(ent(day, s.id))).length, p = Math.round(dn / n * 100);
    return `<div class="col ${day === TODAY ? "now" : ""}"><b>${p}%</b><div class="bar" style="height:${Math.max(p, 3) * .95}px" title="${dn} de ${n}"></div><small style="text-transform:capitalize">${fmtShort(day).split(",")[0]}</small></div>`;
  }).join("") + `</div><div class="muted" style="margin-top:8px;text-align:center">Percentual de crianças com agenda completa em cada dia</div>`;
}
function recent() {
  const out = [];
  Object.entries(S.entries).forEach(([k, e]) => {
    const [d, sid] = k.split("|"); if (d !== TODAY) return; const s = stu(sid); if (!s || !(e.humor || e.atividades)) return;
    out.push({ at: e.at, i: isDone(e) ? "✅" : "✏️", t: `<b>${esc(teacherOf(s.cls).name)}</b> ${isDone(e) ? "concluiu" : "iniciou"} a agenda de ${esc(first(s.name))}` });
  });
  S.messages.slice(-4).forEach(m => { const s = stu(m.sid); if (s) out.push({ at: m.at, i: "💬", t: m.from === "pai" ? `Família de <b>${esc(first(s.name))}</b> enviou uma mensagem` : `Professora respondeu a família de <b>${esc(first(s.name))}</b>` }); });
  return out.sort((a, b) => b.at - a.at).slice(0, 6);
}
async function lembrar(id) {
  const r = await run(sb.from("lembretes").upsert({ turma_id: id, data: TODAY }, { onConflict: "turma_id,data", ignoreDuplicates: true }), "Lembrete enviado à professora 🔔");
  if (r) { S.lembretes[id] = Date.now(); render(); }
}
async function sendAviso() {
  const txt = document.getElementById("avtxt").value.trim(); if (!txt) { toast("Escreva a mensagem"); return; }
  const to = ui.to && ui.to !== "all" ? ui.to : null;
  const r = await run(sb.from("avisos").insert({ texto: txt, turma_id: to }), "Aviso publicado 📢");
  if (r) { ui.txt = ""; await loadAll(); render(); }
}

/* ---- cadastro: ações ---- */
function inviteText(kind, id) {
  const url = location.origin + location.pathname.replace(/index\.html$/, "");
  if (kind === "aluno") { const k = stu(id); return `Olá! Você já pode acompanhar o dia de ${k.name} no app da Escola Vitória.\nAbra: ${url}\nSeu código de acesso: ${k.code}`; }
  const pa = (kind === "aux" ? S.auxAc : S.profAc)[id]; return `Olá, ${pa.nome}! Acesse o app da Escola Vitória: ${url}\nSeu código de acesso: ${pa.codigo}`;
}
async function copyInvite(kind, id) {
  const txt = inviteText(kind, id);
  if (await copyText(txt)) toast("Convite copiado! Cole no WhatsApp 📋");
  else modal(`<h3>Convite</h3><p class="muted">Copie o texto abaixo e envie.</p><textarea rows="5" readonly onfocus="this.select()" style="margin-top:10px">${esc(txt)}</textarea><div style="margin-top:14px"><button class="btn full" onclick="closeModal()">Fechar</button></div>`);
}
function showCode(title, who, code, kind, id) {
  modal(`<h3>${esc(title)}</h3><p class="muted">${esc(who)}</p><div class="bigcode">${esc(code)}</div><p class="muted">Entregue este código à família. Ele já abre só a tela dela.</p><div style="margin-top:16px" class="opts"><button class="btn grow" onclick="copyInvite('${kind}','${id}')">📋 Copiar convite</button><button class="btn ghost grow" onclick="closeModal()">Fechar</button></div>`);
}
async function addStudent() {
  const n = document.getElementById("nn").value.trim(); if (!n) { toast("Digite o nome da criança"); return; }
  const r = await run(sb.rpc("cadastrar_crianca", { p_nome: n, p_turma: document.getElementById("nc").value }));
  if (!r) return;
  await loadAll(); render();
  const k = S.students.find(s => s.code === r.data); showCode("Criança cadastrada ✅", k ? k.name : n, r.data, "aluno", k?.id);
}
async function addClass() {
  const n = document.getElementById("ncl").value.trim(); if (!n) { toast("Digite o nome da turma"); return; }
  const r = await run(sb.from("turmas").insert({ nome: n, ordem: S.classes.length + 1 }), "Turma criada ✅");
  if (r) { await loadAll(); render(); }
}
function openProf(cid, papel) {
  const c = cls(cid), rot = papel === "prof" ? "professora" : "auxiliar", atual = papel === "prof" ? c.prof : c.aux;
  modal(`<h3>${atual ? "Trocar" : "Adicionar"} ${rot}</h3><p class="muted">${esc(c.name)}${atual ? " · o código atual deixa de funcionar" : ""}</p><div class="lbl">Nome da ${rot}</div><input type="text" id="pn" maxlength="80" placeholder="Ex.: Maria Silva" onkeydown="if(event.key==='Enter')saveProf('${cid}','${papel}')"><div style="margin-top:16px"><button class="btn full" onclick="saveProf('${cid}','${papel}')">Salvar e gerar código</button></div>`);
}
async function saveProf(cid, papel) {
  const n = document.getElementById("pn").value.trim(); if (!n) return;
  const r = await run(sb.rpc(papel === "prof" ? "cadastrar_professora" : "cadastrar_auxiliar", { p_nome: n, p_turma: cid })); if (!r) return;
  await loadAll(); render(); showCode((papel === "prof" ? "Professora" : "Auxiliar") + " cadastrada ✅", n + " · " + cls(cid).name, r.data, papel, cid);
}
async function newCode(accessId) {
  if (!accessId || accessId === "undefined") return;
  const r = await run(sb.rpc("regenerar_codigo", { p_acesso: accessId })); if (!r) return;
  await loadAll(); render();
  const k = S.students.find(s => s.accessId === accessId), cp = S.classes.find(c => S.profAc[c.id]?.id === accessId), ca = S.classes.find(c => S.auxAc[c.id]?.id === accessId);
  if (k) showCode("Novo código gerado", k.name + " · o código antigo deixou de funcionar", r.data, "aluno", k.id);
  else if (cp) showCode("Novo código gerado", S.profAc[cp.id].nome + " · o código antigo deixou de funcionar", r.data, "prof", cp.id);
  else if (ca) showCode("Novo código gerado", S.auxAc[ca.id].nome + " · o código antigo deixou de funcionar", r.data, "aux", ca.id);
}
function confirmDel(id) {
  const k = stu(id);
  modal(`<h3>Remover ${esc(k.name)}?</h3><p class="muted" style="margin:8px 0 18px">A criança sai da turma e todo o histórico de agendas e mensagens dela é apagado. O código da família deixa de funcionar. Essa ação não pode ser desfeita.</p><div class="row"><button class="btn ghost grow" onclick="closeModal()">Cancelar</button><button class="btn red grow" onclick="delStudent('${id}')">Remover</button></div>`);
}
async function delStudent(id) {
  const r = await run(sb.rpc("remover_crianca", { p_aluno: id }), "Criança removida");
  if (r) { closeModal(); await loadAll(); render(); }
}

/* ---------- render ---------- */
function render() {
  if (booting) { $app.innerHTML = `<div class="splash"><img src="${LOGO}" alt=""></div>`; return; }
  if (!sess || !S) { $app.innerHTML = loginView(); return; }
  $app.innerHTML = sess.role === "teacher" ? teacherView() : sess.role === "parent" ? parentView() : directorView();
}
render();
boot();
