#!/usr/bin/env sh
# GiriBio3DViz for macOS and Linux: the first run creates a private Python environment in .venv (needs internet, a few
# minutes); later runs start at once. Needs Python 3.10 to 3.13 (python3).
set -e
cd "$(dirname "$0")"
if [ ! -x ".venv/bin/python" ]; then
  echo "Setting up GiriBio3DViz for the first time..."
  PY="$(command -v python3 || command -v python || true)"
  if [ -z "$PY" ]; then echo "Python 3 was not found. Install Python 3.12 (https://www.python.org) and try again."; exit 1; fi
  "$PY" -m venv .venv
  .venv/bin/python -m pip install --upgrade pip
  .venv/bin/python -m pip install -r requirements.txt
fi
exec .venv/bin/python -m giribio3dviz "$@"
