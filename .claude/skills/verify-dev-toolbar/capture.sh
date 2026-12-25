#!/usr/bin/env sh
# Persist one piece of evidence: reads the artifact body on stdin, prints the path it wrote.
#
# The run id is stored in .current-run because shell state does not survive between tool
# calls. $VERIFY_RUN_ID wins if set.
set -eu

usage() {
  echo "usage: capture.sh [--force] <feature> <filename>   (body on stdin)" >&2
  echo "       capture.sh --new-run                        (start a fresh run id)" >&2
}

root=$(git rev-parse --show-toplevel)
base="$root/.verify-artifacts"
marker="$base/.current-run"

new_run() {
  mkdir -p "$base"
  id=$(date '+%Y%m%d-%H%M%S')
  printf '%s\n' "$id" > "$marker"
  printf '%s\n' "$id"
}

force=0
case "${1:-}" in
  --new-run) [ $# -eq 1 ] || { usage; exit 2; }; new_run; exit 0 ;;
  --force) force=1; shift ;;
  -*) usage; exit 2 ;;
esac

[ $# -eq 2 ] || { usage; exit 2; }

# A `/` or a `..` in either would write outside .verify-artifacts/.
for arg in "$1" "$2"; do
  case "$arg" in
    "" | . | .. | */* | *..*)
      echo "capture.sh: '$arg' is not a valid path segment (no '/' or '..')" >&2
      exit 2
      ;;
  esac
done

# Advisory: a run may need a directory with no feature file yet, so warn and write anyway.
skill_dir=$(cd "$(dirname "$0")" && pwd)
if [ "$1" = "README" ] || [ ! -f "$skill_dir/features/$1.md" ]; then
  known=$(ls "$skill_dir/features" | sed -n 's/\.md$//p' | grep -v '^README$' | tr '\n' ' ')
  echo "capture.sh: warning: '$1' matches no features/*.md — canonical names: ${known% }" >&2
fi

if [ -n "${VERIFY_RUN_ID:-}" ]; then
  run=$VERIFY_RUN_ID
  case "$run" in
    "" | . | .. | */* | *..*)
      echo "capture.sh: VERIFY_RUN_ID='$run' is not a valid path segment" >&2
      exit 2
      ;;
  esac
elif [ -f "$marker" ]; then
  run=$(cat "$marker")
else
  run=$(new_run)
fi

dir="$base/$run/$1"
mkdir -p "$dir"
out="$dir/$2"

# A re-run is either a deliberate overwrite or a filename collision between two proofs.
if [ -e "$out" ] && [ "$force" -eq 0 ]; then
  echo "capture.sh: $out already exists — pick another filename, or pass --force" >&2
  exit 3
fi
[ -e "$out" ] && echo "capture.sh: overwriting $out (--force)" >&2

cat > "$out"
echo "$out"
