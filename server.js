// Form + proxy + gallery for the SuperPlane PCB-factory webhook.
//
// The browser can't POST to the SuperPlane webhook directly (no CORS headers), so this
// zero-dependency Node service forwards the idea server-side. It also serves a gallery of
// existing schematics (read from the GitHub repo) and lets the page poll for a new build.
//
// Config (env):
//   WEBHOOK_URL   - SuperPlane new-build webhook (default below)
//   REPO          - owner/repo holding the schematics (default DerrickKJr/Schematics)
//   GITHUB_TOKEN  - optional; raises the GitHub API rate limit for the gallery
//   PORT          - provided by Render automatically

const http = require("http");

const WEBHOOK_URL =
  process.env.WEBHOOK_URL ||
  "https://app.superplane.com/api/v1/webhooks/cbbbe7b6-0298-427d-b12b-b665b5aafe19";
const REPO = process.env.REPO || "DerrickKJr/Schematics";
const GH_TOKEN = process.env.GITHUB_TOKEN || "";
const PORT = process.env.PORT || 3000;

// ---- tiny in-memory cache for the gallery (GitHub API rate limits) ----
let galleryCache = { at: 0, data: null };
const CACHE_MS = 20000;

async function listSchematics() {
  if (galleryCache.data && Date.now() - galleryCache.at < CACHE_MS) return galleryCache.data;
  const headers = { "User-Agent": "pcb-factory-ui", Accept: "application/vnd.github+json" };
  if (GH_TOKEN) headers.Authorization = "Bearer " + GH_TOKEN;
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/scripts`, { headers });
  if (!r.ok) throw new Error("GitHub API " + r.status);
  const entries = await r.json();
  const items = (Array.isArray(entries) ? entries : [])
    .filter((e) => e.type === "dir")
    .map((e) => ({
      slug: e.name,
      folder: `https://github.com/${REPO}/tree/main/scripts/${e.name}`,
      script: `https://github.com/${REPO}/blob/main/scripts/${e.name}/script.js`,
      raw: `https://raw.githubusercontent.com/${REPO}/main/scripts/${e.name}/script.js`,
    }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
  galleryCache = { at: Date.now(), data: items };
  return items;
}

const REPO_URL = `https://github.com/${REPO}`;
const EASYEDA_URL = "https://easyeda.com/page/download"; // desktop app runs the standalone script

const PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PCB Factory</title>
  <style>
    :root { color-scheme: light dark; --accent:#1f6feb; --line:#8884; --muted:#888; }
    * { box-sizing: border-box; }
    body { font: 16px/1.5 system-ui, sans-serif; max-width: 760px; margin: 5vh auto; padding: 0 1rem; }
    header { display:flex; align-items:baseline; justify-content:space-between; gap:1rem; flex-wrap:wrap; }
    h1 { font-size: 1.4rem; margin:0; }
    .links a { font-size:.85rem; color:var(--accent); text-decoration:none; margin-left:1rem; }
    .links a:hover { text-decoration:underline; }
    p.sub { color: var(--muted); margin-top:.25rem; }
    textarea { width: 100%; min-height: 5rem; padding: .75rem; font: inherit; border-radius: 8px;
      border: 1px solid var(--line); background:transparent; color:inherit; }
    button { margin-top:.6rem; padding:.6rem 1.2rem; font:inherit; font-weight:600; border:0;
      border-radius:8px; background:var(--accent); color:#fff; cursor:pointer; }
    button:disabled { opacity:.6; cursor:progress; }
    .ex { font-size:.82rem; color:var(--muted); margin-top:.3rem; }
    #status { margin-top:1rem; padding:.85rem 1rem; border-radius:8px; display:none; border:1px solid var(--line); }
    #status.show { display:block; }
    #status.ok { background:#d7f8d7; color:#14532d; border-color:#2e7d3255; }
    #status.err { background:#ffe7d7; color:#7a3a14; border-color:#d9690055; }
    .steps { font-size:.9rem; }
    .step { opacity:.4; } .step.active { opacity:1; font-weight:600; } .step.done { opacity:1; color:#2e7d32; }
    .dot { display:inline-block; animation: blink 1.2s infinite; }
    @keyframes blink { 0%,100%{opacity:.2} 50%{opacity:1} }
    h2 { font-size:1.05rem; margin:2rem 0 .5rem; }
    .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(220px,1fr)); gap:.75rem; }
    .card { border:1px solid var(--line); border-radius:10px; padding:.75rem .85rem; }
    .card .slug { font-weight:600; font-size:.92rem; word-break:break-word; }
    .card .row { margin-top:.5rem; display:flex; gap:.75rem; }
    .card a { font-size:.8rem; color:var(--accent); text-decoration:none; }
    .card a:hover { text-decoration:underline; }
    .empty { color:var(--muted); font-size:.9rem; }
  </style>
</head>
<body>
  <header>
    <h1>⚡ PCB Software Factory</h1>
    <nav class="links">
      <a href="${REPO_URL}" target="_blank" rel="noopener">Repo ↗</a>
      <a href="${EASYEDA_URL}" target="_blank" rel="noopener">EasyEDA Pro ↗</a>
    </nav>
  </header>
  <p class="sub">Describe a circuit. It gets spec'd, coded, verified, and committed to GitHub as an EasyEDA script.</p>

  <form id="f">
    <textarea id="idea" required
      placeholder="e.g. a 3V coin cell powering an LED through a current-limiting resistor"></textarea>
    <div class="ex">Examples: "blink an LED at 3V" · "5V supply with a 100nF decoupling capacitor"</div>
    <button id="go" type="submit">Build it →</button>
  </form>

  <div id="status"></div>

  <h2>Schematics</h2>
  <div id="gallery" class="grid"><div class="empty">Loading…</div></div>

  <script>
    const REPO_URL = ${JSON.stringify(REPO_URL)};
    const EASYEDA_URL = ${JSON.stringify(EASYEDA_URL)};
    const f = document.getElementById("f");
    const go = document.getElementById("go");
    const status = document.getElementById("status");
    const gallery = document.getElementById("gallery");

    const slugify = (s) =>
      (s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")) || "circuit";

    async function loadGallery() {
      try {
        const r = await fetch("/api/schematics");
        const items = await r.json();
        if (!items.length) { gallery.innerHTML = '<div class="empty">No schematics yet — build one above.</div>'; return; }
        gallery.innerHTML = items.map((it) =>
          '<div class="card"><div class="slug">' + it.slug + '</div>' +
          '<div class="row"><a href="' + it.folder + '" target="_blank" rel="noopener">Folder ↗</a>' +
          '<a href="' + it.script + '" target="_blank" rel="noopener">script.js ↗</a></div></div>'
        ).join("");
      } catch (e) {
        gallery.innerHTML = '<div class="empty">Could not load gallery (' + e.message + ').</div>';
      }
    }

    const STEPS = ["Spec", "Code", "Verify", "Commit"];
    function renderSteps(activeIdx) {
      return '<div class="steps">' + STEPS.map((s, i) =>
        '<span class="step ' + (i < activeIdx ? "done" : i === activeIdx ? "active" : "") + '">' +
        (i < activeIdx ? "✓ " : i === activeIdx ? "▸ " : "· ") + s + '</span>'
      ).join("&nbsp;&nbsp;") + '</div>';
    }

    async function pollFor(slug) {
      const folder = REPO_URL + "/tree/main/scripts/" + slug;
      const raw = REPO_URL.replace("github.com", "raw.githubusercontent.com") + "/main/scripts/" + slug + "/script.js";
      const start = Date.now();
      let step = 0;
      while (Date.now() - start < 150000) { // up to 2.5 min
        step = Math.min(step + 1, STEPS.length - 1);
        status.className = "show";
        status.innerHTML = '<b>Building <code>' + slug + '</code><span class="dot">…</span></b>' + renderSteps(step);
        await new Promise((r) => setTimeout(r, 5000));
        try {
          const res = await fetch("/api/schematics?fresh=1");
          const items = await res.json();
          if (items.some((it) => it.slug === slug)) {
            status.className = "show ok";
            status.innerHTML = '✅ <b>' + slug + '</b> is ready and committed.' +
              '<div class="card" style="margin-top:.6rem">' +
              '<div class="row"><a href="' + folder + '" target="_blank" rel="noopener">View folder ↗</a>' +
              '<a href="' + raw + '" target="_blank" rel="noopener">Raw script ↗</a>' +
              '<a href="' + EASYEDA_URL + '" target="_blank" rel="noopener">Open in EasyEDA Pro ↗</a></div></div>' +
              '<div class="ex" style="margin-top:.5rem">Paste the script into EasyEDA Pro: Settings → Extensions → Standalone Script → Run.</div>';
            loadGallery();
            return;
          }
        } catch (e) { /* keep polling */ }
      }
      status.className = "show err";
      status.innerHTML = '⏱️ Still not committed after a couple of minutes. It may have failed verification — ' +
        'check the <a href="' + REPO_URL + '" target="_blank" rel="noopener">repo</a>.';
    }

    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const idea = document.getElementById("idea").value.trim();
      if (!idea) return;
      const slug = slugify(idea);
      go.disabled = true; go.textContent = "Submitting…";
      status.className = "show"; status.textContent = "Submitting…";
      try {
        const r = await fetch("/submit", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idea }),
        });
        if (!r.ok) { status.className = "show err"; status.textContent = "⚠️ Webhook returned HTTP " + r.status; return; }
        f.reset();
        pollFor(slug);
      } catch (err) {
        status.className = "show err"; status.textContent = "⚠️ " + err.message;
      } finally {
        go.disabled = false; go.textContent = "Build it →";
      }
    });

    loadGallery();
  </script>
</body>
</html>`;

function readBody(req) {
  return new Promise((resolve) => {
    let d = "";
    req.on("data", (c) => (d += c));
    req.on("end", () => resolve(d));
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(PAGE);
  }
  if (req.method === "GET" && url.pathname === "/healthz") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("ok");
  }
  if (req.method === "GET" && url.pathname === "/api/schematics") {
    try {
      if (url.searchParams.get("fresh")) galleryCache = { at: 0, data: null };
      const items = await listSchematics();
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(items));
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: err.message }));
    }
  }
  if (req.method === "POST" && url.pathname === "/submit") {
    try {
      const idea = (JSON.parse((await readBody(req)) || "{}").idea || "").toString().trim();
      if (!idea) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "idea is required" }));
      }
      const upstream = await fetch(WEBHOOK_URL, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idea }),
      });
      res.writeHead(upstream.ok ? 200 : 502, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: upstream.ok, status: upstream.status }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: err.message }));
    }
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

server.listen(PORT, () => console.log("webhook-ui listening on :" + PORT));
