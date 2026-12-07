# Our School Christmas Tree 🎄

One shared, slowly rotating 3D Christmas tree for the whole school. Anyone with the link can hang an
ornament (with an optional wish, which can be sealed until Christmas). Everyone sees new ornaments appear live.

```
docs/      → the website (hosted free on GitHub Pages)
server/    → the tiny backend (hosted free on Render), zero npm dependencies
render.yaml, server/supabase.sql → deploy helpers
```

Why a backend at all? GitHub Pages only serves static files, so it cannot remember ornaments.
Render's free disk is wiped on every redeploy, so ornaments are stored in a free **Supabase** database instead.

---

## 1. Personalise (5 minutes)

1. Replace `docs/assets/school.jpg` with your school photo (landscape, ≥ 1600 px wide, under ~500 KB for fast loading).
   The site blurs and tints it with your blue automatically.
2. Open `docs/config.js` and set `SCHOOL_NAME`, `SCHOOL_SHORT` (letters in the round crest), and optionally `CREST_IMAGE` (your logo).
3. Replace `docs/assets/og.png` (1200×630) with a screenshot of the finished tree. This is the preview image shown on Facebook, Messenger and Viber.
4. In `docs/index.html`, replace `YOUR-USERNAME` / `YOUR-REPO` in the `og:` and `twitter:` meta tags with your real GitHub Pages address (after step 4 below).

## 2. Database (Supabase, free)

1. Create a project at <https://supabase.com>. ZA0ECPQwf80igDZJ
2. **SQL Editor → New query**, paste the contents of `server/supabase.sql`, **Run**.
3. **Project Settings → API**: copy the **Project URL** and the **`service_role` secret key**. Keep the key private; never put it in `docs/`.

## 3. Backend (Render, free)

1. Push this whole folder to a GitHub repository.
2. On <https://render.com>: **New → Web Service** → pick your repo.
   - **Root Directory:** `server`
   - **Build Command:** `echo ok`   **Start Command:** `node server.js`   **Instance type:** Free
   (Or use **New → Blueprint**, which reads `render.yaml`.)
3. Add environment variables:

   | Variable | Value |
   |---|---|
   | `SUPABASE_URL` | your Project URL |
   | `SUPABASE_SERVICE_KEY` | your `service_role` key |
   | `ALLOWED_ORIGINS` | `https://YOUR-USERNAME.github.io` (no trailing slash and no path) |
   | `ADMIN_KEY` | a long random password for the moderation page |
   | `MAX_PER_DEVICE` | optional, default `5` |
   | `REVEAL_AT` | optional, when sealed wishes open. Default is Dec 25, 00:00 Philippine time |

4. Deploy, then copy your service URL (e.g. `https://school-tree-api.onrender.com`).
   Visiting `/health` on it should show `{"ok":true,...}`.

## 4. Website (GitHub Pages, free)

1. Put your Render URL in `docs/config.js` → `API_URL`. Commit and push.
2. Repo **Settings → Pages → Build and deployment**: *Deploy from a branch*, branch `main`, folder **`/docs`**.
3. Your site appears at `https://YOUR-USERNAME.github.io/YOUR-REPO/`. Share that link!

## Moderation

Open `https://YOUR-USERNAME.github.io/YOUR-REPO/admin.html`, enter your `ADMIN_KEY`, and press **Remove** on anything
inappropriate. It disappears from every open tab instantly. Visitors can also remove their own ornaments.
Words to block live in `server/profanity.js` (English + Filipino, easy to extend).

## Good to know

- **Cold starts:** Render's free service sleeps after ~15 minutes idle and takes up to a minute to wake. The site shows
  "Waking up the tree…" and keeps retrying. Before an assembly or announcement, open the site once to wake it.
  A free uptime pinger (e.g. UptimeRobot hitting `/health` every 10 min) keeps it awake.
- **Limits:** 5 ornaments per device (stored in the browser, so it deters casual spam but is not unbreakable), 20 posts/min per IP,
  500 ornaments total (`MAX_TOTAL`). Everything is validated and HTML-stripped on the server.
- **Sealed wishes:** the server never sends the text of a sealed wish before `REVEAL_AT`, so it cannot be read by
  peeking at the network traffic. Open tabs update automatically at the reveal time.
- **Music:** off by default; a soft generated music box plays when someone taps the speaker. To use your own file, set `MUSIC_URL`.
- **Privacy:** the server stores the name and wish people type, plus a random device id. It keeps IP addresses in memory only (for rate limits).

## Run locally

```bash
cd server && ADMIN_KEY=test node server.js        # http://localhost:3000 (stores in server/data/ornaments.json)
cd docs && python3 -m http.server 8080            # http://localhost:8080 (config.js already points to localhost:3000)
```
