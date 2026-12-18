#!/usr/bin/env bash
set -euo pipefail

root=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)

[[ ! -e "$root/pi/statusline" ]] || { echo "pi/statusline remains owned by ai-tools" >&2; exit 1; }
grep -Fq 'https://github.com/flurdy/pi-statusline' "$root/README.md"
if grep -Fq 'pi/statusline' "$root/Makefile" "$root/tests/pi-apply.test.mjs"; then
	echo "ai-tools still installs the standalone statusline" >&2
	exit 1
fi
if grep -rFq --exclude-dir=node_modules --include='*.ts' --include='*.json' --include='*.md' --include='Makefile' '../statusline/' "$root/pi" "$root/shared"; then
	echo "ai-tools still references the removed statusline source or its dependencies" >&2
	exit 1
fi

echo "Standalone statusline ownership contract: PASS"
