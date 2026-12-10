#!/usr/bin/env sh
# macOS: double-click to start GiriBio3DViz (the same as run-unix.sh, but Finder opens .command files in Terminal).
cd "$(dirname "$0")"
exec sh ./run-unix.sh "$@"
