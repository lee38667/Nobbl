(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const view = $("#view"), dlg = $("#dlg");

  // ---------- formatting ----------
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const N = n => { const v = Math.round((+n || 0) * 100) / 100; return "N$" + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }); };
  const when = s => s ? new Date(s.includes("T") ? s : s.replace(" ", "T") + "Z") : null;
  function ago(s) {
    const d = when(s); if (!d) return "—";
    const days = Math.floor((Date.now() - d) / 864e5);
    if (days < 1) { const h = Math.floor((Date.now() - d) / 36e5); return h < 1 ? "Just now" : `${h} h ago`; }
    if (days === 1) return "Yesterday";
    if (days < 30) return `${days} days ago`;
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }
  const agoL = s => { const t = ago(s); return /^(Just|Yesterday|\d+ (h|days))/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : "on " + t; };
  const dayFmt = iso => iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";
  const daysTo = iso => Math.round((new Date(iso + "T00:00:00") - new Date(new Date().toDateString())) / 864e5);
  const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
  const PKG = { Starter: 4000, Business: 8000, Premium: 12000 };
  const LEAD_STATES = [["new", "New"], ["contacted", "Contacted"], ["quoted", "Quoted"], ["won", "Won"], ["lost", "Lost"]];
  const PROJECT_STATES = ["Quoted", "In progress", "Delivered", "Closed"];
  const leadLabel = s => (LEAD_STATES.find(x => x[0] === s) || [s, s])[1];
  const pill = (s, label = s) => `<span class="pill ${esc(String(s).replace(/\s/g, "-"))}">${esc(label)}</span>`;

  // ---------- state ----------
  let me = null, partners = [];
  const partner = id => partners.find(p => p.id === id);
  const ini = id => {
    const i = partners.findIndex(p => p.id === id); const p = partners[i];
    if (!p) return `<span class="ini" title="Nobody yet">–</span>`;
    const letters = p.name.split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();
    return `<span class="ini p${i % 3}" title="${esc(p.name)}">${esc(letters)}</span>`;
  };
  const whoChip = id => partner(id) ? `<span class="who-chip">${ini(id)}${esc(partner(id).name.split(" ")[0])}</span>` : `<span class="muted">Nobody yet</span>`;
  const ownerOpts = (sel, none = "Nobody yet", short = false) => `<option value="">${none}</option>` + partners.map(p => `<option value="${p.id}"${p.id === sel ? " selected" : ""}>${esc(short ? p.name.split(" ")[0] : p.name)}</option>`).join("");

  // ---------- api ----------
  async function api(path, { method = "GET", body } = {}) {
    let r;
    try {
      r = await fetch("/api" + path, { method, credentials: "same-origin",
        headers: body !== undefined ? { "Content-Type": "application/json", "X-Nobbl": "1" } : { "X-Nobbl": "1" },
        body: body !== undefined ? JSON.stringify(body) : undefined });
    } catch { throw new Error("Can't reach the server. Check your connection."); }
    if (r.status === 401) { location.replace("/login?next=" + encodeURIComponent(location.hash)); throw new Error("Signed out"); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || "Something went wrong.");
    return data;
  }
  let toastT;
  function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 2400); }
  const errBox = (m, retry = true) => `<p class="err">${esc(m)}${retry ? ` <button class="btn sm text" data-act="retry">Try again</button>` : ""}</p>`;

  // ---------- router ----------
  const routes = [
    [/^\/?$/, overview, "overview"],
    [/^\/leads(?:\/(\w+))?(?:\/(\d+))?$/, leads, "leads"],
    [/^\/projects\/(\d+)$/, project, "projects"],
    [/^\/projects(?:\/(\w[\w-]*))?$/, projects, "projects"],
    [/^\/clients\/(\d+)$/, client, "clients"],
    [/^\/clients$/, clients, "clients"],
    [/^\/account$/, account, "account"]
  ];
  let renderId = 0;
  async function route() {
    const path = location.hash.replace(/^#/, "") || "/";
    const hit = routes.find(([re]) => re.test(path)) || routes[0];
    const m = path.match(hit[0]) || [];
    $$(".nav a[data-nav]").forEach(a => { if (a.dataset.nav === hit[2]) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    $("#side").classList.remove("open");
    const id = ++renderId;
    try { await hit[1](m.slice(1), () => id === renderId); }
    catch (e) { if (id === renderId && e.message !== "Signed out") view.innerHTML = `<h1>Something went wrong</h1><div style="margin-top:16px">${errBox(e.message)}</div>`; }
    refreshCount();
  }
  addEventListener("hashchange", () => { route(); view.scrollTop = 0; scrollTo(0, 0); });

  async function refreshCount() {
    try { const { leads } = await api("/leads"); const n = leads.filter(l => l.status === "new").length; $("#nav-new").textContent = n || ""; $("#nav-new").title = n ? `${n} new` : ""; } catch {}
  }

  // ---------- overview ----------
  async function overview(_, live) {
    view.innerHTML = `<div class="title-row"><div><h1>Overview</h1><p class="sub"><span class="skel" style="width:320px"></span></p></div></div>
      <div class="kpis">${"<div class='kpi'><div class='l'>&nbsp;</div><div class='v'><span class='skel' style='height:24px;width:110px'></span></div></div>".repeat(4)}</div>`;
    const o = await api("/overview"); if (!live()) return;
    const t = o.totals, newLeads = o.leads.filter(l => l.status === "new");
    const owing = o.projects.filter(p => p.total - p.received > 0);
    const finding = t.contracted === 0
      ? "No open projects yet. Turn a quote request into a project, or start one."
      : `<b>${N(t.outstanding)}</b> still to collect on ${plural(owing.length, "project")}. ${newLeads.length ? `<b>${plural(newLeads.length, "new quote request")}</b> waiting for a reply.` : "No quote requests are waiting."}`;
    view.innerHTML = `
    <div class="title-row"><div><h1>Overview</h1><p class="sub">${finding}</p></div>
      <div class="actions"><button class="btn primary" data-act="new-project">New project</button></div></div>
    <div class="grid-ov">
     <div class="col">
      <div class="kpis">
       <div class="kpi"><div class="l">Contracted</div><div class="v">${N(t.contracted)}</div><div class="c">${plural(o.projects.length, "open project")}</div></div>
       <div class="kpi"><div class="l">Received</div><div class="v">${N(t.received)}</div><div class="c">${t.contracted ? Math.round(t.received / t.contracted * 100) + "% of contracted" : "—"}</div></div>
       <div class="kpi lead"><div class="l">Still to collect</div><div class="v">${N(t.outstanding)}</div><div class="c">${plural(o.due.length, "payment")} not yet in</div></div>
       <div class="kpi"><div class="l">In progress</div><div class="v">${t.active}</div><div class="c">${o.projects.filter(p => p.status === "Quoted").length} more quoted</div></div>
      </div>
      <section class="card">
       <div class="card-h"><h2>Money in, by project</h2><div class="legend"><span><i class="got"></i>Received</span><span><i class="due"></i>Still due</span></div></div>
       ${o.projects.length ? `<ul class="ledger" id="ledger"><li class="muted">Loading payments…</li></ul>` : `<p class="empty">No open projects. Projects appear here with one bar segment per payment.</p>`}
      </section>
      <section class="card">
       <div class="card-h"><h2>Payments still due</h2><span class="muted num">${N(o.due.reduce((s, d) => s + d.amount, 0))} in ${plural(o.due.length, "payment")}</span></div>
       ${o.due.length ? `<table class="t static resp"><thead><tr><th>Payment</th><th>Project</th><th class="r">Amount</th><th class="r"><span class="vh">Action</span></th></tr></thead><tbody>
        ${o.due.slice(0, 6).map(d => `<tr><td class="two">${esc(d.label)}<small>${esc(d.due || "No date set")}</small></td>
          <td class="two line2"><a class="row-link" href="#/projects/${d.projectId}">${esc(d.project)}</a><small>${esc(d.client)}</small></td>
          <td class="r num">${N(d.amount)}</td>
          <td class="r"><button class="btn sm" data-act="got" data-id="${d.id}">Mark received</button></td></tr>`).join("")}
       </tbody></table>${o.due.length > 6 ? `<div class="view-all"><a class="btn sm" href="#/projects">View all ${o.due.length}</a></div>` : ""}`
       : `<p class="empty">Every payment on open projects is in.</p>`}
      </section>
     </div>
     <aside class="rail">
      <section><h2 class="sec-h">Quote requests</h2><div class="card">
       ${o.leads.length ? `<ul class="rows">${o.leads.slice(0, 5).map(l => `<li><a class="grow" href="#/leads/all/${l.id}"><b>${esc(l.business || l.name)}</b><span>${esc(l.name)}${l.package ? " · " + esc(l.package) : ""}</span></a><span class="end">${pill(l.status, leadLabel(l.status))}</span></li>`).join("")}</ul>
         <div class="view-all"><a class="btn sm" href="#/leads">View all ${o.leads.length}</a></div>`
       : `<p class="empty" style="margin:10px 0 4px">No requests yet. They arrive here from the website's quote form.</p>`}
      </div></section>
      <section><h2 class="sec-h">Hosting renewals, next 60 days</h2><div class="card">
       ${o.renewals.length ? `<ul class="rows">${o.renewals.map(r => { const d = daysTo(r.renewsOn); return `<li><a class="grow" href="#/projects/${r.id}"><b>${esc(r.client)}</b><span>${esc(r.name)}</span></a><span class="end">${dayFmt(r.renewsOn)}<br>${d < 0 ? `<span style="color:var(--negative)">${-d} days late</span>` : `in ${plural(d, "day")}`}</span></li>`; }).join("")}</ul>`
       : `<p class="empty" style="margin:10px 0 4px">No renewals due. Set a renewal date on a project to see it here.</p>`}
      </div></section>
      <section><h2 class="sec-h">Recent activity</h2><div class="card">
       ${o.activity.length ? `<ul class="rows">${o.activity.slice(0, 5).map(a => `<li><${a.link ? `a href="${esc(a.link)}"` : "div"} class="grow"><b style="white-space:normal;font-weight:400">${esc(a.text)}</b><span>${ago(a.at)}</span></${a.link ? "a" : "div"}></li>`).join("")}</ul>`
       : `<p class="empty" style="margin:10px 0 4px">Nothing yet.</p>`}
      </div></section>
     </aside>
    </div>`;
    if (o.projects.length) {
      // the ledger needs every payment, received or not: one request per project, in parallel
      const details = await Promise.all(o.projects.map(p => api("/projects/" + p.id).then(r => r.project).catch(() => null)));
      if (!live()) return;
      const rows = details.filter(Boolean).sort((a, b) => (b.total - b.received) - (a.total - a.received));
      $("#ledger").innerHTML = rows.map(p => {
        const listed = p.payments.reduce((s, x) => s + x.amount, 0);
        const base = Math.max(listed, p.total, 1);
        const segs = p.payments.length ? p.payments.map(x => `<i class="${x.receivedAt ? "got" : ""}" style="flex:${x.amount / base}" title="${esc(x.label)}: ${N(x.amount)}${x.receivedAt ? " received" : " due"}"></i>`).join("")
          + (p.total > listed ? `<i style="flex:${(p.total - listed) / base}" title="Not yet scheduled: ${N(p.total - listed)}"></i>` : "")
          : `<i style="flex:1" title="No payments scheduled"></i>`;
        const next = p.payments.find(x => !x.receivedAt);
        return `<li><div><a class="name" href="#/projects/${p.id}">${esc(p.name)}</a><span class="who">${esc(p.client)} · ${esc(p.status)}</span></div>
          <div class="bar"><div class="track" role="img" aria-label="${N(p.received)} of ${N(p.total)} received">${segs}</div>
          <div class="track-k"><span>${next ? "Next: " + esc(next.label) : (p.payments.length ? "All payments in" : "No payments scheduled")}</span><span class="num">${p.total ? Math.round(p.received / p.total * 100) : 0}%</span></div></div>
          <div class="amt"><b>${N(p.received)}</b><span>of ${N(p.total)}</span></div></li>`;
      }).join("");
    }
  }

  // ---------- quote requests (inbox) ----------
  async function leads([tab = "new", sel]) {
    const { leads: all } = await api("/leads");
    const tabs = [...LEAD_STATES, ["all", "All"]];
    if (!tabs.some(t => t[0] === tab)) tab = "new";
    const list = tab === "all" ? all : all.filter(l => l.status === tab);
    const cur = sel ? all.find(l => l.id === +sel) : null;
    view.innerHTML = `
    <div class="title-row"><div><h1>Quote requests</h1><p class="sub">${all.filter(l => l.status === "new").length ? `<b>${plural(all.filter(l => l.status === "new").length, "request")}</b> nobody has answered yet. The oldest came in ${agoL(all.filter(l => l.status === "new").at(-1).createdAt)}.` : "Every request has had a reply."}</p></div></div>
    <nav class="tabs" aria-label="Request status">${tabs.map(([k, l]) => `<a href="#/leads/${k}" aria-current="${k === tab}">${l}<span>${k === "all" ? all.length : all.filter(x => x.status === k).length}</span></a>`).join("")}</nav>
    <div class="inbox ${cur ? "has-sel" : ""}">
     <div class="inbox-list" role="list">${list.length ? list.map(l => `<a role="listitem" href="#/leads/${tab}/${l.id}" aria-current="${cur && cur.id === l.id}">
        <b>${l.status === "new" ? `<span class="dot" aria-label="New"></span>` : ""}${esc(l.business || l.name)}</b><span class="d">${ago(l.createdAt)}</span>
        <span class="s">${esc(l.name)}${l.package ? " · " + esc(l.package) : ""}${l.features.length ? " · " + plural(l.features.length, "need") : ""}</span></a>`).join("")
       : `<p class="empty" style="margin:12px">${tab === "new" ? "No new requests. They arrive from the quote form on the website." : "Nothing here."}</p>`}</div>
     <section class="card lead-pane">${cur ? leadPane(cur, tab) : `<p class="muted">Choose a request to read it and reply.</p>`}</section>
    </div>`;
  }
  function leadPane(l, tab) {
    const price = PKG[l.package];
    const wa = l.phone ? l.phone.replace(/[^\d+]/g, "").replace(/^0/, "+264").replace(/^\+/, "") : "";
    const subject = encodeURIComponent(`Your ${l.package ? l.package + " " : ""}website quote from Nobbl`);
    return `
     <p class="muted" style="margin-bottom:10px"><a href="#/leads/${tab}" class="btn sm text" style="margin-left:-8px">← All requests</a></p>
     <div class="lead-h"><div><h2>${esc(l.business || l.name)}</h2><p class="muted">${esc(l.name)} · received ${agoL(l.createdAt)}</p></div>${pill(l.status, leadLabel(l.status))}</div>
     <div class="contact">
      ${l.email ? `<a class="btn sm" href="mailto:${esc(l.email)}?subject=${subject}">Email ${esc(l.email)}</a>` : ""}
      ${wa ? `<a class="btn sm" href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener">WhatsApp ${esc(l.phone)}</a>` : ""}
      ${l.phone ? `<a class="btn sm" href="tel:${esc(l.phone.replace(/\s/g, ""))}">Call</a>` : ""}
     </div>
     <dl class="kv">
      <dt>Package chosen</dt><dd>${l.package ? `${esc(l.package)}${price ? ` · ${N(price)} once, then N$1,200 a year` : ""}` : "—"}</dd>
      <dt>What they need</dt><dd>${l.features.length ? `<ul>${l.features.map(f => `<li>${esc(f)}</li>`).join("")}</ul>` : "—"}</dd>
      <dt>Their message</dt><dd>${l.message ? `<div class="msg">${esc(l.message)}</div>` : "—"}</dd>
     </dl>
     <div class="lead-ctl">
      <label class="f">Status<select class="i" data-lead="status" data-id="${l.id}">${LEAD_STATES.map(([k, v]) => `<option value="${k}"${k === l.status ? " selected" : ""}>${v}</option>`).join("")}</select></label>
      <label class="f">Who replies<select class="i" data-lead="ownerId" data-id="${l.id}">${ownerOpts(l.ownerId)}</select></label>
      <label class="f full">Notes<textarea class="i" data-lead="notes" data-id="${l.id}" maxlength="5000" placeholder="Called on Tuesday, sending the quote Friday">${esc(l.notes)}</textarea></label>
     </div>
     <div class="foot-act">
      <button class="btn text danger" data-act="del-lead" data-id="${l.id}" data-name="${esc(l.business || l.name)}">Delete request</button>
      <span class="stamp" id="stamp"></span>
      ${l.projectId ? `<a class="btn" href="#/projects/${l.projectId}">Open its project</a>` : `<button class="btn primary" data-act="convert" data-id="${l.id}">Turn into a project</button>`}
     </div>`;
  }

  // ---------- projects ----------
  const PTABS = [["active", "Open"], ["Quoted", "Quoted"], ["In-progress", "In progress"], ["Delivered", "Delivered"], ["Closed", "Closed"], ["all", "All"]];
  async function projects([tab = "active"]) {
    const { projects: all } = await api("/projects");
    const inTab = (p, k) => k === "all" ? true : k === "active" ? p.status !== "Closed" : p.status === k.replace("-", " ");
    if (!PTABS.some(t => t[0] === tab)) tab = "active";
    const q = (sessionStorage.getItem("pq") || "").toLowerCase();
    const rows = all.filter(p => inTab(p, tab) && (!q || (p.name + " " + p.client).toLowerCase().includes(q)));
    const owing = rows.reduce((s, p) => s + Math.max(0, p.total - p.received), 0);
    view.innerHTML = `
    <div class="title-row"><div><h1>Projects</h1><p class="sub">${rows.length ? `${plural(rows.length, "project")} here, with <b>${N(owing)}</b> still to collect.` : "No projects in this view."}</p></div>
     <div class="actions"><button class="btn primary" data-act="new-project">New project</button></div></div>
    <nav class="tabs" aria-label="Project status">${PTABS.map(([k, l]) => `<a href="#/projects/${k}" aria-current="${k === tab}">${l}<span>${all.filter(p => inTab(p, k)).length}</span></a>`).join("")}</nav>
    <div class="toolbar"><input class="i" type="search" id="pq" placeholder="Filter by project or client" value="${esc(q)}" aria-label="Filter projects"><span class="muted">Sorted by last change</span></div>
    ${rows.length ? `<table class="t resp"><thead><tr><th>Project</th><th>Status</th><th>Responsible</th><th class="r">Deliverables</th><th class="r">Received</th><th class="r">Changed</th></tr></thead><tbody>
     ${rows.map(p => `<tr data-href="#/projects/${p.id}"><td class="two"><a class="row-link" href="#/projects/${p.id}">${esc(p.name)}</a><small>${esc(p.client)}${p.package ? " · " + esc(p.package) : ""}</small></td>
      <td class="st">${pill(p.status)}</td><td class="hide-s">${whoChip(p.ownerId)}</td>
      <td class="r num hide-s">${p.tasksTotal ? `${p.tasksDone} <span class="muted">/${p.tasksTotal}</span>` : `<span class="muted">—</span>`}</td>
      <td class="r two num key">${N(p.received)}<small>of ${N(p.total)}</small></td><td class="r muted hide-s">${ago(p.updatedAt)}</td></tr>`).join("")}
    </tbody></table>` : `<p class="empty">${q ? "No project matches that filter." : "No projects in this view yet."}</p>`}`;
  }

  async function project([id]) {
    const { project: p } = await api("/projects/" + id);
    const { clients: cl } = await api("/clients");
    const listed = p.payments.reduce((s, x) => s + x.amount, 0);
    const pct = p.tasks.length ? Math.round(p.tasks.filter(t => t.done).length / p.tasks.length * 100) : 0;
    view.innerHTML = `
    <div class="title-row"><div>
      <div class="crumb"><a href="#/projects">Projects</a><span class="muted">/</span><h1>${esc(p.name)}</h1></div>
      <p class="sub"><a href="#/clients/${p.clientId}">${esc(p.client)}</a> · ${esc(p.kind)}${p.package ? " · " + esc(p.package) : ""}${p.nextStep ? ` · Next: <b>${esc(p.nextStep)}</b>` : ""}</p></div>
     <div class="actions">
      <label class="vh" for="st">Status</label><select class="i" id="st" data-p="status" style="width:150px">${PROJECT_STATES.map(s => `<option${s === p.status ? " selected" : ""}>${s}</option>`).join("")}</select>
      <label class="vh" for="ow">Responsible</label><select class="i" id="ow" data-p="ownerId" style="width:200px">${ownerOpts(p.ownerId, "Nobody responsible")}</select>
     </div></div>
    <div class="kpis">
     <div class="kpi"><div class="l">Contract value</div><div class="v">${N(p.total)}</div><div class="c">${p.costs ? `${N(p.costs)} in costs` : "No costs recorded"}</div></div>
     <div class="kpi"><div class="l">Received</div><div class="v">${N(p.received)}</div><div class="c">${plural(p.payments.filter(x => x.receivedAt).length, "payment")} in</div></div>
     <div class="kpi lead"><div class="l">Still to collect</div><div class="v">${N(Math.max(0, p.total - p.received))}</div><div class="c">${plural(p.payments.filter(x => !x.receivedAt).length, "payment")} due</div></div>
     <div class="kpi"><div class="l">Deliverables</div><div class="v">${pct}<small>%</small></div><div class="c">${p.tasks.filter(t => t.done).length} of ${p.tasks.length} done</div></div>
    </div>
    <div class="pd">
     <div class="col">
      <section class="card">
       <div class="card-h"><h2>Payments</h2><span class="stamp" data-stamp></span></div>
       ${p.payments.length ? `<div class="pay-h"><span></span><span>What for</span><span class="due-h">When</span><span class="r">Amount</span><span></span></div>
       ${p.payments.map(x => `<div class="pay"><input type="checkbox" class="cb" data-pay="received" data-id="${x.id}"${x.receivedAt ? " checked" : ""} aria-label="Received">
         <span><input class="i" data-pay="label" data-id="${x.id}" value="${esc(x.label)}" aria-label="What for" maxlength="160">${x.receivedAt ? `<span class="when">Received ${agoL(x.receivedAt)}</span>` : ""}</span>
         <input class="i due-i" data-pay="due" data-id="${x.id}" value="${esc(x.due)}" placeholder="When" aria-label="When" maxlength="60">
         <input class="i amt-i" type="number" min="0" step="0.01" data-pay="amount" data-id="${x.id}" value="${x.amount}" aria-label="Amount in N$">
         <button class="x" data-act="del-pay" data-id="${x.id}" aria-label="Remove ${esc(x.label)}">×</button></div>`).join("")}
       <div class="pay-sum"><span></span><span>Scheduled</span><span class="due-h"></span><span class="r">${N(listed)}</span><span></span></div>` : `<p class="empty">No payments scheduled yet.</p>`}
       ${p.payments.length && Math.round(listed * 100) !== Math.round(p.total * 100) ? `<p class="warn" style="margin-top:12px">The payments add up to ${N(listed)}, but the contract value is ${N(p.total)}.</p>` : ""}
       <div class="add-row"><button class="btn sm" data-act="add-pay">Add payment</button>${!p.payments.length && PKG[p.package] ? `<button class="btn sm" data-act="std-pays">Add the usual three: deposit, hosting, balance</button>` : ""}</div>
      </section>
      <section class="card">
       <div class="card-h"><h2>Deliverables</h2><span class="muted num">${p.tasks.filter(t => t.done).length} of ${p.tasks.length} done</span></div>
       ${p.tasks.length ? p.tasks.map(t => `<div class="task${t.done ? " done" : ""}"><input type="checkbox" class="cb" data-task="done" data-id="${t.id}"${t.done ? " checked" : ""} aria-label="Done">
         <input class="i title" data-task="title" data-id="${t.id}" value="${esc(t.title)}" aria-label="Deliverable" maxlength="200">
         <select class="i" data-task="ownerId" data-id="${t.id}" aria-label="Who">${ownerOpts(t.ownerId, "Anyone", true)}</select>
         <input class="i" type="date" data-task="due" data-id="${t.id}" value="${esc(t.due)}" aria-label="Due date">
         <button class="x" data-act="del-task" data-id="${t.id}" aria-label="Remove ${esc(t.title)}">×</button></div>`).join("") : `<p class="empty">No deliverables yet. Add the pages and features you promised.</p>`}
       <form class="add-row" data-form="task"><input class="i" name="title" placeholder="New deliverable, e.g. Contact form that reaches the client" maxlength="200" aria-label="New deliverable"><button class="btn sm" type="submit">Add</button></form>
      </section>
     </div>
     <section class="card">
      <div class="card-h"><h2>Details</h2><span class="stamp" data-stamp></span></div>
      <div class="form">
       <label class="f">Project name<input class="i" data-p="name" value="${esc(p.name)}" maxlength="160"></label>
       <div class="two">
        <label class="f">Client<select class="i" disabled>${cl.map(c => `<option${c.id === p.clientId ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
        <label class="f">Type of work<input class="i" data-p="kind" value="${esc(p.kind)}" maxlength="60"></label>
       </div>
       <div class="two">
        <label class="f">Package<select class="i" data-p="package">${["", "Starter", "Business", "Premium", "Custom"].map(k => `<option value="${k}"${k === p.package ? " selected" : ""}>${k || "None"}</option>`).join("")}</select></label>
        <label class="f">Hosting renews<input class="i" type="date" data-p="renewsOn" value="${esc(p.renewsOn)}"></label>
       </div>
       <div class="two">
        <label class="f">Contract value (N$)<input class="i num" type="number" min="0" step="0.01" data-p="total" value="${p.total}"></label>
        <label class="f">Costs to deduct (N$)<input class="i num" type="number" min="0" step="0.01" data-p="costs" value="${p.costs}"></label>
       </div>
       <label class="f">Next step<input class="i" data-p="nextStep" value="${esc(p.nextStep)}" maxlength="500" placeholder="Waiting for the client's photos"></label>
       <label class="f">What it is<textarea class="i" data-p="description" maxlength="5000">${esc(p.description)}</textarea></label>
       <label class="f">Notes <small>Only the owners see these.</small><textarea class="i" data-p="notes" maxlength="10000">${esc(p.notes)}</textarea></label>
      </div>
     </section>
    </div>
    <div class="danger-zone"><span>${p.lead ? `Started from a quote request ${agoL(p.lead.created_at)}. ` : ""}Created ${agoL(p.createdAt)}.</span>
     <button class="btn danger" data-act="del-project" data-id="${p.id}" data-name="${esc(p.name)}">Delete project</button></div>`;
    view.dataset.project = p.id;
  }

  // ---------- clients ----------
  async function clients() {
    const { clients: cl } = await api("/clients");
    view.innerHTML = `
    <div class="title-row"><div><h1>Clients</h1><p class="sub">${cl.length ? `${plural(cl.length, "client")}, ${N(cl.reduce((s, c) => s + c.value, 0))} in projects all told.` : "No clients yet."}</p></div>
     <div class="actions"><button class="btn primary" data-act="new-client">New client</button></div></div>
    ${cl.length ? `<table class="t resp"><thead><tr><th>Client</th><th>Contact</th><th>Town</th><th class="r">Projects</th><th class="r">Value</th></tr></thead><tbody>
     ${cl.map(c => `<tr data-href="#/clients/${c.id}"><td class="two"><a class="row-link" href="#/clients/${c.id}">${esc(c.name)}</a><small>${esc(c.contact || "—")}</small></td>
      <td class="two line2">${esc(c.phone || "—")}<small>${esc(c.email || "")}</small></td><td class="hide-s">${esc(c.town || "—")}</td>
      <td class="r num hide-s">${c.projects}</td><td class="r num">${N(c.value)}</td></tr>`).join("")}</tbody></table>`
      : `<p class="empty">Clients are added when you turn a quote request into a project, or with New client.</p>`}`;
  }
  async function client([id]) {
    const { client: c, projects: ps } = await api("/clients/" + id);
    view.innerHTML = `
    <div class="title-row"><div><div class="crumb"><a href="#/clients">Clients</a><span class="muted">/</span><h1>${esc(c.name)}</h1></div>
      <p class="sub">${plural(ps.length, "project")}, ${N(ps.reduce((s, p) => s + p.total, 0))} in total, ${N(ps.reduce((s, p) => s + p.received, 0))} received.</p></div>
     <div class="actions">${c.email ? `<a class="btn" href="mailto:${esc(c.email)}">Email</a>` : ""}${c.phone ? `<a class="btn" href="tel:${esc(c.phone.replace(/\s/g, ""))}">Call</a>` : ""}<button class="btn primary" data-act="new-project" data-client="${c.id}">New project</button></div></div>
    <div class="pd" style="margin-top:0">
     <section class="card"><div class="card-h"><h2>Projects</h2></div>
      ${ps.length ? `<table class="t resp"><thead><tr><th>Project</th><th>Status</th><th class="r">Received</th></tr></thead><tbody>
       ${ps.map(p => `<tr data-href="#/projects/${p.id}"><td class="two"><a class="row-link" href="#/projects/${p.id}">${esc(p.name)}</a><small>${esc(p.kind)}</small></td><td>${pill(p.status)}</td><td class="r two num">${N(p.received)}<small>of ${N(p.total)}</small></td></tr>`).join("")}
      </tbody></table>` : `<p class="empty">No projects for this client yet.</p>`}
     </section>
     <section class="card"><div class="card-h"><h2>Details</h2><span class="stamp" data-stamp></span></div>
      <div class="form">
       <label class="f">Business or client name<input class="i" data-c="name" value="${esc(c.name)}" maxlength="160"></label>
       <label class="f">Contact person<input class="i" data-c="contact" value="${esc(c.contact)}" maxlength="120"></label>
       <div class="two"><label class="f">Phone<input class="i" type="tel" data-c="phone" value="${esc(c.phone)}" maxlength="40"></label>
        <label class="f">Town<input class="i" data-c="town" value="${esc(c.town)}" maxlength="80"></label></div>
       <label class="f">Email<input class="i" type="email" data-c="email" value="${esc(c.email)}" maxlength="200"></label>
       <label class="f">Notes<textarea class="i" data-c="notes" maxlength="5000">${esc(c.notes)}</textarea></label>
      </div>
     </section>
    </div>
    <div class="danger-zone"><span>Added ${agoL(c.created_at)}.</span>
     <button class="btn danger" data-act="del-client" data-id="${c.id}" data-name="${esc(c.name)}"${ps.length ? ` disabled title="Delete this client's projects first"` : ""}>${ps.length ? "Delete projects first to remove" : "Delete client"}</button></div>`;
    view.dataset.client = c.id;
  }

  // ---------- account ----------
  async function account() {
    const r = await api("/me"); partners = r.partners;
    view.innerHTML = `
    <div class="title-row"><div><h1>Account</h1><p class="sub">Signed in as ${esc(me.name)} (${esc(me.email)}). Sessions end after 12 hours.</p></div></div>
    <div class="settings">
     <div class="set-row"><div><h2>Password</h2><p>At least 12 characters. Changing it signs you out everywhere else.</p></div>
      <form class="panel" data-form="password">
       <label class="f">Current password<input class="i" type="password" name="current" autocomplete="current-password" required maxlength="200"></label>
       <label class="f">New password<input class="i" type="password" name="next" autocomplete="new-password" required minlength="12" maxlength="200"></label>
       <label class="f">New password again<input class="i" type="password" name="again" autocomplete="new-password" required maxlength="200"></label>
       <p class="err" hidden></p>
       <div><button class="btn primary" type="submit">Change password</button></div>
      </form></div>
     <div class="set-row"><div><h2>Other devices</h2><p>Signed in on a shared or lost device? End every session except this one.</p></div>
      <div class="panel"><div><button class="btn" data-act="end-others">Sign out other devices</button></div></div></div>
     <div class="set-row"><div><h2>Owners</h2><p>New owners and password resets are added on the server with <b>npm run create-user</b>. There is no sign-up page.</p></div>
      <div class="panel"><ul class="rows">${partners.map(p => `<li>${ini(p.id)}<span class="grow"><b>${esc(p.name)}</b><span>${esc(p.email)}</span></span><span class="end">${p.lastLogin ? "Last in " + agoL(p.lastLogin) : "Never signed in"}</span></li>`).join("")}</ul></div></div>
    </div>`;
  }

  // ---------- dialogs ----------
  function openDialog(html, onSubmit) {
    dlg.innerHTML = `<form method="dialog" novalidate>${html}<p class="err" hidden></p><div class="foot-act"><button class="btn" value="cancel" type="button" data-act="close-dlg">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>`;
    const form = dlg.querySelector("form"), err = dlg.querySelector(".err");
    form.addEventListener("submit", async e => {
      e.preventDefault(); err.hidden = true;
      const btn = form.querySelector("[type=submit]"); btn.disabled = true;
      try { await onSubmit(Object.fromEntries(new FormData(form))); dlg.close(); }
      catch (x) { err.textContent = x.message; err.hidden = false; }
      finally { btn.disabled = false; }
    });
    dlg.showModal();
    const first = form.querySelector("input,select"); first && first.focus();
  }
  async function newProject(clientId) {
    const { clients: cl } = await api("/clients");
    openDialog(`<h2>New project</h2>
      <label class="f">Project name<input class="i" name="name" required maxlength="160" placeholder="Oshana Guesthouse website"></label>
      <label class="f">Client<select class="i" name="clientId"><option value="">A new client…</option>${cl.map(c => `<option value="${c.id}"${+clientId === c.id ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
      <label class="f" data-newc${clientId ? " hidden" : ""}>New client's name<input class="i" name="clientName" maxlength="160"></label>
      <div class="form"><div class="two">
       <label class="f">Package<select class="i" name="package"><option value="">None</option><option>Starter</option><option>Business</option><option>Premium</option><option>Custom</option></select></label>
       <label class="f">Responsible<select class="i" name="ownerId">${ownerOpts(me.id)}</select></label></div>
       <label class="f">Contract value (N$) <small>Leave empty to use the package price plus a year of hosting.</small><input class="i" type="number" min="0" step="0.01" name="total"></label></div>`,
      async v => { const r = await api("/projects", { method: "POST", body: { ...v, clientId: +v.clientId || 0 } }); location.hash = "#/projects/" + r.id; toast("Project created"); });
    const sel = dlg.querySelector("[name=clientId]");
    sel.addEventListener("change", () => dlg.querySelector("[data-newc]").hidden = !!sel.value);
  }
  function confirmDialog(title, text, action, run) {
    dlg.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><div class="foot-act"><button class="btn" type="button" data-act="close-dlg">Keep it</button><button class="btn danger" type="submit">${esc(action)}</button></div></form>`;
    dlg.querySelector("form").addEventListener("submit", async e => { e.preventDefault(); try { await run(); dlg.close(); } catch (x) { toast(x.message); } });
    dlg.showModal(); dlg.querySelector("[data-act=close-dlg]").focus();
  }

  // ---------- events ----------
  function stamp(t = "Saved") { $$("[data-stamp], #stamp").forEach(s => { s.textContent = t; clearTimeout(s._t); s._t = setTimeout(() => s.textContent = "", 2000); }); }
  const fieldVal = el => el.type === "checkbox" ? el.checked : el.type === "number" ? (el.value === "" ? 0 : +el.value) : (el.dataset.lead === "ownerId" || el.dataset.p === "ownerId" || el.dataset.task === "ownerId") ? (el.value ? +el.value : null) : el.value;

  document.addEventListener("change", async e => {
    const el = e.target;
    try {
      if (el.dataset.lead) {
        await api("/leads/" + el.dataset.id, { method: "PATCH", body: { [el.dataset.lead]: fieldVal(el) } });
        stamp(); if (el.dataset.lead === "status") { route(); toast("Status changed"); }
      } else if (el.dataset.p) {
        await api("/projects/" + view.dataset.project, { method: "PATCH", body: { [el.dataset.p]: fieldVal(el) } });
        stamp(); if (["status", "ownerId", "total", "costs", "name", "package", "nextStep"].includes(el.dataset.p)) route();
      } else if (el.dataset.pay) {
        await api("/payments/" + el.dataset.id, { method: "PATCH", body: { [el.dataset.pay === "received" ? "received" : el.dataset.pay]: fieldVal(el) } });
        stamp(); if (el.dataset.pay === "received" || el.dataset.pay === "amount") route();
      } else if (el.dataset.task) {
        await api("/tasks/" + el.dataset.id, { method: "PATCH", body: { [el.dataset.task]: fieldVal(el) } });
        stamp(); if (el.dataset.task === "done") route();
      } else if (el.dataset.c) {
        await api("/clients/" + view.dataset.client, { method: "PATCH", body: { [el.dataset.c]: fieldVal(el) } });
        stamp(); if (el.dataset.c === "name") route();
      }
    } catch (x) { toast(x.message); if (x.message !== "Signed out") route(); }
  });

  document.addEventListener("input", e => {
    if (e.target.id === "pq") { sessionStorage.setItem("pq", e.target.value); clearTimeout(e.target._t); e.target._t = setTimeout(async () => { const pos = e.target.selectionStart; await route(); const n = $("#pq"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }, 200); }
  });

  document.addEventListener("submit", async e => {
    const f = e.target;
    if (f.dataset.form === "task") {
      e.preventDefault(); const title = f.title.value.trim(); if (!title) return;
      try { await api(`/projects/${view.dataset.project}/tasks`, { method: "POST", body: { title } }); await route(); $("[data-form=task] input")?.focus(); } catch (x) { toast(x.message); }
    }
    if (f.dataset.form === "password") {
      e.preventDefault(); const err = $(".err", f); err.hidden = true;
      const v = Object.fromEntries(new FormData(f));
      if (v.next !== v.again) { err.textContent = "The two new passwords differ."; err.hidden = false; return; }
      try { await api("/password", { method: "POST", body: { current: v.current, next: v.next } }); f.reset(); toast("Password changed. Other devices are signed out."); }
      catch (x) { err.textContent = x.message; err.hidden = false; }
    }
  });

  document.addEventListener("click", async e => {
    const row = e.target.closest("tr[data-href]");
    if (row && !e.target.closest("a,button,input,select")) { location.hash = row.dataset.href; return; }
    const b = e.target.closest("[data-act]"); if (!b) return;
    const a = b.dataset.act, id = b.dataset.id;
    try {
      if (a === "menu") { e.preventDefault(); $("#side").classList.toggle("open"); }
      else if (a === "logout") { e.preventDefault(); await api("/logout", { method: "POST", body: {} }).catch(() => {}); location.replace("/login"); }
      else if (a === "retry") route();
      else if (a === "close-dlg") dlg.close();
      else if (a === "new-project") await newProject(b.dataset.client);
      else if (a === "new-client") openDialog(`<h2>New client</h2>
          <label class="f">Business or client name<input class="i" name="name" required maxlength="160"></label>
          <label class="f">Contact person<input class="i" name="contact" maxlength="120"></label>
          <div class="form"><div class="two"><label class="f">Phone<input class="i" type="tel" name="phone" maxlength="40"></label><label class="f">Town<input class="i" name="town" maxlength="80"></label></div></div>
          <label class="f">Email<input class="i" type="email" name="email" maxlength="200"></label>`,
          async v => { const r = await api("/clients", { method: "POST", body: v }); location.hash = "#/clients/" + r.id; toast("Client added"); });
      else if (a === "got") { b.disabled = true; await api("/payments/" + id, { method: "PATCH", body: { received: true } }); toast("Marked as received"); route(); }
      else if (a === "convert") {
        b.disabled = true; const r = await api(`/leads/${id}/convert`, { method: "POST", body: {} });
        toast("Project created from the request"); location.hash = "#/projects/" + r.projectId;
      }
      else if (a === "del-lead") confirmDialog("Delete this request?", `${b.dataset.name}'s request and your notes on it will be gone for good.`, "Delete request",
          async () => { await api("/leads/" + id, { method: "DELETE" }); toast("Request deleted"); location.hash = "#/leads"; });
      else if (a === "del-project") confirmDialog(`Delete ${b.dataset.name}?`, "Its payments and deliverables are deleted with it. This can't be undone.", "Delete project",
          async () => { await api("/projects/" + id, { method: "DELETE" }); toast("Project deleted"); location.hash = "#/projects"; });
      else if (a === "del-client") confirmDialog(`Delete ${b.dataset.name}?`, "The client's details are deleted. This can't be undone.", "Delete client",
          async () => { await api("/clients/" + id, { method: "DELETE" }); toast("Client deleted"); location.hash = "#/clients"; });
      else if (a === "add-pay") { await api(`/projects/${view.dataset.project}/payments`, { method: "POST", body: { label: "New payment", amount: 0 } }); await route(); $$(".pay input[data-pay=label]").at(-1)?.select(); }
      else if (a === "std-pays") {
        const pkg = $("[data-p=package]").value, price = PKG[pkg]; if (!price) return;
        for (const [label, amount, due] of [["50% deposit to start", price / 2, "On acceptance"], ["First year domain and hosting", 1200, "With the deposit"], ["50% balance on sign-off", price / 2, "Before go-live"]])
          await api(`/projects/${view.dataset.project}/payments`, { method: "POST", body: { label, amount, due } });
        toast("Payments added"); route();
      }
      else if (a === "del-pay") { await api("/payments/" + id, { method: "DELETE" }); route(); }
      else if (a === "del-task") { await api("/tasks/" + id, { method: "DELETE" }); route(); }
      else if (a === "end-others") { await api("/sessions/end-others", { method: "POST", body: {} }); toast("Other devices are signed out"); }
    } catch (x) { toast(x.message); b.disabled = false; }
  });

  // ---------- search ----------
  const q = $("#q"), results = $("#results");
  let cache = null, cacheAt = 0;
  q.addEventListener("input", async () => {
    const term = q.value.trim().toLowerCase();
    if (!term) { results.hidden = true; return; }
    if (!cache || Date.now() - cacheAt > 30e3) {
      const [c, p, l] = await Promise.all([api("/clients"), api("/projects"), api("/leads")]);
      cache = [...p.projects.map(x => ({ t: x.name, s: "Project · " + x.client, h: "#/projects/" + x.id })),
        ...c.clients.map(x => ({ t: x.name, s: "Client" + (x.contact ? " · " + x.contact : ""), h: "#/clients/" + x.id })),
        ...l.leads.map(x => ({ t: x.business || x.name, s: "Request · " + x.name, h: "#/leads/all/" + x.id }))];
      cacheAt = Date.now();
    }
    const hits = cache.filter(x => (x.t + " " + x.s).toLowerCase().includes(term)).slice(0, 8);
    results.innerHTML = hits.length ? hits.map(x => `<a href="${x.h}">${esc(x.t)}<span>${esc(x.s)}</span></a>`).join("") : `<p class="muted" style="padding:8px 10px">Nothing matches “${esc(q.value)}”.</p>`;
    results.hidden = false;
  });
  results.addEventListener("click", () => { results.hidden = true; q.value = ""; });
  document.addEventListener("click", e => { if (!e.target.closest(".search")) results.hidden = true; });
  document.addEventListener("keydown", e => {
    if (e.key === "/" && !e.target.closest("input,textarea,select")) { e.preventDefault(); q.focus(); }
    if (e.key === "Escape") results.hidden = true;
  });

  // ---------- start ----------
  (async () => {
    try {
      const r = await api("/me"); me = r.user; partners = r.partners;
      const i = partners.findIndex(p => p.id === me.id);
      $("#me").innerHTML = `${ini(me.id)}<div><b>${esc(me.name)}</b><span>${esc(me.email)}</span></div>`;
      if (i < 0) $("#me .ini").className = "ini";
      route();
    } catch (e) { if (e.message !== "Signed out") view.innerHTML = `<h1>Can't load the CRM</h1><div style="margin-top:16px">${errBox(e.message)}</div>`; }
  })();
})();
