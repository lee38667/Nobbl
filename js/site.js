(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const N = n => "N$" + n.toLocaleString("en-US");
  const EMAIL = "lee38667@gmail.com";

  /* ---------- hero reel: the bracket frame holds each client site in turn ---------- */
  const WORK = [
    ["Fishza Trading", "Logistics and labour hire"],
    ["DSH CC", "Construction and solar"],
    ["Van Rhyn Primary School", "School website"],
    ["GLB", "Clothing brand and shop"],
    ["KEIDIF", "Teachers’ seminar"],
    ["Moro Noodle Bar", "Restaurant design"]
  ];
  const hero = $(".hero"), reel = $(".reel"), strip = $(".strip");
  const items = $$(".strip li"), capName = $(".reel-name"), capKind = $(".reel-kind");
  let lastIdx = -1, autoIdx = 0;
  const phone = matchMedia("(max-width: 760px)");
  function layoutReel() {
    if (!items.length) return;
    const steps = items.length - 1;
    let pos;
    if (phone.matches) {
      // on a phone the hero is not pinned: the frame advances on its own
      pos = autoIdx;
      strip.classList.add("auto");
    } else {
      strip.classList.remove("auto");
      const r = hero.getBoundingClientRect();
      const run = hero.offsetHeight - innerHeight;
      const p = run > 0 ? Math.min(1, Math.max(0, -r.top / run)) : 0;
      pos = p * steps;
      // hold briefly on each frame so it reads, then travel
      const base = Math.floor(pos), f = pos - base;
      const eased = f < 0.45 ? 0 : (f - 0.45) / 0.55;
      pos = reduce ? Math.round(pos) : Math.min(steps, base + eased * eased * (3 - 2 * eased));
    }
    const h = items[0].offsetHeight, gap = parseFloat(getComputedStyle(strip).rowGap) || 24;
    const offset = reel.clientHeight / 2 - h / 2 - pos * (h + gap);
    strip.style.transform = `translate3d(0,${offset}px,0)`;
    const idx = Math.round(pos);
    if (idx !== lastIdx) {
      lastIdx = idx;
      capName.textContent = WORK[idx][0];
      capKind.textContent = WORK[idx][1];
      items.forEach((li, i) => { li.querySelector("a").tabIndex = i === idx ? 0 : -1; li.classList.toggle("cur", i === idx); });
    }
  }
  let ticking = false;
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { layoutReel(); ticking = false; }); } };
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onScroll);
  addEventListener("load", layoutReel);
  layoutReel();
  if (!reduce) setInterval(() => {
    if (!phone.matches || document.hidden) return;
    autoIdx = (autoIdx + 1) % items.length;
    layoutReel();
  }, 3200);

  /* ---------- the live thing: switches choose the package, the price sentence follows ---------- */
  const PKG = {
    starter: { name: "Starter", price: 4000, rank: 0 },
    business: { name: "Business", price: 8000, rank: 1 },
    premium: { name: "Premium", price: 12000, rank: 2 }
  };
  const ANNUAL = 1200;
  const bands = $$(".band");
  let chosen = "starter", manual = null;

  function needed() {
    let best = "starter";
    bands.forEach(b => { if (b.dataset.on === "1" && PKG[b.dataset.need].rank > PKG[best].rank) best = b.dataset.need; });
    return best;
  }
  function renderPrice() {
    const auto = needed();
    // a manual pick holds unless a switch needs more than it covers
    chosen = manual && PKG[manual].rank >= PKG[auto].rank ? manual : auto;
    const p = PKG[chosen];
    $(".pkg-name").textContent = p.name;
    $(".pkg-price").textContent = N(p.price);
    $(".pkg-deposit").textContent = N(p.price / 2 + ANNUAL);
    $$(".pkg-pick button").forEach(b => b.setAttribute("aria-checked", String(b.dataset.pkg === chosen)));
    $$(".compare .col").forEach(c => c.classList.toggle("on", c.dataset.pkg === chosen));
    const wants = bands.filter(b => b.dataset.on === "1").map(b => "- " + $(".band-s", b).textContent);
    const body = [
      "Hello Nobbl,",
      "",
      `I'd like a quote for the ${p.name} package (${N(p.price)} once, plus ${N(ANNUAL)} a year for domain and hosting).`,
      "",
      "What I need:",
      ...(wants.length ? wants : ["- (tell us here)"]),
      "",
      "My business:",
      "Contact number:",
      ""
    ].join("\n");
    $("#quote-link").href = `mailto:${EMAIL}?subject=${encodeURIComponent("Quote request: " + p.name + " package")}&body=${encodeURIComponent(body)}`;
  }

  /* ---------- quote request: sent to the owners' CRM; falls back to email if the server is not there ---------- */
  const dlg = $("#quote"), qf = $("#quote-form"), qErr = $(".q-err"), qDone = $(".q-done");
  if (dlg && typeof dlg.showModal === "function") {
    $("#quote-link").addEventListener("click", e => {
      e.preventDefault();
      $(".q-pkg").textContent = PKG[chosen].name;
      qf.hidden = false; qDone.hidden = true; qErr.hidden = true;
      dlg.showModal();
      qf.querySelector("[name=name]").focus();
    });
    $$(".q-cancel", dlg).forEach(b => b.addEventListener("click", () => dlg.close()));
    dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
    qf.addEventListener("submit", async e => {
      e.preventDefault();
      qErr.hidden = true;
      const v = Object.fromEntries(new FormData(qf));
      if (!v.name.trim()) { qErr.textContent = "Tell us your name."; qErr.hidden = false; return qf.querySelector("[name=name]").focus(); }
      if (!v.email.trim() && !v.phone.trim()) { qErr.textContent = "Leave an email address or a phone number so we can reply."; qErr.hidden = false; return qf.querySelector("[name=email]").focus(); }
      const btn = $("button[type=submit]", qf); btn.disabled = true; btn.textContent = "Sending…";
      const payload = { ...v, package: PKG[chosen].name, features: bands.filter(b => b.dataset.on === "1").map(b => $(".band-s", b).textContent) };
      try {
        const r = await fetch("/api/leads", { method: "POST", headers: { "Content-Type": "application/json", "X-Nobbl": "1" }, body: JSON.stringify(payload) });
        if (r.status === 404 || r.status === 405) throw new Error("no-server");
        const body = await r.json().catch(() => ({}));
        if (!r.ok) { qErr.textContent = body.error || "That didn't send. Please email or WhatsApp us."; qErr.hidden = false; return; }
        qf.reset(); qf.hidden = true; qDone.hidden = false; $(".q-cancel", qDone).focus();
      } catch {
        // static hosting with no server behind it: hand over to the visitor's email app instead
        location.href = $("#quote-link").href;
        dlg.close();
      } finally { btn.disabled = false; btn.textContent = "Send request"; }
    });
  }
  function toggle(band) {
    const on = band.dataset.on !== "1";
    band.dataset.on = on ? "1" : "0";
    $(".switch", band).setAttribute("aria-checked", String(on));
    renderPrice();
  }
  bands.forEach(b => {
    const sw = $(".switch", b);
    sw.addEventListener("click", e => { e.stopPropagation(); toggle(b); });
    b.addEventListener("click", e => { if (!e.target.closest("a")) toggle(b); });
  });
  $$(".pkg-pick button").forEach(b => b.addEventListener("click", () => {
    manual = b.dataset.pkg;
    // picking a smaller package switches off what it does not cover
    bands.forEach(x => {
      if (x.dataset.on === "1" && PKG[x.dataset.need].rank > PKG[manual].rank) {
        x.dataset.on = "0"; $(".switch", x).setAttribute("aria-checked", "false");
      }
    });
    renderPrice();
  }));
  // arrow keys inside the radiogroup
  $(".pkg-pick").addEventListener("keydown", e => {
    const keys = ["starter", "business", "premium"], i = keys.indexOf(chosen);
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); $(`.pkg-pick [data-pkg=${keys[Math.min(2, i + 1)]}]`).click(); $(`.pkg-pick [data-pkg=${chosen}]`).focus(); }
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); $(`.pkg-pick [data-pkg=${keys[Math.max(0, i - 1)]}]`).click(); $(`.pkg-pick [data-pkg=${chosen}]`).focus(); }
  });
  renderPrice();

  /* ---------- process slider ---------- */
  const STAGES = [
    ["First, a fixed quote.", "Tell us what the site must do. You get a written quote with the package, the domain and the hosting itemised, valid for thirty days.", "Quoted", "Quote"],
    ["Then, half to begin.", "A 50% deposit and the first year of domain and hosting start the work. You send your logo, photos and text; the schedule is confirmed in writing.", "In progress", "Deposit"],
    ["Then we build, page by page.", "You review a design preview first, then watch each page go up. Every deliverable is ticked off where you can see it.", "In progress", "Build"],
    ["You sign off, it goes live.", "The balance is paid on sign-off and the site goes live with SSL, backups and a training session for your team.", "Delivered", "Go live"]
  ];
  const range = $("#stage"), title = $(".stage-title"), body = $(".stage-body"), status = $(".tr-status");
  const panes = $$(".tr-pane"), names = $$(".stage-names li"), fill = $(".rng-fill");
  let cur = 0;
  title.classList.add("swap"); body.classList.add("swap");
  function setStage(i) {
    if (i === cur) return;
    cur = i;
    const s = STAGES[i];
    range.setAttribute("aria-valuetext", s[3]);
    fill.style.width = (i / 3 * 100) + "%";
    names.forEach((n, k) => n.classList.toggle("on", k === i));
    status.textContent = s[2];
    status.classList.toggle("live", i === 3);
    const swap = () => {
      title.textContent = s[0]; body.textContent = s[1];
      panes.forEach(p => p.hidden = +p.dataset.stage !== i);
      title.classList.remove("out"); body.classList.remove("out");
    };
    if (reduce) return swap();
    title.classList.add("out"); body.classList.add("out");
    setTimeout(swap, 200);
  }
  range.addEventListener("input", () => setStage(+range.value));
  names.forEach((n, k) => n.addEventListener("click", () => { range.value = k; setStage(k); }));

  /* ---------- entrances: heading, then text, then picture ---------- */
  const groups = [
    [".work", [".names", ".work-note"]],
    [".feat-head", ["h2", "p"]],
    [".bands", [".band-s", ".switch"]],
    [".pricing", [".price-s", ".price-inc", ".price-act", ".compare .col", ".price-note"]],
    [".process", [".stage-title", ".stage-body", ".tracker"]],
    [".about", [".about-side h2", ".facts div", ".bio"]],
    [".faq", [".qa"]],
    [".contact", [".contact-s", ".contact-img", ".contact-links"]],
    [".foot", [".foot-top h2", ".foot-top .btn", ".foot-links li", ".foot-word"]]
  ];
  if (!reduce && "IntersectionObserver" in window) {
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }), { rootMargin: "0px 0px -8% 0px" });
    groups.forEach(([root, sels]) => {
      const r = $(root); if (!r) return;
      let n = 0;
      sels.forEach(s => $$(s, r).forEach(el => {
        el.classList.add("rise");
        el.style.setProperty("--d", Math.min(n++ * 75, 600) + "ms");
        io.observe(el);
      }));
    });
  }
})();
