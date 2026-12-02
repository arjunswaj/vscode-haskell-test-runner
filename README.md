# Haskell Test Runner

[![CI](https://github.com/arjunswaj/vscode-haskell-test-runner/actions/workflows/ci.yml/badge.svg)](https://github.com/arjunswaj/vscode-haskell-test-runner/actions/workflows/ci.yml)
[![Publish Extension](https://github.com/arjunswaj/vscode-haskell-test-runner/actions/workflows/publish.yml/badge.svg)](https://github.com/arjunswaj/vscode-haskell-test-runner/actions/workflows/publish.yml)
[![VS Code Marketplace](https://img.shields.io/github/v/release/arjunswaj/vscode-haskell-test-runner?label=VS%20Code%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=arjunswaj.haskell-test-runner)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

Run, watch, and inspect Haskell Cabal tests directly from the VS Code Testing sidebar and editor gutter.

## Features

- **Testing Sidebar & Gutter Play Buttons** — Discovers packages and `test-suite` targets from `cabal.project` and `*.cabal` files.
- **Multi-Framework Support** — Works with **Hspec**, **Tasty**, and custom `exitcode-stdio-1.0` test runners.
- **Watch Mode (Continuous Run)** — Click the Testing eye icon to rerun tests automatically when you save `.hs`, `.lhs`, or `.cabal` files.
- **Parametrized Test Discovery** — Uses `--dry-run` (Hspec) and `--list-tests` (Tasty) to list dynamically generated test cases.
- **Timings, Diffs & Failure Navigation** — Displays per-test durations, expected/actual diffs, and jumps straight to the failing `File.hs:line:col`.
- **DevContainer Friendly** — Set `haskellTestRunner.commandPrefix` (e.g. `./exec.sh`) to run `cabal test` inside Docker from a host VS Code window.

## Quick Start

1. Install **Haskell Test Runner** from the VS Code Marketplace (or run `code --install-extension arjunswaj.haskell-test-runner`).
2. Open any Haskell Cabal workspace (`*.cabal` or `cabal.project`).
3. Open the **Testing** sidebar (beaker icon) or click the green play icon next to any test.

## Requirements

- **GHC** and **Cabal** available on `PATH` (locally, inside a Dev Container, or via `haskellTestRunner.commandPrefix`).

## Extension Settings

| Setting | Default | Description |
| --- | --- | --- |
| `haskellTestRunner.buildTool` | `"auto"` | Build tool selection (`"auto"` or `"cabal"`). |
| `haskellTestRunner.commandPrefix` | `""` | Optional command prefix prepended before `cabal` (e.g. `"./exec.sh"`). |
| `haskellTestRunner.cabalPath` | `"cabal"` | Path to the `cabal` executable. |
| `haskellTestRunner.extraTestArgs` | `[]` | Extra arguments appended to `cabal test`. |
| `haskellTestRunner.runtimeDiscovery` | `true` | Discover dynamic/parametrized Hspec and Tasty cases at runtime. |

## Development

For contributor architecture notes and diagrams, see [docs/ARCHITECTURE.md](https://github.com/arjunswaj/vscode-haskell-test-runner/blob/main/docs/ARCHITECTURE.md).

## Credits

Built and architected in collaboration with **Agy Neon (Antigravity / Gemini 4 Neon)**.

## Author & License

**Arjun Shekar Bharadwaj** — Licensed under the MIT License.
