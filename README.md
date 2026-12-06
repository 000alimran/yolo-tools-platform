# YOLO Tools

Free, open-source tools by [The YOLO Studio](https://theyolostudio.com). Vite + React frontend with Vercel Functions.

## Tools

| Tool | Link |
| --- | --- |
| Website Cost Calculator | `/#website-cost-calculator` |
| Facebook Video Downloader (MP4 + MP3) | `/#facebook-downloader` |

## Facebook Video Downloader — how it works

1. `api/facebook.py` (Python, [yt-dlp](https://github.com/yt-dlp/yt-dlp)) reads a public Facebook video, reel or watch link and returns the HD/SD MP4 links and the audio-only stream. Nothing is stored.
2. `api/download.ts` streams the file from Facebook's CDN back with a proper file name. Only `*.fbcdn.net` links are accepted, so it cannot be used as an open proxy.
3. MP3 is made **in the browser** (`src/mp3Worker.ts`, lamejs): the audio is decoded with the Web Audio API and encoded to 128/192/320 kbps MP3 in a Web Worker. No ffmpeg on the server.

### Optional: cookies

If Facebook starts asking Vercel's servers to log in, add an environment variable `FB_COOKIES` in Vercel with the contents of a Netscape-format `cookies.txt` from a **throwaway** Facebook account. Never use a personal or business account's cookies.

### Keeping it working

Facebook changes its pages often. When downloads start failing, redeploy so Vercel installs the latest `yt-dlp` (`requirements.txt` uses `>=`).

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
