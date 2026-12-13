(() => {
  const form = document.getElementById("login"), err = document.getElementById("err");
  const btn = form.querySelector("button[type=submit]"), pw = form.password, show = document.getElementById("show");

  show.addEventListener("click", () => {
    const on = pw.type === "password";
    pw.type = on ? "text" : "password"; show.textContent = on ? "Hide" : "Show"; show.setAttribute("aria-pressed", on);
  });

  fetch("/api/setup").then(r => r.json()).then(s => {
    if (!s.hasOwners) document.getElementById("note").innerHTML =
      "No owner accounts exist yet. On the server, run <b>npm run create-user -- your.email@address \"Your Name\"</b>, then sign in here.";
  }).catch(() => {});

  const fail = m => { err.textContent = m; err.hidden = false; };
  form.addEventListener("submit", async e => {
    e.preventDefault();
    err.hidden = true;
    const email = form.email.value.trim(), password = pw.value;
    if (!email || !password) return fail("Enter your email and password.");
    btn.disabled = true; btn.textContent = "Signing in…";
    try {
      const r = await fetch("/api/login", {
        method: "POST", headers: { "Content-Type": "application/json", "X-Nobbl": "1" },
        body: JSON.stringify({ email, password })
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) { pw.value = ""; pw.focus(); return fail(body.error || "Could not sign in."); }
      const next = new URLSearchParams(location.search).get("next") || "";
      location.replace("/crm/" + (/^#\/[\w/-]*$/.test(next) ? next : ""));
    } catch {
      fail("Can't reach the server. Check your connection and try again.");
    } finally {
      btn.disabled = false; btn.textContent = "Sign in";
    }
  });
})();
