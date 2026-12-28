# Daily database backups (see deploy/backup.sh). openssl encrypts them.
FROM postgres:16-alpine
RUN apk add --no-cache openssl
COPY backup.sh /usr/local/bin/backup.sh
ENTRYPOINT ["sh", "/usr/local/bin/backup.sh"]
