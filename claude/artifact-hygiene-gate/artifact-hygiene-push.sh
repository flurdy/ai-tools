#!/usr/bin/env bash
# PreToolUse(Bash) gate: allow only complete, valid clean/advisory audit reports.
set -euo pipefail

deny_unproven_repo() {
  echo "artifact-hygiene: push repository could not be proven; use standalone git -C /absolute/repository push ...; push denied." >&2
  exit 2
}

input="$(cat)" || deny_unproven_repo
command="$(printf '%s' "$input" | python3 -I -c '
import json, sys
command = json.load(sys.stdin)["tool_input"]["command"]
assert isinstance(command, str) and command and "\0" not in command
print(command)
' 2>/dev/null)" || deny_unproven_repo
if printf '%s' "$command" | grep -E "(^|[;&|()'\"[:space:]])git([[:space:]]+[^;&|()[:space:]]+)*[[:space:]]+push([;&|()'\"[:space:]]|$)" >/dev/null; then
  :
else
  [[ "$?" -eq 1 ]] && exit 0
  deny_unproven_repo
fi

# This gate intentionally accepts only one standalone Git command. Shell wrappers and
# chains can change directory or hide another Git invocation, so auditing any inferred
# fallback would create false assurance.
[[ "$command" != *$'\n'* ]] || deny_unproven_repo
# Follow installed Claude/Codex links to the validator in this checkout.
gate="$(realpath "${BASH_SOURCE[0]}" 2>/dev/null)" || deny_unproven_repo
validator="${gate%/*}/artifact_hygiene_report.py"
python3 -I "${gate%/*}/git_environment.py" 2>/dev/null || deny_unproven_repo

read -r -a words <<< "$command"
for word in "${words[@]}"; do
  [[ "$word" =~ ^[-a-zA-Z0-9_./:@%+=,]+$ ]] || deny_unproven_repo
done
[[ "${words[0]:-}" == "git" ]] || deny_unproven_repo

candidate=""
seen_c=0
push_index=-1
for ((i = 1; i < ${#words[@]}; i++)); do
  case "${words[i]}" in
    push)
      push_index=$i
      break
      ;;
    -C)
      ((seen_c == 0)) || deny_unproven_repo
      ((i + 1 < ${#words[@]})) || deny_unproven_repo
      candidate="${words[++i]}"
      seen_c=1
      ;;
    --no-pager|--paginate|--literal-pathspecs|--no-literal-pathspecs|--glob-pathspecs|--noglob-pathspecs|--icase-pathspecs)
      ;;
    *)
      deny_unproven_repo
      ;;
  esac
done
((push_index >= 0)) || deny_unproven_repo

[[ "$candidate" == /* ]] || deny_unproven_repo
repo="$(git -C "$candidate" rev-parse --show-toplevel 2>/dev/null)" || deny_unproven_repo
[[ -n "$repo" ]] || deny_unproven_repo

audit="$HOME/.agents/skills/artifact-hygiene/scripts/artifact_hygiene.py"
[[ -x "$audit" ]] || { echo "artifact-hygiene: helper missing at $audit; push denied for $repo." >&2; exit 2; }

# Keep report bytes off shell variables/argv; only fixed diagnostics and counts return.
if summary="$(
  (cd "$repo" && "$audit") 2>/dev/null | python3 -I "$validator" 2>/dev/null
  results=("${PIPESTATUS[@]}")
  if [[ "${results[0]}" -ne 0 ]]; then
    printf '\naudit helper failed or returned incomplete coverage (exit %s)\n' "${results[0]}"
    exit 2
  fi
  exit "${results[1]}"
)" && [[ -n "$summary" ]]; then
  if [[ "$summary" != clean ]]; then
    printf '%s\n' "$summary"
  fi
  echo "artifact-hygiene passed 'git push' for $repo"
  exit 0
fi

{
  echo "artifact-hygiene denied 'git push' for $repo:"
  printf '%s\n' "${summary:-audit report validation failed}"
  echo "Run /artifact-hygiene for the full redacted report; fix findings or restore complete audit coverage."
} >&2
exit 2
