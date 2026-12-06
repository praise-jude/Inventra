#!/bin/sh
# Calls one Inventra cron endpoint locally with the CRON_SECRET (replaces Vercel Cron).
# --fail makes an error answer from the site count as a failed job, so the
# auto-repair doctor (inventra-doctor.mjs) can see it and re-run or report it.
SECRET=$(grep -E "^CRON_SECRET=" /opt/inventra/secrets/env.production | cut -d= -f2- | tr -d "\"")
exec curl -sS -f -m 290 -H "Authorization: Bearer $SECRET" "http://127.0.0.1:3500/api/cron/$1"
