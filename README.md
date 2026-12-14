# Media Geeks

Private AI music video studio for Media Geeks. Make shots with fal.ai models, pay per clip, edit to the beat.

- Runs on one Cloudflare Worker (site + API), with a D1 database and R2 storage.
- Pages are plain HTML/CSS/JS in `public/`; the API is in `src/worker.js`.
- Secrets (`FAL_KEY`, `SIGNUP_CODE`) live in Cloudflare, never in this repo.
- Cloudflare deploys automatically when `main` changes.
