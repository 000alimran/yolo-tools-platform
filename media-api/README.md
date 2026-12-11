# YOLO Media API

Universal video/audio downloader for the YOLO team. Runs on the YOLO VPS (Hostinger KVM 2, Coolify) and powers the **Team Downloader** on tools.theyolostudio.com (`/#team-downloader`).

- **yt-dlp** reads Facebook, Instagram, TikTok, YouTube, X, Reddit, LinkedIn, Threads, Vimeo and Pinterest links.
- **ffmpeg** merges the best video + sound into one H.264/AAC MP4 (plays in WhatsApp, Premiere, phones) or makes MP3/M4A.
- **Deno** (from PyPI) is the JS runtime yt-dlp needs for YouTube.
- yt-dlp updates itself every time the container starts, so a restart/redeploy fixes most "platform changed" breakages.

## How a download works

1. `POST /v1/info` with header `X-Team-Key` → title, thumbnail, quality options.
2. `POST /v1/prepare` with header `X-Team-Key` → a signed link that expires in 15 minutes.
3. `GET /v1/file/{token}` → the server downloads, merges/converts, streams the file and deletes it straight away. Nothing is stored.

The team key never appears in a URL or a log line.

## Deploy on Coolify (one time)

1. **DNS** — in Hostinger hPanel → Domains → theyolostudio.com → DNS, add an **A** record: name `media`, points to `189.72.158.25` (the VPS), TTL 300.
2. **Coolify** → Projects → *New Resource* → *Public Repository* → `https://github.com/000alimran/yolo-tools-platform`
   - Branch: `main`
   - Build pack: **Dockerfile**
   - Base directory: `/media-api`
   - Ports exposes: `8000`
   - Domain: `https://media.theyolostudio.com` (Coolify issues the SSL certificate)
3. **Environment variables** (Coolify → the resource → Environment Variables):

   | Name | Value |
   | --- | --- |
   | `TEAM_KEYS` | One or more long random keys, comma-separated (e.g. one per team member, so one can be revoked alone). |
   | `SIGNING_SECRET` | A different long random string (40+ characters). |
   | `ALLOWED_ORIGINS` | *(optional)* defaults to `https://tools.theyolostudio.com,https://admin.theyolostudio.com` + localhost |
   | `MAX_PARALLEL_JOBS` | *(optional)* default `2` — matches the KVM 2's 2 CPUs |
   | `MAX_DURATION_SECONDS` | *(optional)* default `10800` (3 h) |
   | `MAX_FILESIZE_MB` | *(optional)* default `2048` |

   Generate keys with a password manager or `openssl rand -hex 32`. Don't paste them into chats or commit them.
4. **Persistent storage** (for cookies, optional): mount a volume at `/data/cookies`.
5. Deploy. Check `https://media.theyolostudio.com/health` → `{"ok": true, ...}`.
6. Turn on **Auto Deploy** so pushes to `main` that touch `media-api/` redeploy it.

## When a platform asks for a login

Instagram, private Facebook posts and sometimes YouTube ("confirm you're not a bot") need cookies. Export cookies in Netscape `cookies.txt` format from a **throwaway account** (never a personal or client account) and put them in the cookies volume as:

```
/data/cookies/instagram.txt
/data/cookies/youtube.txt
/data/cookies/facebook.txt
```

The API picks them up per platform on the next request — no restart needed.

## Instagram Profile Downloader

`POST /v1/ig/profile` (team key) reads a profile and returns its posts a page at a time; every picture and video comes with a signed link to `GET /v1/ig/media/{token}`, which streams that one file from Instagram's CDN. Links last 2 hours (`IG_MEDIA_TTL_SECONDS`); nothing is stored.

- **Without cookies:** at best the newest 12 posts of a public profile, at up to 1080 px wide. In practice Instagram refuses the YOLO VPS outright (HTTP 429), so treat cookies as required.
- **With `/data/cookies/instagram.txt`:** the whole profile, page by page, at the largest size Instagram keeps (up to 1440 px wide). Use a throwaway account; if Instagram logs it out, export fresh cookies.
- Private accounts can't be read unless the cookie account follows them.
- The tool pauses 2.5 s between pages when loading a whole profile. Hammering Instagram gets the cookie account challenged.

## Local development

```bash
cd media-api
pip install -r requirements.txt   # plus ffmpeg on your machine
TEAM_KEYS=dev SIGNING_SECRET=dev uvicorn app.main:app --reload --port 8800
# frontend: VITE_MEDIA_API_URL=http://127.0.0.1:8800 npm run dev
```

`EXTRA_ALLOWED_HOSTS=127.0.0.1` lets you test with a local video file served over HTTP.

## Use it responsibly

This is an internal tool for content we own, our clients' content, and references we have permission to use. Several platforms' terms prohibit downloading, so keep it behind the team key and don't offer it publicly.
