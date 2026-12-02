#!/usr/bin/env bash
exec "$(cd "$(dirname "$0")" && pwd)/.devcontainer/exec.sh" "$@"
