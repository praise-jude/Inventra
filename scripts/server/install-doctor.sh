#!/bin/sh
# Installs or updates the auto-repair doctor from the live app. deploy.sh runs
# this after every successful update, so changes to these files in the repo
# reach the server by themselves.
set -e
SRC=/opt/inventra/app/scripts/server
mkdir -p /opt/inventra/doctor /var/lib/inventra/requests
chmod 755 /var/lib/inventra && chown inventra:inventra /var/lib/inventra/requests
install -m 755 "$SRC/inventra-doctor.mjs" /opt/inventra/doctor/inventra-doctor.mjs
install -m 755 "$SRC/run-cron.sh" /opt/inventra/run-cron.sh
changed=0
for u in inventra-doctor.service inventra-doctor.timer inventra-doctor.path; do
  cmp -s "$SRC/$u" "/etc/systemd/system/$u" || { install -m 644 "$SRC/$u" "/etc/systemd/system/$u"; changed=1; }
done
[ $changed = 1 ] && systemctl daemon-reload
systemctl enable --now inventra-doctor.timer inventra-doctor.path >/dev/null 2>&1
echo "doctor installed"
