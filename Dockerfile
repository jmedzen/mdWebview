# 基底映像固定到確切版本（digest），每次建置拿到的都是同一份。要更新時查 node:24-alpine 目前的 digest 換掉：
#   docker pull node:24-alpine && docker inspect --format '{{index .RepoDigests 0}}' node:24-alpine
FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54

WORKDIR /app

# Copy package files and install exactly the locked production dependencies
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force \
 && apk add --no-cache su-exec ffmpeg
# ffmpeg：朗讀（TTS）把 audio.cpp 回傳的 WAV 轉成 AAC（約十分之一大小）並做響度正規化；沒有它時改存 WAV。

# edge-tts：朗讀的微軟 Edge 線上音色（edge-zh-*）。裝在獨立的 venv，lib/tts.js 會找 /opt/edge-tts/bin/edge-tts。
# 版本固定；微軟改協定需要新版時，把 EDGE_TTS_VERSION 改成新版號再重建。裝失敗不讓建置失敗——後台只是不會列出 edge 音色。
ARG EDGE_TTS_VERSION=7.4.2
RUN apk add --no-cache python3 \
 && (python3 -m venv /opt/edge-tts && /opt/edge-tts/bin/pip install --no-cache-dir "edge-tts==${EDGE_TTS_VERSION}" \
     || (echo "WARNING: edge-tts install failed"; rm -rf /opt/edge-tts))

# 早安圖（每日經句分享卡）由伺服器畫，需要宋體：建置時從 Google Fonts 下載 Noto Serif TC（SIL OFL）。
# 檔案位址與 SHA-256 都固定，下載到的內容不對就不用。下載失敗或不符不讓建置失敗——之後也可以把字型放到 /data/fonts/。
# 要換新版字型：到 https://fonts.googleapis.com/css2?family=Noto+Serif+TC:wght@500 查新的 .ttf 位址，下載後用 sha256sum 算出新的值。
RUN mkdir -p /app/fonts && for spec in \
      "500 XLYzIZb5bJNDGYxLBibeHZ0BnHwmuanx8cUaGX9oMOpD 94e95269f9ed2a07e56b1cedd93efe546f76be471be30e36d2e62d25955ff391" \
      "700 XLYzIZb5bJNDGYxLBibeHZ0BnHwmuanx8cUaGX-9N-pD 3e2b71256bf380d8aaf7b7fee13aa7690b3f20326dc8815a4e6beead3f1a23e1" \
      "900 XLYzIZb5bJNDGYxLBibeHZ0BnHwmuanx8cUaGX_zN-pD 5185750b53ce65f815389d38b3d2b6b575ac33b6925b75026f38e56ba16864f6"; do \
      set -- $spec; f="/app/fonts/NotoSerifTC-$1.ttf"; \
      if wget -qO "$f" "https://fonts.gstatic.com/s/notoseriftc/v37/$2.ttf" && echo "$3  $f" | sha256sum -c -s; then echo "font $1 ok"; \
      else rm -f "$f"; echo "WARNING: Noto Serif TC $1 download failed or checksum mismatch"; fi; \
    done

# Copy all essential application files
COPY server.js app.js error-report.js boot-guard.js boot-doc.js lazy-scripts.js library-sync.js block-ids.js para-no.js text-anchor.js highlights.js kepan-sidebar.js kepan-mindmap.js numbered-outline.js mindmap-explain.js toast.js wikilinks.js update-watcher.js page-search.js media-lightbox.js audio-join.js pwa-install.js home-page.js home-lotus.js home-share.js search-view.js search-dict.js library-sync-client.js folder-view.js file-tree.js lazy-admin-shell.js related-sites.js reader-footer.js listen-view.js prefs-backup.js suggest-list.js library-lists.js panel-resize.js row-heights.js virtual-toc.js keyboard-avoid.js ui-icons.js shortcuts-help.js feedback-ui.js settings-tabs.js global-keys.js a11y-extra.js footnote-peek.js reading-font.js notes-export.js cite-copy.js mobile-tab-bar.js abide.js title-card.js split-menu.js split-search.js split-side.js reading-spot.js split-view.js internal-library.js internal-notes.js internal-notes-all.js html-page.js page-marks.js selection-popup.js highlight-ui.js notes-panel.js tts-player.js account-ui.js review-cards.js section-label.js read-map.js read-map-sync.js bone-link.js bone-view.js bone-voice.js bone-names.js bone-texts.js bone-veil.js bone-pose.js bone-scatter.js bone-frame.js bone-view.css term-card.js reading-paths.js user-guide.js sutra-names.js simple-mode.js first-choice.js search-input-clear.js admin-tts.js admin-listen.js admin-accounts.js admin-overview.js admin-monitor.js admin-analytics.js admin-search.js admin-settings.js admin-seo.js admin-errors.js admin-feedback.js admin-sutra-names.js admin-internal.js admin-announce.js share-card.js tts-segment.js index.html style.css render-worker.js index-worker.js md-worker.js marked.min.js ./
COPY lib/ ./lib/
COPY i18n/ ./i18n/
COPY vendor/ ./vendor/
COPY assets/ ./assets/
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
