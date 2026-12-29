#!/bin/sh
# bun-jobs-summon: the forced command for the SSH key that @bunnery/jobs'
# sshSystemdRun summoner uses. Put it on the host, set the four values
# below, and name it in the key's line in ~/.ssh/authorized_keys:
#
#   command="/home/jobs/bin/bun-jobs-summon.sh",restrict ssh-ed25519 AAAA... jobs-summoner
#
# sshd then runs this script for every connection made with that key, and
# the command the client asked for arrives in SSH_ORIGINAL_COMMAND. The
# script runs it only when it is one of the commands the summoner sends,
# and exits 2 with a message on stderr for anything else:
#
#   systemd-run --user --unit=bun-jobs-<key> --collect --description=<text>
#     -p RuntimeMaxSec=<n>ms -p TimeoutStopSec=<n>ms -p KillSignal=SIGTERM
#     [--working-directory=<WORKDIR>] [-E <NAME>=<value> ...]
#     -- <BUN> <ENTRY> --bun-jobs-summon-<...> ...
#   systemctl --user show --property=LoadState,ActiveState,SubState,Result,ExecMainStatus bun-jobs-<key>.service ...
#   systemctl --user stop bun-jobs-<key>.service
#   systemd-run --version
#   loginctl show-user --property=Linger
#
# What each part may hold:
#
#   <key>     lower-case base32 (a-z, 2-7), 1 to 64 characters.
#   <n>       digits, 1 to 12 of them.
#   <text>    letters, digits, space and _ . : , ( ) @ + = / -, up to 256.
#   <NAME>    a name listed in ENV_NAMES below.
#   <value>   letters, digits, space and _ . : , @ + = / -, up to 4096.
#   --bun-jobs-summon-<...>
#             after the prefix, letters, digits and _ . = -.
#
# So no word may hold a quote, a backslash, a $ or a %: nothing a shell,
# systemd's specifiers (%n) or its variable expansion (${NAME}) would read.
#
# The command line is split into words here, never by a shell: a word is
# either bare (letters, digits and _ . / = : , @ % + -) or in single quotes
# with no quote inside, and words are separated by one space. That is how
# the summoner quotes them. Globbing is off and nothing is evaluated.
#
# The bun binary, the entry file and the working directory are pinned
# below, so a stolen key can start the worker and nothing else: a command
# naming another program, file or directory is refused. The working
# directory is pinned because bun reads bunfig.toml from it, and the
# environment names are listed because some (LD_PRELOAD, BUN_OPTIONS,
# NODE_OPTIONS) would let a stolen key run other code.
#
# POSIX sh; nothing else is needed beyond systemd-run, systemctl and
# loginctl on sshd's PATH.

# ---- Set these for this host. ---------------------------------------------

# The absolute path of the bun binary the summoner's `bun` option names.
BUN=""
# The absolute path of the worker file the summoner's `entry` option names.
ENTRY=""
# The summoner's `workingDirectory`, absolute; empty when it sets none.
WORKDIR=""
# The names a summon policy's `env` may set, separated by spaces; empty
# refuses every -E. Never list LD_*, BUN_OPTIONS, NODE_OPTIONS or PATH.
ENV_NAMES=""

# ---- Nothing to change below. ---------------------------------------------

set -f
set -u
LC_ALL=C
export LC_ALL

refuse() {
  printf 'bun-jobs-summon: refused: %s\n' "$1" >&2
  exit 2
}

# Whether $1 holds only characters of the set named by $2.
only() {
  case $2 in
    unit) case $1 in '' | *[!abcdefghijklmnopqrstuvwxyz234567]*) return 1 ;; esac ;;
    digits) case $1 in '' | *[!0123456789]*) return 1 ;; esac ;;
    text) case $1 in *[!ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' _.:,()@+=/-']*) return 1 ;; esac ;;
    value) case $1 in *[!ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' _.:,@+=/-']*) return 1 ;; esac ;;
    summon) case $1 in '' | *[!ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.=-]*) return 1 ;; esac ;;
    bare) case $1 in '' | *[!ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_./=:,@%+-]*) return 1 ;; esac ;;
    name) case $1 in '' | [0123456789]* | *[!ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_]*) return 1 ;; esac ;;
  esac
  return 0
}

# Whether $1 is `bun-jobs-<key>` followed by $2.
is_unit() {
  case $1 in
    bun-jobs-*"$2") ;;
    *) return 1 ;;
  esac
  key=${1#bun-jobs-}
  key=${key%"$2"}
  only "$key" unit && [ "${#key}" -le 64 ]
}

# Whether $1 is a whole number of milliseconds, `<n>ms`.
is_ms() {
  case $1 in
    *ms) ;;
    *) return 1 ;;
  esac
  n=${1%ms}
  only "$n" digits && [ "${#n}" -le 12 ]
}

# Whether $1 is listed in ENV_NAMES.
env_allowed() {
  for allowed in $ENV_NAMES; do
    [ "$allowed" = "$1" ] && return 0
  done
  return 1
}

[ -n "$BUN" ] && [ -n "$ENTRY" ] ||
  refuse "BUN and ENTRY are not set: edit the top of this script"

line=${SSH_ORIGINAL_COMMAND-}
[ -n "$line" ] || refuse "no command: this key only starts and follows bun-jobs units"
[ "${#line}" -le 16384 ] || refuse "the command is longer than 16384 characters"

