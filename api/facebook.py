"""
GET /api/facebook?url=<facebook video/reel/watch link>

Reads a public Facebook video with yt-dlp (no download happens here) and
returns its title, thumbnail and the direct media links the UI needs:
  - videos: progressive MP4s that already contain sound (HD / SD)
  - audio:  the best audio-only stream (used for MP3 / M4A), if Facebook offers one

Optional env var FB_COOKIES: Netscape-format cookies.txt content. Only needed
if Facebook starts asking for a login from Vercel's servers.
"""

from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
import json
import os
import re

import yt_dlp

ALLOWED_HOSTS = re.compile(r"(^|\.)(facebook\.com|fb\.watch|fb\.com|fb\.me)$", re.I)
COOKIE_PATH = "/tmp/fb_cookies.txt"


def _cookie_file():
    raw = os.environ.get("FB_COOKIES", "").strip()
    if not raw:
        return None
    if not os.path.exists(COOKIE_PATH):
        with open(COOKIE_PATH, "w", encoding="utf-8") as fh:
            fh.write(raw if raw.startswith("# Netscape") else "# Netscape HTTP Cookie File\n" + raw)
    return COOKIE_PATH


def _is_http(fmt):
    return (fmt.get("protocol") or "https").startswith("http") and fmt.get("url")


def _friendly_error(message: str) -> tuple[int, str]:
    m = message.lower()
    if "login" in m or "log in" in m or "cookies" in m or "private" in m:
        return 403, "This video is private or Facebook asked for a login. Only public videos can be downloaded."
    if "unsupported url" in m or "no video formats" in m or "cannot parse" in m:
        return 422, "We couldn't find a video at this link. Check that it is a public video, reel or watch link."
    if "not available" in m or "removed" in m or "404" in m:
        return 404, "This video is no longer available."
    if "429" in m or "rate" in m:
        return 429, "Facebook is rate-limiting us right now. Please try again in a minute."
    return 502, "Facebook didn't return this video. Please try again, or try another link."


def extract(url: str) -> dict:
    opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": True,
        "socket_timeout": 20,
        "http_headers": {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Accept-Language": "en-US,en;q=0.9",
        },
    }
    cookies = _cookie_file()
    if cookies:
        opts["cookiefile"] = cookies

    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=False)

    # A post can hold several videos; take the first one.
    if info.get("_type") == "playlist" or info.get("entries"):
        entries = [e for e in (info.get("entries") or []) if e]
        if not entries:
            raise yt_dlp.utils.DownloadError("No video formats found")
        info = entries[0]

    formats = [f for f in (info.get("formats") or []) if _is_http(f)]

    # Progressive files (video + sound in one MP4). Facebook's "hd"/"sd" links carry
    # no codec info, DASH entries do; video-only DASH has acodec == "none".
    videos, seen = [], set()
    for f in formats:
        if f.get("vcodec") == "none" or f.get("acodec") == "none":
            continue
        fid = (f.get("format_id") or "").lower()
        height = f.get("height")
        label = f"{height}p" if height else ("HD" if "hd" in fid else "SD" if "sd" in fid else fid.upper() or "Video")
        if f["url"] in seen:
            continue
        seen.add(f["url"])
        videos.append({
            "label": label,
            "quality": "hd" if ("hd" in fid or (height or 0) >= 720) else "sd",
            "height": height,
            "ext": f.get("ext") or "mp4",
            "size": f.get("filesize") or f.get("filesize_approx"),
            "url": f["url"],
        })
    # HD first, then by height
    videos.sort(key=lambda v: (v["quality"] != "hd", -(v["height"] or 0)))
    # Keep one entry per label
    unique = {}
    for v in videos:
        unique.setdefault(v["label"], v)
    videos = list(unique.values())

    audio_only = [f for f in formats if f.get("vcodec") == "none" and f.get("acodec") not in (None, "none")]
    audio_only.sort(key=lambda f: f.get("abr") or f.get("tbr") or 0, reverse=True)
    audio = None
    if audio_only:
        a = audio_only[0]
        audio = {
            "ext": a.get("ext") or "m4a",
            "abr": a.get("abr") or a.get("tbr"),
            "size": a.get("filesize") or a.get("filesize_approx"),
            "url": a["url"],
        }

    if not videos and not audio:
        raise yt_dlp.utils.DownloadError("No video formats found")

    return {
        "id": info.get("id"),
        "title": info.get("title") or info.get("description") or "Facebook video",
        "uploader": info.get("uploader") or info.get("channel"),
        "duration": info.get("duration"),
        "thumbnail": info.get("thumbnail"),
        "webpage_url": info.get("webpage_url") or url,
        "videos": videos,
        "audio": audio,
    }


class handler(BaseHTTPRequestHandler):
    def _send(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.end_headers()

    def do_GET(self):
        query = parse_qs(urlparse(self.path).query)
        url = (query.get("url") or [""])[0].strip()
        if not url:
            return self._send(400, {"error": "Paste a Facebook video link first."})
        if not re.match(r"^https?://", url, re.I):
            url = "https://" + url
        host = urlparse(url).hostname or ""
        if not ALLOWED_HOSTS.search(host):
            return self._send(400, {"error": "That doesn't look like a Facebook link."})
        try:
            return self._send(200, extract(url))
        except Exception as exc:  # yt-dlp raises many error types
            print(f"[facebook] extract failed for {url}: {exc}")
            status, message = _friendly_error(str(exc))
            return self._send(status, {"error": message})
