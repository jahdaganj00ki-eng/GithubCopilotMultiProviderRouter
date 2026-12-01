#!/usr/bin/env bash
# Downloads the latest .vsix from the repo's GitHub Release and installs it.
# Runs in Codespaces via the devcontainer postCreateCommand (gh + code are
# preinstalled and authenticated). Safe to re-run on rebuild.
set -euo pipefail

mkdir -p /tmp/vsix
rm -f /tmp/vsix/*.vsix

if gh release download --clobber -D /tmp/vsix -p '*.vsix' 2>/dev/null; then
  for f in /tmp/vsix/*.vsix; do
    echo "Installing $f"
    code --install-extension "$f" || true
  done
else
  echo "No VSIX release found yet; skipping auto-install."
fi