# Split the line into words, as the summoner quotes them.
set --
rest=$line
while [ -n "$rest" ]; do
  case $rest in
    "'"*)
      rest=${rest#?}
      word=${rest%%"'"*}
      [ "$word" != "$rest" ] || refuse "a quote is not closed"
      rest=${rest#*"'"}
      ;;
    *)
      word=${rest%%" "*}
      [ -n "$word" ] || refuse "words must be separated by one space"
      only "$word" bare || refuse "a word holds a character this key does not take"
      rest=${rest#"$word"}
      ;;
  esac
  case $rest in
    '') ;;
    " "?*) rest=${rest#" "} ;;
    *) refuse "words must be separated by one space" ;;
  esac
  [ "$#" -lt 4096 ] || refuse "the command has too many words"
  set -- "$@" "$word"
done

# Check the words against the four shapes.
shape=""
state=start
for word in "$@"; do
  case $state in
    start)
      case $word in
        systemd-run) state=run ;;
        systemctl) state=ctl ;;
        loginctl) state=login ;;
        *) refuse "only systemd-run, systemctl and loginctl run with this key" ;;
      esac
      ;;
    run)
      case $word in
        --version) shape=version; state=end ;;
        --user) state=run-unit ;;
        *) refuse "systemd-run must start a --user unit" ;;
      esac
      ;;
    run-unit)
      case $word in
        --unit=*) is_unit "${word#--unit=}" "" || refuse "the unit must be named bun-jobs-<key>" ;;
        *) refuse "systemd-run must name its --unit" ;;
      esac
      state=run-collect
      ;;
    run-collect)
      [ "$word" = --collect ] || refuse "systemd-run must pass --collect"
      state=run-description
      ;;
    run-description)
      case $word in
        --description=*)
          text=${word#--description=}
          only "$text" text && [ "${#text}" -le 256 ] ||
            refuse "the description holds a character this key does not take, or is too long"
          ;;
        *) refuse "systemd-run must pass --description" ;;
      esac
      state=run-p1
      ;;
    run-p1 | run-p2 | run-p3)
      [ "$word" = -p ] || refuse "systemd-run must set RuntimeMaxSec, TimeoutStopSec and KillSignal, in that order"
      state=$state-value
      ;;
    run-p1-value)
      case $word in
        RuntimeMaxSec=*) is_ms "${word#RuntimeMaxSec=}" || refuse "RuntimeMaxSec must be <n>ms" ;;
        *) refuse "the first property must be RuntimeMaxSec" ;;
      esac
      state=run-p2
      ;;
    run-p2-value)
      case $word in
        TimeoutStopSec=*) is_ms "${word#TimeoutStopSec=}" || refuse "TimeoutStopSec must be <n>ms" ;;
        *) refuse "the second property must be TimeoutStopSec" ;;
      esac
      state=run-p3
      ;;
    run-p3-value)
      [ "$word" = KillSignal=SIGTERM ] || refuse "the third property must be KillSignal=SIGTERM"
      state=run-options
      ;;
    run-options)
      case $word in
        --working-directory=*)
          [ -n "$WORKDIR" ] && [ "${word#--working-directory=}" = "$WORKDIR" ] ||
            refuse "the working directory is not the one this key allows"
          [ -z "${seen_workdir-}" ] || refuse "the working directory is given twice"
          seen_workdir=1
          ;;
        -E) state=run-env ;;
        --) state=run-bun ;;
        *) refuse "systemd-run takes --working-directory and -E here, then --" ;;
      esac
      ;;
    run-env)
      name=${word%%=*}
      [ "$name" != "$word" ] || refuse "-E must be NAME=value"
      value=${word#*=}
      only "$name" name || refuse "-E must be NAME=value"
      env_allowed "$name" || refuse "the environment variable $name is not one this key allows"
      only "$value" value && [ "${#value}" -le 4096 ] ||
        refuse "the value of $name holds a character this key does not take, or is too long"
      state=run-options
      ;;
    run-bun)
      [ "$word" = "$BUN" ] || refuse "the program is not the bun this key allows"
      state=run-entry
      ;;
    run-entry)
      [ "$word" = "$ENTRY" ] || refuse "the entry is not the file this key allows"
      shape=start
      state=run-args
      ;;
    run-args)
      case $word in
        --bun-jobs-summon-*) only "${word#--bun-jobs-summon-}" summon ||
          refuse "a summon argument holds a character this key does not take" ;;
        *) refuse "after the entry, only --bun-jobs-summon- arguments" ;;
      esac
      ;;
    ctl)
      [ "$word" = --user ] || refuse "systemctl must act on --user units"
      state=ctl-verb
      ;;
    ctl-verb)
      case $word in
        show) state=ctl-property ;;
        stop) state=ctl-stop ;;
        *) refuse "systemctl may only show or stop" ;;
      esac
      ;;
    ctl-property)
      [ "$word" = --property=LoadState,ActiveState,SubState,Result,ExecMainStatus ] ||
        refuse "systemctl show must ask for LoadState,ActiveState,SubState,Result,ExecMainStatus"
      state=ctl-show-units
      ;;
    ctl-show-units)
      is_unit "$word" .service || refuse "systemctl may only show bun-jobs-<key>.service units"
      shape=show
      ;;
    ctl-stop)
      is_unit "$word" .service || refuse "systemctl may only stop a bun-jobs-<key>.service unit"
      shape=stop
      state=end
      ;;
    login)
      [ "$word" = show-user ] || refuse "loginctl may only show-user"
      state=login-property
      ;;
    login-property)
      [ "$word" = --property=Linger ] || refuse "loginctl show-user may only ask for Linger"
      shape=linger
      state=end
      ;;
    end) refuse "the command has words after its end" ;;
  esac
done

case $state in
  run-args | ctl-show-units | end) ;;
  *) refuse "the command is not complete" ;;
esac
[ -n "$shape" ] || refuse "the command is not complete"

exec "$@"
