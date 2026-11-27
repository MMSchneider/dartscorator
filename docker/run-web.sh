#!/bin/sh
set -eu

cd /var/www/html
runuser -u www-data -- node commentary/server.js &
commentary=$!
apache2-foreground &
apache=$!

stop() {
    kill -TERM "$apache" "$commentary" 2>/dev/null || true
    wait "$apache" 2>/dev/null || true
    wait "$commentary" 2>/dev/null || true
}
trap stop INT TERM

# Scoring remains available if the optional commentary service exits.
result=0
wait "$apache" || result=$?
stop
exit "$result"
