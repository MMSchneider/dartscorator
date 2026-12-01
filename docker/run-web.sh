#!/bin/bash
set -eu

cd /var/www/html
runuser -u www-data -- env NODE_ENV=production DARTSCORATOR_CORE_HOST=127.0.0.1 DARTSCORATOR_CORE_PORT=3000 \
    node /opt/dartscorator/core/dist/core/src/server/main.js &
core=$!
runuser -u www-data -- node commentary/server.js &
commentary=$!
apache2-foreground &
apache=$!

stop() {
    kill -TERM "$apache" "$commentary" "$core" 2>/dev/null || true
    wait "$apache" 2>/dev/null || true
    wait "$commentary" 2>/dev/null || true
    wait "$core" 2>/dev/null || true
}
trap 'stop; exit 0' INT TERM

# An exited core or Apache process requires a restart. Commentary stays optional.
result=0
wait -n "$apache" "$core" || result=$?
stop
exit "$result"
