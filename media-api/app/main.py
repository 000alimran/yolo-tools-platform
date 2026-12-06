"""
YOLO Media API — universal video/audio downloader for the YOLO team.

Runs on the YOLO VPS (Coolify) with yt-dlp + ffmpeg, so it can merge separate
video/audio streams (YouTube, Instagram, Reddit, LinkedIn) and convert to MP3.

Flow (the team key never goes into a URL):
  1. POST /v1/info      {url}                  header X-Team-Key -> title, thumbnail, options
  2. POST /v1/prepare   {url, option}          header X-Team-Key -> short-lived signed download link
  3. GET  /v1/file/{token}                     -> server downloads, merges/converts, streams the file, deletes it
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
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

import yt_dlp
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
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


def rate_limit(request: Request) -> None:
    now = time.time()
    q = hits[client_ip(request)]
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= RATE_PER_MINUTE:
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


def unsign(token: str) -> dict:
    try:
        raw, mac = token.rsplit(".", 1)
    except ValueError:
        raise HTTPException(400, "Bad download link.")
    good = hmac.new(SIGNING_SECRET.encode(), raw.encode(), hashlib.sha256).hexdigest()[:32]
    if not SIGNING_SECRET or not hmac.compare_digest(mac, good):
        raise HTTPException(403, "This download link is not valid.")
    payload = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
    if payload.get("exp", 0) < time.time():
        raise HTTPException(410, "This download link expired. Fetch the video again.")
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
