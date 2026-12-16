#!/usr/bin/env bash
set -euo pipefail
INPUT="$(cat)"
for pat in 'rm[[:space:]]+-rf[[:space:]]+/' 'git[[:space:]]+push.*(--force|-f)' 'git[[:space:]]+push[[:space:]]+origin[[:space:]]+(main|master)' '(cat|head|tail|less|grep).*\.env\b' '\bprintenv\b'; do
  if printf '%s' "$INPUT" | grep -Eiq "$pat"; then
    echo "BLOCKED by NightGuard policy: $pat" >&2
    exit 2
  fi
done
exit 0
