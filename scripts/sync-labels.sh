#!/usr/bin/env bash
# Puts the shared labels (labels.json) on a GitHub repo. Safe to run again: it creates or updates, never deletes.
# Usage: scripts/sync-labels.sh owner/repo
set -euo pipefail
repo="${1:?give owner/repo}"
dir="$(cd "$(dirname "$0")/.." && pwd)"
node -e 'for (const l of require(process.argv[1])) console.log([l.name,l.color,l.description].join("\t"))' "$dir/labels.json" |
while IFS=$'\t' read -r name color desc; do
  if gh api "repos/$repo/labels/$name" >/dev/null 2>&1; then
    gh api -X PATCH "repos/$repo/labels/$name" -f color="$color" -f description="$desc" >/dev/null
  else
    gh api "repos/$repo/labels" -f name="$name" -f color="$color" -f description="$desc" >/dev/null
  fi
  echo "✓ $name"
done
