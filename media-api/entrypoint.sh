#!/bin/sh
# Platforms change often; pick up the newest yt-dlp on every (re)start. A failed update never blocks startup.
if [ "${AUTO_UPDATE_YTDLP:-1}" = "1" ]; then
  pip install --user --quiet --upgrade "yt-dlp[default]" >/dev/null 2>&1 \
    && echo "yt-dlp updated" || echo "yt-dlp update skipped"
fi
export PATH="$HOME/.local/bin:$PATH"
exec python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips="*" --workers 1
