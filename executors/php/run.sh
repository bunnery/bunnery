#!/bin/sh
# Starts the PHP executor. PHP catches no signal without its pcntl
# extension, which the official image leaves out, so this turns SIGTERM
# into a line "drain" on the executor's standard input: it then stops
# taking work, finishes what runs, and exits 0. With pcntl, the executor
# also drains on a SIGTERM of its own.
set -u
cd "$(dirname "$0")"
if [ "${1:-}" = "--self-test" ]; then
  exec php src/executor.php --self-test
fi
fifo="${TMPDIR:-/tmp}/bunjobs-executor.$$"
mkfifo "$fifo"
php src/executor.php "$@" < "$fifo" &
child=$!
exec 3> "$fifo"
rm -f "$fifo"
trap 'echo drain >&3' TERM
wait "$child"
status=$?
while kill -0 "$child" 2> /dev/null; do
  wait "$child"
  status=$?
done
exit "$status"
