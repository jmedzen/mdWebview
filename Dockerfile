FROM node:24-alpine

WORKDIR /app

# Copy package files and install exactly the locked production dependencies
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force \
 && apk add --no-cache su-exec ffmpeg
# ffmpeg：朗讀（TTS）把 audio.cpp 回傳的 WAV 轉成 AAC（約十分之一大小）並做響度正規化；沒有它時改存 WAV。

# edge-tts：朗讀的微軟 Edge 線上音色（edge-zh-*）。裝在獨立的 venv，lib/tts.js 會找 /opt/edge-tts/bin/edge-tts；
# 微軟改協定時重建映像就會拿到新版。裝失敗不讓建置失敗——後台只是不會列出 edge 音色。
RUN apk add --no-cache python3 \
 && (python3 -m venv /opt/edge-tts && /opt/edge-tts/bin/pip install --no-cache-dir 'edge-tts>=7.3,<8' \
     || (echo "WARNING: edge-tts install failed"; rm -rf /opt/edge-tts))

# 早安圖（每日經句分享卡）由伺服器畫，需要宋體：建置時從 Google Fonts 下載 Noto Serif TC（SIL OFL）。
# 下載失敗不讓建置失敗——之後也可以把字型放到 /data/fonts/。
RUN mkdir -p /app/fonts && for w in 500 700 900; do \
      url=$(wget -qO- "https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@${w}" | grep -o 'https://[^)]*\.ttf' | head -n 1); \
      if [ -n "$url" ] && wget -qO "/app/fonts/NotoSerifTC-${w}.ttf" "$url"; then echo "font ${w} ok"; \
      else rm -f "/app/fonts/NotoSerifTC-${w}.ttf"; echo "WARNING: Noto Serif TC ${w} download failed"; fi; \
    done

# Copy all essential application files
COPY server.js app.js error-report.js library-sync.js highlights.js kepan-sidebar.js kepan-mindmap.js toast.js wikilinks.js update-watcher.js page-search.js media-lightbox.js audio-join.js pwa-install.js home-page.js home-share.js search-view.js library-sync-client.js folder-view.js reader-footer.js listen-view.js prefs-backup.js suggest-list.js library-lists.js panel-resize.js keyboard-avoid.js ui-icons.js shortcuts-help.js global-keys.js mobile-tab-bar.js highlight-ui.js notes-panel.js tts-player.js account-ui.js admin-tts.js admin-listen.js admin-accounts.js admin-overview.js admin-monitor.js admin-analytics.js admin-search.js admin-settings.js admin-seo.js admin-errors.js admin-announce.js share-card.js tts-segment.js index.html style.css render-worker.js index-worker.js md-worker.js marked.min.js ./
COPY lib/ ./lib/
COPY i18n/ ./i18n/
COPY vendor/ ./vendor/
COPY manifest.json sw.js icon-192.png icon-512.png icon-maskable-512.png apple-touch-icon.png favicon-16.png favicon-32.png favicon.ico favicon.svg icon.svg og-preview.png ./
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# Create data, logs, index, md, and dicts directory. The application code stays
# root-owned (read-only for the server); only /data/logs, /data/index and the
# config are writable by the unprivileged `node` user (see docker-entrypoint.sh).
# /data/index 放搜尋索引快取（全庫約 650MB，可重建、不必備份）；建議用獨立的
# volume／bind mount（docker-compose.yml 的 ./index），重建容器時才不必重新建索引。
RUN chmod 755 /usr/local/bin/docker-entrypoint.sh \
 && mkdir -p /data /data/logs /data/index /data/md /data/dicts /data/tts-cache \
 && chown node:node /data /data/logs /data/index /data/tts-cache

# Default environment variables
# Note: Full vault bigram index .bin is ~650MB; index build peak RAM requires >= 2x index size.
# Container RAM is recommended to have at least 4GB (recommended 8GB).
# TRUST_PROXY=true trusts X-Forwarded-For / CF-Connecting-IP only from loopback
# and private peers (cloudflared, Docker bridge, a proxy on the same host).
# 使用者帳號存在 /data/users.db（與 config.json 同一個目錄，已在 ./data 掛載點內），
# 每日備份在 /data/backups。node:sqlite 仍標示為實驗性，關掉每次啟動的警告。
ENV PORT=8330 \
    CONFIG_PATH=/data/config.json \
    LOG_DIR=/data/logs \
    INDEX_DIR=/data/index \
    TTS_CACHE_DIR=/data/tts-cache \
    MD_ROOT=/data/md \
    DICTIONARY_PATH=/data/dicts \
    TRUST_PROXY=true \
    NODE_OPTIONS="--max-old-space-size=6144 --disable-warning=ExperimentalWarning"

# Expose default port
EXPOSE 8330

# /api/health 會檢查帳號資料庫是否可用（失敗回 503）。
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/api/health" || exit 1

# Start server (the entrypoint drops root privileges before exec'ing node)
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "server.js"]
