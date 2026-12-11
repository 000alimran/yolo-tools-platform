# YOLO Tools

Live at **https://tools.theyolostudio.com** (Vercel; DNS on Hostinger).

Free, open-source tools by [The YOLO Studio](https://theyolostudio.com). Vite + React frontend with Vercel Functions.

## Tools

Each tool has its own URL (old `#…` links still work). Tools are registered in `src/tools/registry.ts` and load on demand.

| Tool | URL | Runs on | Who |
| --- | --- | --- | --- |
| Facebook Video Downloader (MP4 + MP3) | `/facebook-video-downloader` | Vercel (`api/facebook.py`, `api/download.ts`) + browser | Public |
| Website Grader | `/website-grader` | Vercel (`api/grade.ts`) + Google PageSpeed | Public · lead magnet |
| E-commerce Profit Calculator (COD) | `/ecommerce-profit-calculator` | Browser | Public · lead magnet |
| ROAS & Break-even Calculator | `/roas-calculator` | Browser | Public · lead magnet |
| Product Pricing Calculator | `/product-pricing-calculator` | Browser | Public · lead magnet |
| Courier Charge Compare | `/courier-charge-compare` | Browser (rates in `src/tools/CourierCompare.tsx`; visitor edits stay on their device) | Public · lead magnet |
| টাকা কথায় + Invoice / Quotation / Money Receipt | `/invoice-maker` | Browser (business details saved locally) | Public · lead magnet |
| WhatsApp Link & QR | `/whatsapp-link-generator` | Browser | Public |
| Brand Kit from URL | `/brand-kit` | Vercel (`api/brandkit.ts`) | Public · lead magnet |
| Background Remover | `/background-remover` | Browser (WASM) — ormbg 8-bit (Apache-2.0) via transformers.js from jsDelivr; model ~44 MB, downloaded once. BiRefNet was tried and fails on Apple GPUs / runs out of WASM memory | Public |
| Bangla Font Previewer | `/bangla-font-previewer` | Browser + Google Fonts | Public |
| Client Preview Watermarker | `/watermark` | Browser (images never uploaded) | Public |
| Audio Compressor & Converter | `/audio-compressor` | Browser; `/api/drive` streams public Google Drive links through (not stored) | Public |
| Website Cost Calculator | `/website-cost-calculator` | Browser | Public · lead magnet |
| Call Transcript + AI Call Notes | `/call-transcript` | Free: browser → `api/transcribe-free` → Groq Whisper · With speakers: ElevenLabs Scribe v3 · Notes: `api/call-notes` → Groq `gpt-oss-120b` (long calls sent in parts with pauses to stay in the free limit) | Team key |
| Reel Captioner | `/reel-captioner` | Browser (canvas + MediaRecorder, correct Bangla shaping) + `api/transcribe-free` word timings | Team key |
| Team Downloader (any platform) | `/team-downloader` | YOLO VPS (`media-api/`) | Team key |
| Instagram Profile Downloader | `/instagram-profile-downloader` | YOLO VPS (`media-api/`, routes `/v1/ig/*`) + browser (ZIP) | Team key |

### Environment variables (Vercel → Project → Settings → Environment Variables)

| Name | Used by | Notes |
| --- | --- | --- |
| `TEAM_KEYS` | Call Transcript | Comma-separated team keys — use the **same** keys as the media server so one key unlocks every team tool. |
| `GROQ_API_KEY` | Call Transcript, AI Call Notes, Reel Captioner | Free Groq key, no card: console.groq.com → API Keys. Free tier ≈ 2 h of audio per hour, 8 h per day; notes ≈ 200K tokens per day. |
| `GROQ_NOTES_MODEL` | AI Call Notes | Optional. Defaults to `openai/gpt-oss-120b`. |
| `ELEVENLABS_API_KEY` | Call Transcript (With speakers) | Optional. Uses the existing ElevenLabs plan's credits. |
| `GHL_WEBHOOK_URL` | Every lead form (`api/lead.ts`) | GoHighLevel inbound-webhook URL. Leads arrive tagged `yolo-tools` and `tool:<slug>`. Without it, leads are only logged. |
| `PSI_API_KEY` | Website Grader | Optional free Google PageSpeed key; avoids the shared quota. |

### How the Call Transcript keeps audio and keys safe

**Free engine (default):** the browser decodes the recording, shrinks it to 16 kHz mono 32 kbps MP3 and cuts it at quiet moments into ~10-minute parts (~2.4 MB each), which `api/transcribe-free` forwards to Whisper large-v3 on Groq's free tier. Costs nothing; no speaker labels.

**With speakers:** 
The browser asks `api/transcribe-token` (team key required) for a **single-use ElevenLabs token** (valid 15 min, one request) and uploads the file straight to ElevenLabs. The API key never reaches the browser, the audio never touches our servers, and there's no file-size limit from Vercel. Model: `scribe_v3` with diarization, inferred speaker names, audio-event tags and optional Bangla+English mixed mode.

### URL-fetching tools are locked to the public web

`api/_lib/net.ts` resolves every URL the Website Grader and Brand Kit fetch and refuses private, loopback, link-local and cloud-metadata addresses (re-checked on every redirect), non-standard ports and responses over 2.5 MB.

## Facebook Video Downloader — how it works

1. `api/facebook.py` (Python, [yt-dlp](https://github.com/yt-dlp/yt-dlp)) reads a public Facebook video, reel or watch link and returns the HD/SD MP4 links and the audio-only stream. Nothing is stored.
2. `api/download.ts` streams the file from Facebook's CDN back with a proper file name. Only `*.fbcdn.net` links are accepted, so it cannot be used as an open proxy.
3. MP3 is made **in the browser** (`src/mp3Worker.ts`, lamejs): the audio is decoded with the Web Audio API and encoded to 128/192/320 kbps MP3 in a Web Worker. No ffmpeg on the server.

### Optional: cookies

If Facebook starts asking Vercel's servers to log in, add an environment variable `FB_COOKIES` in Vercel with the contents of a Netscape-format `cookies.txt` from a **throwaway** Facebook account. Never use a personal or business account's cookies.

### Keeping it working

Facebook changes its pages often. When downloads start failing, redeploy so Vercel installs the latest `yt-dlp` (`requirements.txt` uses `>=`).

## Team Downloader / media API

`media-api/` is a separate Docker service (FastAPI + yt-dlp + ffmpeg) that runs on the YOLO VPS via Coolify at `media.theyolostudio.com`. It handles every platform, merges separate video and audio streams, and converts to MP3. The site talks to it from `src/TeamDownloader.tsx`; set `VITE_MEDIA_API_URL` on Vercel only if the API moves. Deployment steps: [media-api/README.md](media-api/README.md).

The **Instagram Profile Downloader** (`src/tools/InstagramProfile.tsx`) uses the same server and team key: paste a profile link, tick posts, and the browser fetches each picture or video at the largest size Instagram serves and packs them into one ZIP. It needs Instagram cookies on the server to go past the newest 12 posts — see the media API README.

## Design

The look follows [theyolostudio.com](https://theyolostudio.com) so the tools feel like part of the studio site:

- **Type:** Geist for everything, Instrument Serif italic for accent words (`<em>`), Hind Siliguri as the Bengali fallback — all from Google Fonts.
- **Canvas:** black background with a 22px dot grid and plum side glows (`.backdrop`). Dark is the default; the header switch flips to the site's light palette (`#fbf9fb` / plum `#502150`) and remembers the choice.
- **Pieces:** floating glass header, white pill buttons (`.yolo-btn`, `.yolo-btn--ghost`), hairline cards with a plum corner glow (`.card`), pill inputs (`.field`).
- All colors live as CSS variables at the top of `src/styles.css` (one block per theme) — change them there, not in components.
- The logo loads from `theyolostudio.com/brand/yolo-studio-logo.webp`, with a plum "Y" badge as fallback.

## Development

```bash
npm install
npm run dev        # frontend only
vercel dev         # frontend + API functions
```

Please only download content you own or have permission to use.
