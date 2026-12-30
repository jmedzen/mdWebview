#!/bin/sh
# 把網站的 data 資料夾備份到另一個地方（外接硬碟、NAS 掛載點，或 使用者@主機:路徑）。
#   tools/backup-data.sh <data 資料夾> <目的地>
# 內容：帳號資料庫的每日備份、設定、金鑰、內部測試文章、公告文章、早安圖等；不含可以重新產生的日誌與朗讀音檔。
# 目的地會有：
#   latest/            和來源相同的最新一份
#   changed/日期時間/   這次被改掉或刪掉的舊檔；不會自動清，太多時可以手動刪舊的日期
# 使用中的 users.db 不直接複製（寫到一半的檔案不能用），複製的是 backups/ 裡每天做好的那一份。
# 還原：網站停下來，把 latest/ 複製回 data，再把 backups/ 裡最新的 users-日期.db 複製成 users.db。
set -eu
if [ $# -ne 2 ]; then echo "用法：$0 <data 資料夾> <目的地>" >&2; exit 2; fi
src=${1%/}; dest=${2%/}
[ -f "$src/config.json" ] || { echo "找不到 $src/config.json，請確認 data 資料夾的位置" >&2; exit 1; }
[ -n "$dest" ] || { echo "目的地不能是根目錄" >&2; exit 1; }
case "$dest" in *:*) ;; *) mkdir -p "$dest/latest" ;; esac
rsync -a --delete --backup --backup-dir="../changed/$(date +%Y%m%d-%H%M%S)" \
  --exclude='/users.db' --exclude='/users.db-wal' --exclude='/users.db-shm' --exclude='/logs/' --exclude='/index/' --exclude='/tts-cache/' \
  "$src/" "$dest/latest/"
echo "備份完成：$dest/latest"
