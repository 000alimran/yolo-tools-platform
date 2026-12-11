"""
YOLO Media API — universal video/audio downloader for the YOLO team.

Runs on the YOLO VPS (Coolify) with yt-dlp + ffmpeg, so it can merge separate
video/audio streams (YouTube, Instagram, Reddit, LinkedIn) and convert to MP3.

Flow (the team key never goes into a URL):
  1. POST /v1/info      {url}                  header X-Team-Key -> title, thumbnail, options
  2. POST /v1/prepare   {url, option}          header X-Team-Key -> short-lived signed download link
  3. GET  /v1/file/{token}                     -> server downloads, merges/converts, streams the file, deletes it

Instagram profile picker (pictures and videos of a whole profile): /v1/ig/profile and /v1/ig/media — see below.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import http.cookiejar
import json
import os
import re
import shutil
import tempfile
import time
import unicodedata
from collections import defaultdict, deque
from pathlib import Path
from urllib.parse import urlparse, quote

import requests
import yt_dlp
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask

# ---------------------------------------------------------------- settings

def _env_list(name: str, default: str) -> list[str]:
    return [x.strip() for x in os.environ.get(name, default).split(",") if x.strip()]


TEAM_KEYS = set(_env_list("TEAM_KEYS", ""))  # comma-separated; one per person/device if you like
SIGNING_SECRET = os.environ.get("SIGNING_SECRET", "")
ALLOWED_ORIGINS = _env_list(
    "ALLOWED_ORIGINS",
    "https://tools.theyolostudio.com,https://admin.theyolostudio.com,http://localhost:5173,http://localhost:5179",
)
MAX_DURATION = int(os.environ.get("MAX_DURATION_SECONDS", str(3 * 60 * 60)))  # 3 h
MAX_FILESIZE = int(os.environ.get("MAX_FILESIZE_MB", "2048")) * 1024 * 1024
MAX_PARALLEL_JOBS = int(os.environ.get("MAX_PARALLEL_JOBS", "2"))
RATE_PER_MINUTE = int(os.environ.get("RATE_LIMIT_PER_MINUTE", "30"))
TOKEN_TTL = int(os.environ.get("TOKEN_TTL_SECONDS", "900"))
COOKIES_DIR = Path(os.environ.get("COOKIES_DIR", "/data/cookies"))
WORK_DIR = Path(os.environ.get("WORK_DIR", tempfile.gettempdir())) / "yolo-media"
WORK_DIR.mkdir(parents=True, exist_ok=True)

PLATFORMS: dict[str, re.Pattern[str]] = {
    "facebook": re.compile(r"(^|\.)(facebook\.com|fb\.watch|fb\.com|fb\.me)$"),
    "instagram": re.compile(r"(^|\.)(instagram\.com|instagr\.am)$"),
    "tiktok": re.compile(r"(^|\.)tiktok\.com$"),
    "youtube": re.compile(r"(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$"),
    "x": re.compile(r"(^|\.)(x\.com|twitter\.com)$"),
    "reddit": re.compile(r"(^|\.)(reddit\.com|redd\.it)$"),
    "linkedin": re.compile(r"(^|\.)linkedin\.com$"),
    "threads": re.compile(r"(^|\.)threads\.(net|com)$"),
    "vimeo": re.compile(r"(^|\.)vimeo\.com$"),
    "pinterest": re.compile(r"(^|\.)(pinterest\.[a-z.]+|pin\.it)$"),
}
EXTRA_HOSTS = _env_list("EXTRA_ALLOWED_HOSTS", "")  # for local testing only

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

# ---------------------------------------------------------------- app

app = FastAPI(title="YOLO Media API", version="1.0.0", docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Team-Key"],
    expose_headers=["Content-Disposition", "Content-Length"],
    max_age=600,
)

jobs = asyncio.Semaphore(MAX_PARALLEL_JOBS)
hits: dict[str, deque[float]] = defaultdict(deque)


class InfoBody(BaseModel):
    url: str


class PrepareBody(BaseModel):
    url: str
    option: str  # "best" | "1080" | "720" | "480" | "mp3" | "m4a"
    title: str | None = None


# ---------------------------------------------------------------- helpers

def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "?")


def rate_limit(request: Request, limit: int | None = None, bucket: str = "") -> None:
    now = time.time()
    q = hits[bucket + client_ip(request)]
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= (limit or RATE_PER_MINUTE):
        raise HTTPException(429, "Too many requests. Wait a minute and try again.")
    q.append(now)


def require_key(key: str | None) -> None:
    if not TEAM_KEYS:
        raise HTTPException(503, "The server has no team keys configured yet.")
    if not key or not any(hmac.compare_digest(key, k) for k in TEAM_KEYS):
        raise HTTPException(401, "Team key is missing or wrong.")


def detect_platform(url: str) -> tuple[str, str]:
    url = url.strip()
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    host = (urlparse(url).hostname or "").lower()
    for name, pattern in PLATFORMS.items():
        if pattern.search(host):
            return name, url
    if host in EXTRA_HOSTS:
        return "other", url
    raise HTTPException(400, "This link isn't supported yet. Try Facebook, Instagram, TikTok, YouTube, X, Reddit, LinkedIn, Threads, Vimeo or Pinterest.")


def cookie_file(platform: str) -> str | None:
    f = COOKIES_DIR / f"{platform}.txt"
    return str(f) if f.is_file() else None


def ydl_opts(platform: str, **extra) -> dict:
    opts = {
        "quiet": True,
        "noprogress": True,
        "no_warnings": True,
        "noplaylist": True,
        "socket_timeout": 25,
        "retries": 3,
        "http_headers": {"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"},
        "max_filesize": MAX_FILESIZE,
    }
    cf = cookie_file(platform)
    if cf:
        # yt-dlp writes cookies back; give it a private copy so the mounted file stays clean
        tmp = WORK_DIR / f"cookies-{platform}-{os.getpid()}.txt"
        shutil.copyfile(cf, tmp)
        opts["cookiefile"] = str(tmp)
    opts.update(extra)
    return opts


def friendly(exc: Exception) -> HTTPException:
    m = str(exc).lower()
    if "sign in to confirm" in m or "not a bot" in m:
        return HTTPException(403, "YouTube asked us to prove we're not a bot. Add YouTube cookies on the server (see README).")
    if "login" in m or "log in" in m or "cookies" in m or "private" in m or "authentication" in m:
        return HTTPException(403, "This post is private or the platform wants a login. Add cookies for this platform on the server, or use a public link.")
    if "max_filesize" in m or "larger than max" in m or "file is larger" in m:
        return HTTPException(413, "This file is bigger than the server allows.")
    if "unsupported url" in m or "no video" in m or "cannot parse" in m or "unable to extract" in m:
        return HTTPException(422, "Couldn't find a video at this link. Check it's a direct post, reel or video link.")
    if "not available" in m or "removed" in m or "404" in m:
        return HTTPException(404, "This video is no longer available.")
    if "429" in m or "rate" in m:
        return HTTPException(429, "The platform is rate-limiting us. Try again in a few minutes.")
    return HTTPException(502, "The platform didn't return this video. Try again or try another link.")


def safe_name(title: str | None, fallback: str = "yolo-download") -> str:
    t = unicodedata.normalize("NFC", title or "")
    t = re.sub(r'[\\/:*?"<>|\x00-\x1f#%&{}$!\'@+`=]+', " ", t)
    t = re.sub(r"\s+", " ", t).strip(" .")[:90]
    return t or fallback


def sign(payload: dict) -> str:
    if not SIGNING_SECRET:
        raise HTTPException(503, "The server has no signing secret configured yet.")
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    mac = hmac.new(SIGNING_SECRET.encode(), raw.encode(), hashlib.sha256).hexdigest()[:32]
    return f"{raw}.{mac}"


def unsign(token: str, expired: str = "This download link expired. Fetch the video again.") -> dict:
    try:
        raw, mac = token.rsplit(".", 1)
    except ValueError:
        raise HTTPException(400, "Bad download link.")
    good = hmac.new(SIGNING_SECRET.encode(), raw.encode(), hashlib.sha256).hexdigest()[:32]
    if not SIGNING_SECRET or not hmac.compare_digest(mac, good):
        raise HTTPException(403, "This download link is not valid.")
    payload = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
    if payload.get("exp", 0) < time.time():
        raise HTTPException(410, expired)
    return payload


def format_for(option: str) -> dict:
    """yt-dlp settings per option. Prefer H.264/AAC MP4 so files play everywhere (WhatsApp, Premiere, phones)."""
    if option == "mp3":
        return {
            "format": "bestaudio/best",
            "postprocessors": [{"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": "192"}],
        }
    if option == "m4a":
        return {
            "format": "bestaudio[ext=m4a]/bestaudio/best",
            "postprocessors": [{"key": "FFmpegExtractAudio", "preferredcodec": "m4a"}],
        }
    cap = {"1080": 1080, "720": 720, "480": 480}.get(option)
    h = f"[height<={cap}]" if cap else ""
    return {
        "format": (
            f"bv*{h}[vcodec^=avc1]+ba[acodec^=mp4a]/"
            f"bv*{h}[ext=mp4]+ba[ext=m4a]/"
            f"b{h}[ext=mp4]/bv*{h}+ba/b{h}/b"
        ),
        "merge_output_format": "mp4",
        "postprocessor_args": {"merger": ["-movflags", "+faststart"]},
    }


def summarize(info: dict) -> dict:
    heights = sorted(
        {f.get("height") for f in info.get("formats") or [] if f.get("height") and f.get("vcodec") != "none"},
        reverse=True,
    )
    # Codec unknown (None) usually means a progressive file with picture; only "none" means audio-only.
    has_video = bool(heights) or any(f.get("vcodec") != "none" for f in info.get("formats") or [])
    options = []
    if has_video or not info.get("formats"):
        top = heights[0] if heights else None
        options.append({"id": "best", "label": f"Best quality{f' ({top}p)' if top else ''}", "kind": "video", "ext": "mp4"})
        for cap in (1080, 720, 480):
            if top and top > cap and any(h <= cap for h in heights):
                options.append({"id": str(cap), "label": f"{cap}p", "kind": "video", "ext": "mp4"})
    options.append({"id": "mp3", "label": "MP3 audio", "kind": "audio", "ext": "mp3"})
    options.append({"id": "m4a", "label": "M4A audio (original)", "kind": "audio", "ext": "m4a"})
    return {
        "id": info.get("id"),
        "title": info.get("title") or info.get("description") or "Untitled video",
        "uploader": info.get("uploader") or info.get("channel") or info.get("uploader_id"),
        "duration": info.get("duration"),
        "thumbnail": info.get("thumbnail"),
        "webpage_url": info.get("webpage_url"),
        "max_height": heights[0] if heights else None,
        "options": options,
    }


def extract(url: str, platform: str) -> dict:
    with yt_dlp.YoutubeDL(ydl_opts(platform, skip_download=True)) as ydl:
        info = ydl.extract_info(url, download=False)
    if info.get("_type") == "playlist" or info.get("entries"):
        entries = [e for e in (info.get("entries") or []) if e]
        if not entries:
            raise yt_dlp.utils.DownloadError("No video formats found")
        info = entries[0]
    if info.get("duration") and info["duration"] > MAX_DURATION:
        raise HTTPException(413, f"Videos longer than {MAX_DURATION // 60} minutes aren't allowed on this server.")
    return info


def download(url: str, platform: str, option: str, workdir: Path) -> Path:
    outtmpl = str(workdir / "media.%(ext)s")
    with yt_dlp.YoutubeDL(ydl_opts(platform, outtmpl=outtmpl, **format_for(option))) as ydl:
        ydl.extract_info(url, download=True)
    files = [p for p in workdir.iterdir() if p.is_file() and p.name.startswith("media.") and not p.name.endswith((".part", ".ytdl"))]
    if not files:
        raise yt_dlp.utils.DownloadError("No file was produced")
    return max(files, key=lambda p: p.stat().st_size)


# ---------------------------------------------------------------- routes

@app.get("/health")
def health():
    return {"ok": True, "yt_dlp": yt_dlp.version.__version__, "ffmpeg": bool(shutil.which("ffmpeg")), "keys": bool(TEAM_KEYS)}


@app.get("/v1/platforms")
def platforms():
    return {"platforms": list(PLATFORMS)}


@app.post("/v1/info")
async def info_route(body: InfoBody, request: Request, x_team_key: str | None = Header(default=None)):
    rate_limit(request)
    require_key(x_team_key)
    platform, url = detect_platform(body.url)
    try:
        info = await asyncio.wait_for(asyncio.to_thread(extract, url, platform), timeout=90)
    except HTTPException:
        raise
    except asyncio.TimeoutError:
        raise HTTPException(504, "The platform took too long to answer. Try again.")
    except Exception as exc:
        print(f"[info] {platform} {url}: {exc}", flush=True)
        raise friendly(exc)
    return {"platform": platform, "url": url, **summarize(info)}


@app.post("/v1/prepare")
async def prepare(body: PrepareBody, request: Request, x_team_key: str | None = Header(default=None)):
    rate_limit(request)
    require_key(x_team_key)
    platform, url = detect_platform(body.url)
    if body.option not in {"best", "1080", "720", "480", "mp3", "m4a"}:
        raise HTTPException(400, "Unknown download option.")
    token = sign({"u": url, "p": platform, "o": body.option, "t": safe_name(body.title), "exp": int(time.time()) + TOKEN_TTL})
    return {"path": f"/v1/file/{token}", "expires_in": TOKEN_TTL}


@app.get("/v1/file/{token}")
async def file_route(token: str, request: Request):
    rate_limit(request)
    data = unsign(token)
    workdir = Path(tempfile.mkdtemp(prefix="job-", dir=WORK_DIR))
    cleanup = BackgroundTask(shutil.rmtree, workdir, ignore_errors=True)
    try:
        async with jobs:
            path = await asyncio.wait_for(asyncio.to_thread(download, data["u"], data["p"], data["o"], workdir), timeout=1800)
    except Exception as exc:
        shutil.rmtree(workdir, ignore_errors=True)
        if isinstance(exc, HTTPException):
            raise
        if isinstance(exc, asyncio.TimeoutError):
            raise HTTPException(504, "This download took too long.")
        print(f"[file] {data['p']} {data['u']} {data['o']}: {exc}", flush=True)
        raise friendly(exc)

    ext = path.suffix.lstrip(".") or "bin"
    name = f"{data.get('t') or 'yolo-download'}.{ext}"
    ascii_name = name.encode("ascii", "ignore").decode() or f"yolo-download.{ext}"
    media = {"mp4": "video/mp4", "mp3": "audio/mpeg", "m4a": "audio/mp4", "webm": "video/webm"}.get(ext, "application/octet-stream")
    return FileResponse(
        path,
        media_type=media,
        background=cleanup,
        headers={
            "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name)}",
            "Cache-Control": "no-store",
        },
    )


# ---------------------------------------------------------------- Instagram profile picker
#
#   POST /v1/ig/profile  {url, cursor?}   header X-Team-Key -> profile + a page of posts, every picture/video
#                                                              with a signed thumbnail link and a signed full-size link
#   GET  /v1/ig/media/{token}             -> streams that one file from Instagram's CDN (nothing is stored)
#
# Full size means the largest version Instagram serves (up to 1440 px wide when logged in, 1080 px otherwise).
# Without /data/cookies/instagram.txt only the newest 12 posts of a public profile can be read.

IG_APP_ID = os.environ.get("IG_APP_ID", "936619743392459")  # the public id of instagram.com's own web app
IG_PAGE = 12
IG_MEDIA_TTL = int(os.environ.get("IG_MEDIA_TTL_SECONDS", "7200"))
IG_MEDIA_RATE = int(os.environ.get("IG_MEDIA_RATE_PER_MINUTE", "900"))
IG_CDN = re.compile(r"(^|\.)(cdninstagram\.com|fbcdn\.net)$")
IG_RESERVED = {
    "p", "reel", "reels", "tv", "explore", "stories", "accounts", "direct", "about", "developer", "legal",
    "privacy", "web", "api", "graphql", "challenge", "share", "s",
}
IG_USERNAME = re.compile(r"^[A-Za-z0-9._]{1,30}$")
IG_CURSOR = re.compile(r"^(\d{1,25}):([A-Za-z0-9_\-=]{1,400})$")


class IgProfileBody(BaseModel):
    url: str
    cursor: str | None = None


def ig_username(raw: str) -> str:
    raw = raw.strip()
    if raw.startswith("@"):
        raw = raw[1:]
    if IG_USERNAME.match(raw):
        return raw.lower()
    if not re.match(r"^https?://", raw, re.I):
        raw = "https://" + raw
    parsed = urlparse(raw)
    if not PLATFORMS["instagram"].search((parsed.hostname or "").lower()):
        raise HTTPException(400, "Paste an Instagram profile link, like instagram.com/username.")
    first = next((part for part in parsed.path.split("/") if part), "")
    if first.lower() in IG_RESERVED:
        raise HTTPException(400, "That is a post or reel link. Paste the profile link (instagram.com/username), or use the Team Downloader for one post.")
    if not IG_USERNAME.match(first):
        raise HTTPException(400, "Couldn't read a username from that link. It should look like instagram.com/username.")
    return first.lower()


def ig_session() -> tuple[requests.Session, bool]:
    s = requests.Session()
    s.headers.update({
        "User-Agent": UA,
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "X-IG-App-ID": IG_APP_ID,
        "X-Requested-With": "XMLHttpRequest",
        "Referer": "https://www.instagram.com/",
    })
    logged_in = False
    cf = cookie_file("instagram")
    if cf:
        jar = http.cookiejar.MozillaCookieJar()
        try:
            jar.load(cf, ignore_discard=True, ignore_expires=True)
        except Exception as exc:  # a broken cookies file must not take the tool down
            print(f"[ig] cookies file could not be read: {exc}", flush=True)
        else:
            for c in jar:
                if "instagram.com" in c.domain:
                    s.cookies.set_cookie(c)
                    if c.name == "csrftoken" and c.value:
                        s.headers["X-CSRFToken"] = c.value
                    if c.name == "sessionid" and c.value:
                        logged_in = True
    return s, logged_in


def ig_get(s: requests.Session, url: str, params: dict, logged_in: bool) -> dict:
    try:
        r = s.get(url, params=params, timeout=25, allow_redirects=False)
    except requests.RequestException:
        raise HTTPException(502, "Couldn't reach Instagram. Try again in a moment.")
    if r.status_code == 404:
        raise HTTPException(404, "No Instagram profile with that username.")
    if r.status_code == 429:
        if not logged_in:
            raise HTTPException(403, "Instagram is refusing the server without a login. Add cookies from a throwaway account on the server (media-api/README.md), then try again.")
        raise HTTPException(429, "Instagram is rate-limiting the server. Wait a few minutes and try again.")
    if r.status_code in (301, 302, 401, 403):
        if logged_in:
            raise HTTPException(403, "Instagram rejected the server's login. The cookies in /data/cookies/instagram.txt have probably expired — export fresh ones.")
        raise HTTPException(403, "Instagram wants a login for this. Add cookies from a throwaway account on the server (media-api/README.md).")
    try:
        data = r.json()
    except ValueError:
        data = None
    if r.status_code != 200 or not isinstance(data, dict):
        print(f"[ig] {url} -> {r.status_code} {r.text[:200]!r}", flush=True)
        raise HTTPException(502, "Instagram didn't return this profile. Try again in a few minutes.")
    return data


def _biggest(cands: list | None) -> dict | None:
    good = [c for c in cands or [] if isinstance(c, dict) and (c.get("url") or c.get("src"))]
    return max(good, key=lambda c: (c.get("width") or c.get("config_width") or 0) * (c.get("height") or c.get("config_height") or 1)) if good else None


def _thumb(cands: list | None) -> dict | None:
    good = [c for c in cands or [] if isinstance(c, dict) and (c.get("url") or c.get("src"))]
    if not good:
        return None
    width = lambda c: c.get("width") or c.get("config_width") or 0
    roomy = [c for c in good if width(c) >= 320]
    return min(roomy, key=width) if roomy else max(good, key=width)


def _src(c: dict | None) -> str | None:
    return (c.get("url") or c.get("src")) if c else None


def _ig_part_feed(m: dict) -> dict | None:
    """One picture or video from Instagram's app-style feed item."""
    images = (m.get("image_versions2") or {}).get("candidates")
    big, small = _biggest(images), _thumb(images)
    if m.get("media_type") == 2 or m.get("video_versions"):
        video = _biggest(m.get("video_versions"))
        if not video:
            return None
        return {"kind": "video", "url": _src(video), "thumb": _src(small) or _src(big), "w": video.get("width") or m.get("original_width"), "h": video.get("height") or m.get("original_height")}
    if not big:
        return None
    return {"kind": "image", "url": _src(big), "thumb": _src(small), "w": big.get("width"), "h": big.get("height")}


