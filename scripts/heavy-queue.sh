#!/bin/bash
# bunnery-heavy-queue: list every job holding or waiting for the heavy-run
# slots, with how long it has waited or run, and the Claude session it
# belongs to.
#
#   /tmp/claude-1000/bunnery-heavy-queue.sh
#
# Sessions are named from /tmp/claude-1000/bunnery-sessions (lines of
# `<claude pid> <name>`), and from bun-node-sessions, its name until the
# checkout was renamed, for a pid the first does not name; a job whose
# ancestors include none of them is "detached" (started by a script that
# outlived its session, or by hand).
#
# Wrappers started under the old name, $HEAVY_DIR/bun-node-heavy-run.sh, are
# listed as well: install-heavy-run.ts links their state to this one's while
# any of them still runs (see that script).
#
# STATE is the phase each wrapper records in bunnery-heavy-jobs/pid-<pid>.state;
# for a wrapper that records none (an older copy still running) it is guessed
# from the wrapper's child processes. A state file whose wrapper is gone is
# ignored and deleted. A job running without a slot reads "RUNNING (direct)".
# STATE ends with how the job runs: [slot], [exclusive] or [direct] when the
# caller chose, and [auto→slot], [auto→exclusive] or [auto→direct] when the
# wrapper decided from the job's history (HEAVY_MODE=auto, the default).
#
# EST is the median duration of the last 10 successful runs (exit 0) of the
# same kind of job, from bunnery-heavy-history.tsv, which the wrapper appends
# to as each job ends, and the median cores they used when recorded:
# "~6m10s, 3.2 cores (n=4)". The kind is the key `bunnery-heavy-run.sh --key`
# prints, and the figures are what `--stats` prints, the same ones the wrapper
# decides from. A running job also shows what is left of it, or how far past
# the median it is. With no successful run on record it reads "unknown".
# Since the key leaves out what does not change a job's length (a leading
# `timeout` or `nice`, `--seed`, `--randomize`), every seed of one suite shares
# one estimate.
#
# COMMAND is the job's whole command line, quoted where a shell needs it and
# led by EXAMPLE_DRIVER=<driver> when the job set one, so it can be pasted back.
#
#   HEAVY_DIR      where the locks live (default /tmp/claude-1000; for tests)
#   HEAVY_WRAPPER  the wrapper whose jobs to list (default $HEAVY_DIR/bunnery-heavy-run.sh)
#   HEAVY_LEGACY_WRAPPER  the wrapper's old name, whose jobs are listed too
#                  (default $HEAVY_DIR/bun-node-heavy-run.sh)
set -u
DIR=${HEAVY_DIR:-/tmp/claude-1000}
WRAPPER=${HEAVY_WRAPPER:-$DIR/bunnery-heavy-run.sh}
LEGACY_WRAPPER=${HEAVY_LEGACY_WRAPPER:-$DIR/bun-node-heavy-run.sh}
JOBS="$DIR/bunnery-heavy-jobs"
declare -A NAME=()
for sessions in "$DIR/bunnery-sessions" "$DIR/bun-node-sessions"; do
  [ -f "$sessions" ] || continue
  while read -r pid name; do
    [ -n "${pid:-}" ] && [ -z "${NAME[$pid]:-}" ] && NAME[$pid]=$name
  done <"$sessions"
done

# One snapshot of every process, read once: a row costs no `ps`. At a load of
# 60 to 70 a process start costs about a tenth of a second, and the view used
# to start several per row (its parent chain, its age, its children, its
# environment), 14 to 20 s with a dozen jobs queued.
# The clock is read before the snapshot, as the per-row view read it before
# each row's `ps`: a phase is dropped as an earlier process's when it is
# older than now less the process's age, and filling these arrays can take
# over a second on a busy machine, so a clock read after them dropped live
# phases.
printf -v now '%(%s)T' -1
declare -A PARENT=() AGE=() ARGS=() KIDS=()
while read -r pid ppid etimes args; do
  PARENT[$pid]=$ppid AGE[$pid]=$etimes ARGS[$pid]=$args
  KIDS[$ppid]+="$pid $args"$'\n'
done < <(ps -eo pid=,ppid=,etimes=,args=)

