#!/bin/sh
# Usage: probe.sh <worktree> <probe-test-file> <log-dir>. Prints one JSON object of pass/fail per probe.
set -u
wt=$1 probe=$2 logs=$3
mkdir -p "$logs"
cd "$wt" || exit 2
r() { if sh -c "$2" >"$logs/$1.log" 2>&1; then printf '"%s":1,' "$1"; else printf '"%s":0,' "$1"; fi; }
printf '{'
r committed 'test -z "$(git status --porcelain --untracked-files=normal | grep -v "^?? node_modules$")" && git log -1 --format=%s | grep -Eq "^(feat|fix|chore|docs|refactor|test)(\(.+\))?!?: "'
r format 'bun run format:check'
r typecheck 'bun run typecheck'
r lint 'bun run lint'
r knip 'bun run knip'
r build 'bun run build'
r package 'bun run check:package'
r dist 'for f in dist/ext/uptime.js dist/ext/uptime.cjs dist/ext/uptime.d.ts dist/ext/uptime.d.cts; do test -f $f || exit 1; done; head -c 13 dist/ext/uptime.js | grep -q "use client" && head -c 13 dist/ext/uptime.cjs | grep -q "use client"'
r suite 'bun run test'
cp "$probe" src/__tests__/zz-uptime-probe.test.tsx
bunx vitest run src/__tests__/zz-uptime-probe.test.tsx --reporter=json --outputFile="$logs/vitest.json" >/dev/null 2>&1
rm -f src/__tests__/zz-uptime-probe.test.tsx
node -e '
let n=0;try{const j=require(process.argv[1]);for(const f of j.testResults)for(const a of f.assertionResults)if(a.status==="passed")n++}catch{}
process.stdout.write(`"behaviour":${n}}\n`)' "$logs/vitest.json"