def _ig_part_graph(n: dict) -> dict | None:
    """One picture or video from the website's GraphQL node."""
    dims = n.get("dimensions") or {}
    resources = n.get("display_resources") or n.get("thumbnail_resources")
    small = _src(_thumb(resources)) or n.get("thumbnail_src") or n.get("display_url")
    if n.get("is_video") and n.get("video_url"):
        return {"kind": "video", "url": n["video_url"], "thumb": small, "w": dims.get("width"), "h": dims.get("height")}
    best = n.get("display_url") or _src(_biggest(resources))
    if not best:
        return None
    return {"kind": "image", "url": best, "thumb": small, "w": dims.get("width"), "h": dims.get("height")}


def _ig_post(code: str | None, taken: int | None, caption: str | None, parts: list[dict | None], pinned: bool = False) -> dict | None:
    parts = [p for p in parts if p and p.get("url")]
    if not parts or not code:
        return None
    return {"code": code, "taken_at": taken, "caption": (caption or "").strip()[:280], "pinned": pinned, "parts": parts}


def ig_fetch(username: str, cursor: str | None) -> dict:
    s, logged_in = ig_session()
    profile = None
    posts: list[dict | None] = []
    next_cursor = None
    notes: list[str] = []

    if cursor:
        m = IG_CURSOR.match(cursor)
        if not m:
            raise HTTPException(400, "Bad page cursor. Load the profile again.")
        user_id, max_id = m.group(1), m.group(2)
    else:
        data = ig_get(s, "https://www.instagram.com/api/v1/users/web_profile_info/", {"username": username}, logged_in)
        user = (data.get("data") or {}).get("user")
        if not user:
            raise HTTPException(404, "No Instagram profile with that username.")
        user_id, max_id = str(user.get("id") or ""), None
        timeline = user.get("edge_owner_to_timeline_media") or {}
        profile = {
            "username": user.get("username") or username,
            "full_name": user.get("full_name") or "",
            "avatar": user.get("profile_pic_url_hd") or user.get("profile_pic_url"),
            "is_private": bool(user.get("is_private")),
            "posts": timeline.get("count"),
        }
        if profile["is_private"] and not (user.get("followed_by_viewer") and logged_in):
            return {"profile": profile, "posts": [], "next_cursor": None, "notes": ["This account is private, so its posts can't be read."]}
        if not logged_in or not user_id.isdigit():
            for edge in timeline.get("edges") or []:
                n = edge.get("node") or {}
                kids = [(e.get("node") or {}) for e in ((n.get("edge_sidecar_to_children") or {}).get("edges") or [])]
                cap = next(iter((n.get("edge_media_to_caption") or {}).get("edges") or []), {}).get("node", {}).get("text")
                posts.append(_ig_post(n.get("shortcode"), n.get("taken_at_timestamp"), cap, [_ig_part_graph(k) for k in kids] if kids else [_ig_part_graph(n)], bool(n.get("pinned_for_users"))))
            total = profile["posts"] or 0
            if total > len(posts):
                notes.append("Showing the newest posts only. To page through the whole profile at the largest size, add Instagram cookies on the media server (media-api/README.md).")
            return {"profile": profile, "posts": posts, "next_cursor": None, "notes": notes}

    params = {"count": IG_PAGE}
    if max_id:
        params["max_id"] = max_id
    feed = ig_get(s, f"https://www.instagram.com/api/v1/feed/user/{user_id}/", params, logged_in)
    for it in feed.get("items") or []:
        kids = it.get("carousel_media") or []
        cap = (it.get("caption") or {}).get("text") if isinstance(it.get("caption"), dict) else None
        posts.append(_ig_post(it.get("code"), it.get("taken_at"), cap, [_ig_part_feed(k) for k in kids] if kids else [_ig_part_feed(it)], bool(it.get("timeline_pinned_user_ids"))))
    nxt = feed.get("next_max_id")
    if feed.get("more_available") and nxt and IG_CURSOR.match(f"{user_id}:{nxt}"):
        next_cursor = f"{user_id}:{nxt}"
    return {"profile": profile, "posts": posts, "next_cursor": next_cursor, "notes": notes}


