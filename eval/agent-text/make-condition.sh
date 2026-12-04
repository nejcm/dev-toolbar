#!/bin/sh
# Usage: make-condition.sh <repo> <A|B|C> — prints a commit on top of 079bb7f whose tree is HEAD's minus eval/, adjusted for the condition.
set -eu
repo=$1 cond=$2 base=079bb7f
tmp=$(mktemp -d)
export GIT_INDEX_FILE="$tmp/index"
git -C "$repo" read-tree HEAD
git -C "$repo" rm -rq --cached --ignore-unmatch eval
case $cond in
  A)
    git -C "$repo" rm -rq --cached plans
    git -C "$repo" read-tree --prefix=plans/ "$base:plans"
    for f in AGENTS.md CLAUDE.md; do
      git -C "$repo" update-index --cacheinfo "100644,$(git -C "$repo" rev-parse "$base:$f"),$f"
    done ;;
  B|C)
    git -C "$repo" rm -rq --cached .agents skills-lock.json .claude/skills/frontend-design .claude/skills/maintain-verification-skill
    if [ "$cond" = C ]; then git -C "$repo" rm -rq --cached .claude/skills CONTEXT.md plans; fi ;;
esac
tree=$(git -C "$repo" write-tree)
GIT_AUTHOR_DATE="2026-12-01T00:00:00Z" GIT_COMMITTER_DATE="2026-12-01T00:00:00Z" \
  git -C "$repo" commit-tree "$tree" -p "$base" -m "chore: update repo tooling"
rm -rf "$tmp"
