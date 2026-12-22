#!/bin/sh
# Copies the database while the app is running and keeps 7 days. The installer schedules it daily.
set -eu
umask 077
db=${DB_PATH:-/var/lib/saqueador/saqueador.db}
dir=${BACKUP_DIR:-/var/lib/saqueador/backups}
node=${NODE:-/opt/saqueador/node/bin/node}
mkdir -p "$dir"
partial="$dir/.partial.db"
# A leftover from a run that was killed would make VACUUM INTO fail forever.
rm -f "$partial"
trap 'rm -f "$partial"' EXIT
"$node" -e 'const {DatabaseSync}=require("node:sqlite");new DatabaseSync(process.argv[1]).prepare("VACUUM INTO ?").run(process.argv[2])' "$db" "$partial"
mv "$partial" "$dir/saqueador-$(date +%F).db"
find "$dir" -name 'saqueador-*.db' -mtime +7 -delete
