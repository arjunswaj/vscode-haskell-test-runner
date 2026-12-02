#!/usr/bin/env bash
# Prepare the devcontainer. Safe to run more than once.
set -euo pipefail

cd "$(dirname "$0")/.."
echo "=== vscode-haskell-test-runner DevContainer Setup ==="

if [ -f package-lock.json ]; then
    echo "Installing npm dependencies (npm ci)..."
    npm ci
else
    echo "Installing npm dependencies (npm install)..."
    npm install
fi

echo "Running initial TypeScript check..."
npm run typecheck

# Marker read by .devcontainer/exec.sh so a fresh Compose container is prepared
# once. Lives on the node_modules volume, so it survives container recreation
# and is discarded if the volume is wiped.
touch node_modules/.dev-ready

echo ""
echo "=== Setup Complete ==="
echo "git:  $(git --version)"
echo "node: $(node -v)"
echo "npm:  $(npm -v)"
