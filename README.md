# PCB Factory — Webhook UI

A tiny web form to trigger the SuperPlane PCB-factory **new-build** webhook without curl.

The browser can't POST to the SuperPlane webhook directly (it returns no CORS headers),
so this zero-dependency Node service serves a form and **forwards the request server-side**.
It also shows a **gallery** of existing schematics and **live build status** with quick links.

- `GET /` — the form, live status, and the schematic gallery
- `POST /submit` — forwards `{ "idea": "..." }` to `WEBHOOK_URL`
- `GET /api/schematics` — lists `scripts/<slug>/` folders from the repo (cached 20s; `?fresh=1` to bypass)
- `GET /healthz` — health check

After you submit, the page computes the expected slug and polls `/api/schematics` until the
new folder appears, stepping through Spec → Code → Verify → Commit, then shows quick links to
the GitHub folder, the raw script, and the EasyEDA Pro download.

## Deploy on Render

1. **New → Blueprint**, connect this repo (`render.yaml` is at the root).
2. Or **New → Web Service**: runtime **Node**, build `npm install`, start `npm start`, free plan.
3. Set the `WEBHOOK_URL` env var to your SuperPlane webhook URL (a default is baked in).
4. Open the Render URL, type an idea, submit. The pipeline commits a schematic in ~30–60s.

## Run locally

```bash
WEBHOOK_URL="https://app.superplane.com/api/v1/webhooks/<id>" npm start
# open http://localhost:3000
```

## Config

| Env | Purpose |
|---|---|
| `WEBHOOK_URL` | SuperPlane new-build webhook URL |
| `REPO` | `owner/repo` holding the schematics (gallery source). Default `DerrickKJr/Schematics` |
| `GITHUB_TOKEN` | Optional but recommended — a read-only token raises the GitHub API limit from 60/hr to 5000/hr (the status poll makes several calls per build) |
| `PORT` | Provided by Render automatically |
