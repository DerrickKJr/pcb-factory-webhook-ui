// Minimal zero-dependency proxy + form for triggering the SuperPlane "new build" webhook.
// The browser cannot POST JSON to the webhook directly (it sends no CORS headers), so this
// service serves a form and forwards the idea to the webhook server-side.
//
// Config (env):
//   WEBHOOK_URL  - the SuperPlane webhook URL (defaults to the fierce-mission new-build hook)
//   PORT         - provided by Render automatically

const http = require("http");

const WEBHOOK_URL =
  process.env.WEBHOOK_URL ||
  "https://app.superplane.com/api/v1/webhooks/cbbbe7b6-0298-427d-b12b-b665b5aafe19";
const PORT = process.env.PORT || 3000;

const PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PCB Factory — new schematic</title>
  <style>
    :root { color-scheme: light dark; }
    body { font: 16px/1.5 system-ui, sans-serif; max-width: 640px; margin: 6vh auto; padding: 0 1rem; }
    h1 { font-size: 1.4rem; }
    p.sub { color: #888; margin-top: -0.5rem; }
    textarea { width: 100%; min-height: 6rem; padding: 0.75rem; font: inherit; border-radius: 8px;
      border: 1px solid #8884; box-sizing: border-box; }
    button { margin-top: 0.75rem; padding: 0.6rem 1.2rem; font: inherit; font-weight: 600;
      border: 0; border-radius: 8px; background: #1f6feb; color: #fff; cursor: pointer; }
    button:disabled { opacity: 0.6; cursor: progress; }
    #out { margin-top: 1rem; padding: 0.75rem 1rem; border-radius: 8px; display: none; }
    #out.ok { display: block; background: #d7f8d7; color: #14532d; }
    #out.err { display: block; background: #ffd7d7; color: #7a1414; }
    .ex { font-size: 0.85rem; color: #888; }
  </style>
</head>
<body>
  <h1>⚡ PCB Software Factory</h1>
  <p class="sub">Describe a circuit. It gets spec'd, coded, verified, and committed to GitHub as an EasyEDA script.</p>
  <form id="f">
    <textarea id="idea" name="idea" required
      placeholder="e.g. a 3V coin cell powering an LED through a current-limiting resistor"></textarea>
    <div class="ex">Examples: "blink an LED at 3V" · "5V supply with a 100nF decoupling capacitor"</div>
    <button id="go" type="submit">Build it →</button>
  </form>
  <div id="out"></div>
  <script>
    const f = document.getElementById("f");
    const out = document.getElementById("out");
    const go = document.getElementById("go");
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const idea = document.getElementById("idea").value.trim();
      if (!idea) return;
      go.disabled = true; go.textContent = "Submitting…";
      out.className = ""; out.textContent = "";
      try {
        const r = await fetch("/submit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idea }),
        });
        if (r.ok) {
          out.className = "ok";
          out.textContent = "✅ Sent! The pipeline is building your schematic — it'll be committed to GitHub in ~30–60s.";
          f.reset();
        } else {
          out.className = "err";
          out.textContent = "⚠️ Webhook returned HTTP " + r.status + ". Try again.";
        }
      } catch (err) {
        out.className = "err";
        out.textContent = "⚠️ " + err.message;
      } finally {
        go.disabled = false; go.textContent = "Build it →";
      }
    });
  </script>
</body>
</html>`;

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(PAGE);
  }
  if (req.method === "GET" && req.url === "/healthz") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("ok");
  }
  if (req.method === "POST" && req.url === "/submit") {
    try {
      const raw = await readBody(req);
      const idea = (JSON.parse(raw || "{}").idea || "").toString().trim();
      if (!idea) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "idea is required" }));
      }
      const upstream = await fetch(WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
