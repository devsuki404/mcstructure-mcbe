#!/usr/bin/env bash
# Rebuild the Riverlands demo through the MCP (needs a running viewer; MCB_PORT selects it, default 3517).
set -e
cd "$(dirname "$0")/.."
T="output/.tmp-build"; rm -rf "$T"; mkdir -p "$T"
call() { node scripts/mcp-call.js build "{\"script\":\"@$1\"}"; }
# village houses: the styled house in 3 styles + the cozy cottage, without their standalone lawns/landscaping
for st in cottage medieval nordic; do
  for f in examples/styled/[1-5]-*.mcb; do
    sed -e "s/^new styled_house$/new village_$st/" -e "s/^use styled_house$/use village_$st/" -e "s/^style cottage$/style $st/" -e "/^fill -6 0 -4 20 0 18 G$/d" "$f" > "$T/$(basename "$f")"
    call "$T/$(basename "$f")" > /dev/null
  done
done
for f in examples/cozy/0[1-6]-*.mcb; do
  sed -e "s/^new cozy_cottage$/new village_cozy/" -e "s/^use cozy_cottage$/use village_cozy/" -e "/^fill -8 0 -4 22 0 16 G$/d" "$f" > "$T/$(basename "$f")"
  call "$T/$(basename "$f")" > /dev/null
done
echo "village houses built"
for f in examples/riverlands/*.mcb; do echo "== $f"; call "$f" | head -3; done
rm -rf "$T"