def _ig_link(url: str | None, exp: int) -> str | None:
    if not url:
        return None
    parsed = urlparse(url)
    if parsed.scheme != "https" or not IG_CDN.search((parsed.hostname or "").lower()):
        return None
    return f"/v1/ig/media/{sign({'m': url, 'exp': exp})}"


@app.post("/v1/ig/profile")
async def ig_profile(body: IgProfileBody, request: Request, x_team_key: str | None = Header(default=None)):
    rate_limit(request)
    require_key(x_team_key)
    username = ig_username(body.url)
    try:
        data = await asyncio.wait_for(asyncio.to_thread(ig_fetch, username, body.cursor), timeout=60)
    except HTTPException:
        raise
    except asyncio.TimeoutError:
        raise HTTPException(504, "Instagram took too long to answer. Try again.")
    except Exception as exc:
        print(f"[ig] {username}: {exc!r}", flush=True)
        raise HTTPException(502, "Instagram's answer couldn't be read. It may have changed its pages — tell Imran.")

    exp = int(time.time()) + IG_MEDIA_TTL
    posts = []
    for post in data["posts"]:
        if not post:
            continue
        parts = []
        for part in post["parts"]:
            file = _ig_link(part["url"], exp)
            if file:
                parts.append({"kind": part["kind"], "w": part.get("w"), "h": part.get("h"), "file": file, "thumb": _ig_link(part.get("thumb"), exp)})
        if parts:
            posts.append({**post, "parts": parts})
    profile = data["profile"]
    if profile:
        profile["avatar"] = _ig_link(profile.get("avatar"), exp)
    return JSONResponse(
        {"username": username, "profile": profile, "posts": posts, "next_cursor": data["next_cursor"], "notes": data["notes"], "expires_in": IG_MEDIA_TTL},
        headers={"Cache-Control": "no-store"},
    )


