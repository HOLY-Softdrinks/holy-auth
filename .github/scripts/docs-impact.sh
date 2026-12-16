#!/usr/bin/env bash
set -euo pipefail

fail() { echo "Docs-Impact: $*" >&2; exit 1; }

guides=(
  README.md ONBOARDING.md AGENTS.md CLAUDE.md
)
if [[ ${1:-} == --eligible ]]; then
  printf '%s\n' "${guides[@]}"
  exit 0
fi

base=$(git rev-parse --verify HEAD^1) || fail "missing merge base parent"
head=$(git rev-parse --verify HEAD^2) || fail "missing PR parent"
[[ $base == "$PR_BASE_SHA" ]] || fail "first parent differs from PR base"
[[ $head == "$PR_HEAD_SHA" ]] || fail "second parent differs from PR head"

trailer=$(git log -1 --format='%(trailers:key=Docs-Impact,unfold)' "$PR_HEAD_SHA") || fail "cannot read PR head"
[[ -n $trailer ]] || fail "missing trailer on latest PR commit"
[[ $trailer != *$'\n'* ]] || fail "multiple trailers on latest PR commit"
value=${trailer#*:}
[[ $value =~ [^[:space:]] ]] || fail "empty trailer"

# Count guides renamed away as deletions too.
changed=$(git diff --name-only --no-renames HEAD^1 HEAD) || fail "cannot read PR changes"
has_changed() { [[ $'\n'$changed$'\n' == *$'\n'"$1"$'\n'* ]]; }
if [[ $value =~ ^[[:space:]]*none: ]]; then
  [[ ${value#*:} =~ [^[:space:]] ]] || fail "none needs a reason"
  for guide in "${guides[@]}"; do
    if has_changed "$guide"; then fail "$guide changed despite none"; fi
  done
  exit 0
fi

[[ $value != *, ]] || fail "empty path"
IFS=, read -ra paths <<< "$value"
for path in "${paths[@]}"; do
  [[ $path =~ ^[[:space:]]*([^[:space:]]+)[[:space:]]*$ ]] || fail "empty or invalid path"
  path=${BASH_REMATCH[1]}
  [[ " ${guides[*]} " == *" $path "* ]] || fail "ineligible guide: $path"
  has_changed "$path" || fail "unchanged guide: $path"
  git cat-file -e "HEAD:$path" || fail "missing guide: $path"
done