owner() {
  local p=$1
  while [ -n "$p" ] && [ "$p" -gt 1 ]; do
    if [ -n "${NAME[$p]:-}" ]; then echo "${NAME[$p]}"; return; fi
    p=${PARENT[$p]:-}
  done
  echo "detached"
}
mins() { printf '%dm%02ds' $(($1 / 60)) $(($1 % 60)); }
# A process's command line from its <skip>th argument on, in full, each
# argument quoted when a shell would need it, so the line can be pasted back.
# With <driver>, prefixed EXAMPLE_DRIVER=<driver>, which picks what runs.
cmdof() {
  local pid=$1 skip=$2 driver=${3:-} args=() a out=""
  mapfile -d '' args <"/proc/$pid/cmdline" 2>/dev/null || return 0
  [ -n "$driver" ] && out="EXAMPLE_DRIVER=$driver "
  for a in "${args[@]:$skip}"; do
    if [[ $a =~ ^[A-Za-z0-9_./:=@%+,-]+$ ]]; then out+="$a "
    else out+="'${a//\'/\'\\\'\'}' "
    fi
  done
  out=${out% }
  printf '%s' "${out//[$'\t\n\r']/ }"
}
where() {
  local cwd
  cwd=$(readlink "/proc/$1/cwd" 2>/dev/null) || return 0
  [[ $cwd =~ ^/home/[^/]*/Desktop/projects/mine/(.*)$ ]] && cwd=${BASH_REMATCH[1]}
  printf '%s\n' "$cwd"
}
# A process's environment variable, read in the shell: no process started.
envof() {
  local kv
  while IFS= read -r -d '' kv; do
    [ "${kv%%=*}" = "$2" ] && printf '%s\n' "${kv#*=}"
  done <"/proc/$1/environ" 2>/dev/null
}

# What the history says of a process's job, asked of the wrapper itself so the
# key and the medians are computed in one place: `--stats` in the process's
# directory, with its HEAVY_EXCLUSIVE, HEAVY_MODE and EXAMPLE_DRIVER, prints
# <median seconds> <n> <median cores or -> <n with cores>, or nothing.
# Arguments after the first <skip> of its command line.
statsof() {
  local pid=$1 skip=$2 excl=${3:-} cwd args=()
  grep -q '^heavy_stats()' "$WRAPPER" 2>/dev/null || return 0
  cwd=$(readlink "/proc/$pid/cwd" 2>/dev/null) || return 0
  mapfile -d '' args <"/proc/$pid/cmdline" 2>/dev/null || return 0
  [ "${#args[@]}" -gt "$skip" ] || return 0
  (cd "$cwd" 2>/dev/null && HEAVY_DIR="$DIR" HEAVY_EXCLUSIVE="$excl" HEAVY_MODE="$(envof "$pid" HEAVY_MODE)" \
    EXAMPLE_DRIVER="$(envof "$pid" EXAMPLE_DRIVER)" bash "$WRAPPER" --stats "${args[@]:$skip}" 2>/dev/null)
}
# How long a key's job normally takes, and the cores it uses when on record:
# "~6m10s, 3.2 cores (n=4)", or for a job running for <ran> seconds
# "~6m10s, 3.2 cores, ~2m left" or "~6m10s, 3.2 cores, overrun +1m".
roughly() { if [ "$1" -lt 60 ]; then echo "${1}s"; else echo "$((($1 + 30) / 60))m"; fi; }
estimate() {
  local stats=$1 ran=${2:-} med n cores ncores est r
  read -r med n cores ncores <<<"$stats"
  if [ -z "${med:-}" ]; then echo unknown; return; fi
  est="~$(mins "$med")"
  # Two places to one, rounded as the wrapper rounds them: 3.25 is 3.3.
  if [ "${ncores:-0}" -gt 0 ] 2>/dev/null && [[ $cores =~ ^([0-9]+)\.([0-9]{2})$ ]]; then
    r=$(( (10#${BASH_REMATCH[1]} * 100 + 10#${BASH_REMATCH[2]} + 5) / 10 ))
    est="$est, $((r / 10)).$((r % 10)) cores"
  fi
  if [ -z "$ran" ]; then echo "$est (n=$n)"
  elif [ "$ran" -le "$med" ]; then echo "$est, ~$(roughly $((med - ran))) left"
  else echo "$est, overrun +$(roughly $((ran - med)))"
  fi
}

# A wrapper that died without its exit trap leaves its state file behind.
for f in "$JOBS"/pid-*.state "$JOBS"/pid-*.state.tmp; do
  [ -e "$f" ] || continue
  p=${f##*/pid-}; p=${p%%.*}
  [ -e "/proc/$p" ] || rm -f "$f"
done

rows=()
# Wrapper jobs: what each is doing, read from its children.
for w in $(for p in "${!ARGS[@]}"; do read -r _ a _ <<<"${ARGS[$p]}"; [ "$a" = "$WRAPPER" ] || [ "$a" = "$LEGACY_WRAPPER" ] && echo "$p"; done | sort -n); do
  wdir=$(envof "$w" HEAVY_DIR)
  [ "${wdir:-/tmp/claude-1000}" = "$DIR" ] || continue
  age=${AGE[$w]:-}
  [ -n "$age" ] || continue
  kids=${KIDS[$w]:-}
  cmd=$(cmdof "$w" 2 "$(envof "$w" EXAMPLE_DRIVER)")
  ticket=$(envof "$w" HEAVY_TICKET)
  excl=$(envof "$w" HEAVY_EXCLUSIVE)
  # Its own record of its phase, unless that is older than the wrapper: then
  # it belongs to an earlier process with the same pid.
  phase="" since="" mode=""
  [ -f "$JOBS/pid-$w.state" ] && read -r phase since mode _ <"$JOBS/pid-$w.state"
  if [ -n "$phase" ] && ! [ "${since:-0}" -ge $((now - age - 1)) ] 2>/dev/null; then phase="" mode=""; fi
  ran="" direct=""
  if [ -n "$phase" ]; then
    case "$phase" in
      running | direct)
        ran=$((now - since)); [ "$ran" -le "$age" ] || ran=$age; [ "$ran" -ge 0 ] || ran=0
        [ "$phase" = direct ] && direct=" (direct)" ;;
      head) state="waiting $(mins "$age"), head of the line" ;;
      in-line) state="waiting $(mins "$age"), in line" ;;
      stepping-back) state="waiting $(mins "$age"), stepping back for ordinary jobs" ;;
      waiting-reserve) state="waiting $(mins "$age"), for the reserve" ;;
      waiting-slots) state="waiting $(mins "$age"), for slots" ;;
      attached) state="waiting $(mins "$age"), attached to its ticket" ;;
      *) state="waiting $(mins "$age"), $phase" ;;
    esac
  else
    job=$(echo "$kids" | awk '$2 != "flock" && !($2 == "sleep" && $3 == "2") && NF { print $1; exit }')
    if [ -n "$job" ]; then
      ran=${AGE[$job]:-}
    else
      case "$kids" in
        *"sleep 2"*) state="waiting $(mins "$age"), head of the line" ;;
        *turnstile*) state="waiting $(mins "$age"), in line" ;;
        *heavy-jobs*) state="waiting $(mins "$age"), attached to its ticket" ;;
        *flock*) state="waiting $(mins "$age"), for slots" ;;
        *) state="waiting $(mins "$age")" ;;
      esac
    fi
  fi
  if [ -n "$ran" ]; then
    state="RUNNING$direct $(mins "$ran") (waited $(mins $((age - ran))))"; key=$((100000 + ran))
  else
    key=$age
  fi
  est=$(estimate "$(statsof "$w" 2 "$excl")" "$ran")
  # How it runs, from its state file; an older wrapper records none.
  if [ -n "$mode" ]; then state="$state [${mode/>/→}]"
  elif [ "$excl" = 1 ]; then state="$state [exclusive]"
  fi
  rows+=("$key"$'\t'"$state"$'\t'"$est"$'\t'"$(owner "$w")"$'\t'"${ticket:--}"$'\t'"$(where "$w")"$'\t'"$cmd")
