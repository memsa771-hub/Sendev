#!/bin/sh
# Daily compressed database dump in /backups, kept for 14 days. A failed dump never replaces a good one, is tried
# again after 10 minutes, and old dumps are only deleted after a new one succeeded.
# With BACKUP_PASSPHRASE set, dumps are encrypted (AES-256, .sql.gz.enc). Restore: see docs/DEPLOYMENT.md.
while true; do
  day=$(date +%F)
  if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
    f=/backups/sendev-$day.sql.gz.enc
    pack() { gzip -c /tmp/dump.sql | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE; }
  else
    f=/backups/sendev-$day.sql.gz
    echo "warning: BACKUP_PASSPHRASE is empty, so this backup is not encrypted" >&2
    pack() { gzip -c /tmp/dump.sql; }
  fi
  if pg_dump -h db -U sendev -f /tmp/dump.sql sendev && pack > "$f.part" && mv "$f.part" "$f"; then
    find /backups -name "sendev-*.sql.gz*" -mtime +14 -delete
    echo "backup saved $f"; wait=86400
  else
    echo "backup FAILED, trying again in 10 minutes" >&2; rm -f "$f.part"; wait=600
  fi
  rm -f /tmp/dump.sql
  sleep $wait
done