@app.get("/v1/ig/media/{token}")
def ig_media(token: str, request: Request):
    rate_limit(request, IG_MEDIA_RATE, "ig-media:")
    data = unsign(token, "This picture link expired. Load the profile again.")
    url = data.get("m") or ""
    parsed = urlparse(url)
    if parsed.scheme != "https" or not IG_CDN.search((parsed.hostname or "").lower()):
        raise HTTPException(400, "Bad media link.")
    try:
        upstream = requests.get(url, stream=True, timeout=(10, 60), allow_redirects=False, headers={"User-Agent": UA, "Referer": "https://www.instagram.com/"})
    except requests.RequestException:
        raise HTTPException(502, "Couldn't reach Instagram's file server.")
    ctype = (upstream.headers.get("content-type") or "").split(";")[0].strip().lower()
    if upstream.status_code != 200 or not ctype.startswith(("image/", "video/")):
        upstream.close()
        if upstream.status_code in (403, 404, 410):
            raise HTTPException(410, "Instagram's link for this file expired. Load the profile again.")
        raise HTTPException(502, "Instagram didn't return this file.")
    length = upstream.headers.get("content-length")
    if length and length.isdigit() and int(length) > MAX_FILESIZE:
        upstream.close()
        raise HTTPException(413, "This file is bigger than the server allows.")

    def body():
        try:
            yield from upstream.iter_content(64 * 1024)
        finally:
            upstream.close()

    headers = {"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "cross-origin"}
    if length and length.isdigit() and not upstream.headers.get("content-encoding"):
        headers["Content-Length"] = length
    return StreamingResponse(body(), media_type=ctype, headers=headers)


@app.exception_handler(HTTPException)
async def http_error(_: Request, exc: HTTPException):
    return JSONResponse({"error": exc.detail}, status_code=exc.status_code, headers={"Cache-Control": "no-store"})


@app.on_event("startup")
async def sweep_old_jobs():
    """Remove leftovers from crashed jobs (older than 2 h) every 30 minutes."""

    async def loop():
        while True:
            cutoff = time.time() - 7200
            for p in WORK_DIR.glob("job-*"):
                try:
                    if p.stat().st_mtime < cutoff:
                        shutil.rmtree(p, ignore_errors=True)
                except FileNotFoundError:
                    pass
            await asyncio.sleep(1800)

    asyncio.create_task(loop())
