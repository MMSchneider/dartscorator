#!/usr/bin/env bash

if [[ -t 1 && ${TERM:-dumb} != dumb && -z ${NO_COLOR:-} ]]; then
  heading=$'\e[1;36m'
  warning=$'\e[1;33m'
  reset=$'\e[0m'
else
  heading='' warning='' reset=''
fi

ask() {
  local label="$1" default="$2" answer
  printf '  %s%s%s [%s]: ' "$heading" "$label" "$reset" "$default" >&2
  IFS= read -r answer || return 1
  printf '%s\n' "${answer:-$default}"
}

ask_yes_no() {
  local answer
  while :; do
    answer="$(ask "$1 (yes/no)" "$2")" || return 1
    case "$answer" in
      [Yy]|[Yy][Ee][Ss]) printf 'yes\n'; return ;;
      [Nn]|[Nn][Oo]) printf 'no\n'; return ;;
      *) printf '%sEnter yes or no.%s\n' "$warning" "$reset" >&2 ;;
    esac
  done
}

start_log() {
  install_log="$1"
  verbose="$2"
  (umask 077; touch "$install_log")
  exec 3>&1
  if [[ "$verbose" == yes ]]; then
    exec > >(tee -a "$install_log") 2>&1
  else
    exec >>"$install_log" 2>&1
  fi
  trap 'install_exit "$?"' EXIT
}

install_exit() {
  if (( $1 != 0 )); then
    printf '\n%sSetup stopped during %s.%s See %s\n' "$warning" "${install_phase:-setup}" "$reset" "$install_log" >&3
    if [[ "$verbose" == no ]]; then tail -n 12 "$install_log" >&3; fi
  fi
}

progress() {
  install_phase="$2"
  printf '\n%s[%s] %s%s\n' "$heading" "$1" "$2" "$reset" >&3
  printf '\n[%s] %s\n' "$1" "$2" >>"$install_log"
}
