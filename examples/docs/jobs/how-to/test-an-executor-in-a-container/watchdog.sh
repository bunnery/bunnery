lifetime=$1
shift
exec 3<&0
"$@" 0<&3 3<&- &
child=$!
exec 3<&-
trap 'kill -TERM "$child" 2>/dev/null' TERM
( sleep "$lifetime"; kill -KILL "$child" 2>/dev/null ) &
watchdog=$!
status=0
while kill -0 "$child" 2>/dev/null; do wait "$child"; status=$?; done
kill "$watchdog" 2>/dev/null
exit "$status"