done
# Plain `flock` jobs on the slot 1 lock file, not started by the wrapper. While
# the old name is linked to it, lslocks may report either name.
for p in $(lslocks -n -o PID,PATH 2>/dev/null | awk -v f="$DIR/bunnery-heavy.lock" -v l="$DIR/bun-node-heavy.lock" '$2 == f || $2 == l { print $1 }' | sort -u); do
  comm=""
  [ -n "${AGE[$p]:-}" ] && read -r comm <"/proc/$p/comm" 2>/dev/null
  [ "$comm" = flock ] || continue
  parent=${PARENT[$p]:-}
  read -r _ a _ <<<"${ARGS[$parent]:-}"
  case "${a:-}" in "$WRAPPER" | "$LEGACY_WRAPPER") continue ;; esac
  age=${AGE[$p]}
  kid=${KIDS[$p]:-}
  kid=${kid%% *}
  ran=""
  if [ -n "$kid" ]; then
    ran=${AGE[$kid]:-}
    state="RUNNING $(mins "$ran") (waited $(mins $((age - ran)))), plain flock"; key=$((100000 + ran))
  else
    state="waiting $(mins "$age"), plain flock on slot 1"; key=$age
  fi
  # `flock [options] <file> <command...>`: the command starts after the file.
  skip=1
  while read -r a; do
    skip=$((skip + 1))
    case "$a" in -w | -E | --timeout | --conflict-exit-code) read -r _; skip=$((skip + 1)) ;; -*) ;; *) break ;; esac
  done < <(tr '\0' '\n' <"/proc/$p/cmdline" 2>/dev/null | tail -n +2)
  est=$(estimate "$(statsof "$p" "$skip")" "$ran")
  cmd=$(cmdof "$p" "$skip" "$(envof "$p" EXAMPLE_DRIVER)")
  rows+=("$key"$'\t'"$state"$'\t'"$est"$'\t'"$(owner "$p")"$'\t-\t'"$(where "$p")"$'\t'"$cmd")
done

if [ ${#rows[@]} -eq 0 ]; then
  echo "Nothing holds or waits for the heavy-run slots."
else
  # Tab-separated, since a command may hold a `|`. COMMAND is last and whole,
  # so a long one wraps in the terminal without moving the other columns.
  {
    printf 'STATE\tEST\tSESSION\tTICKET\tWORKTREE\tCOMMAND\n'
    printf '%s\n' "${rows[@]}" | sort -t$'\t' -k1,1nr | cut -f2-
  } | column -t -s$'\t'
fi
echo
echo "load $(cut -d' ' -f1-3 /proc/loadavg)   streak $(cat "$DIR/bunnery-heavy.streak" 2>/dev/null || echo 0)"
