#!/bin/sh
# Every light test program, three at a time (they need no browser and no build).  test-packed.mjs starts a browser and is run alone. Heavy steps stay one at a time.
# Usage, from app/: sh scripts/test-all.sh
ls scripts/test-*.mjs scripts/audit-questions.mjs | grep -v test-packed | xargs -P 3 -I{} sh -c 'out=$(node --experimental-strip-types --no-warnings {} 2>&1); c=$?; if [ $c -ne 0 ]; then echo "FAIL {}"; echo "$out" | grep -iE "fail|error|not ok" | head -6 | cut -c1-300; exit 1; else echo "ok   {}"; fi' && echo "all light tests passed"
