#!/bin/sh
set -eu
while true; do
  found=0
  for marker in /source/backups/edy-*/verified.json; do
    [ -f "$marker" ] || continue
    found=1
    set -- "$@" "${marker%/*}"
  done
  if [ "$found" -eq 1 ]; then
    restic --no-cache backup --host edy --tag verified --skip-if-unchanged "$@"
    restic --no-cache check
  fi
  set --
  if [ "${EDY_OFFSITE_ONCE:-0}" = 1 ]; then exit 0; fi
  sleep 3600
done
