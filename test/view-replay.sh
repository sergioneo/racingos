#!/bin/bash
# Quick script to run a test and open the replay viewer

if [ -z "$1" ]; then
  echo "Usage: ./test/view-replay.sh <test-pattern> [track]"
  echo "Example: ./test/view-replay.sh overtaking/defensive"
  echo "Example: ./test/view-replay.sh overtaking --track monza"
  exit 1
fi

OUTPUT="/tmp/test-replay-$$.json"

echo "Running test and generating replay..."
node test/runner.js "$@" --output "$OUTPUT"

if [ $? -eq 0 ]; then
  echo ""
  echo "Opening replay viewer..."
  echo "File: $OUTPUT"
  echo ""
  # Try to open in default browser
  if command -v open >/dev/null 2>&1; then
    open "test/replay-viewer.html" 2>/dev/null || echo "Open test/replay-viewer.html in your browser and load $OUTPUT"
  else
    echo "Open test/replay-viewer.html in your browser and load:"
    echo "  $OUTPUT"
  fi
else
  echo "Test failed, but replay is still available at $OUTPUT"
fi
