# Haskell Test Runner

[![CI](https://github.com/arjunswaj/vscode-haskell-test-runner/actions/workflows/ci.yml/badge.svg)](https://github.com/arjunswaj/vscode-haskell-test-runner/actions/workflows/ci.yml)
[![Publish Extension](https://github.com/arjunswaj/vscode-haskell-test-runner/actions/workflows/publish.yml/badge.svg)](https://github.com/arjunswaj/vscode-haskell-test-runner/actions/workflows/publish.yml)
[![VS Code Marketplace Version](https://img.shields.io/visual-studio-marketplace/v/arjun-shekar.haskell-test-runner)](https://marketplace.visualstudio.com/items?itemName=arjun-shekar.haskell-test-runner)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

Native VS Code Testing sidebar, gutter play buttons, watch mode, and rich failure diffs for Haskell Cabal projects.

---

## Features

- **VS Code Testing Sidebar & Gutter Play Icons** — Discovers packages and `test-suite` targets from `cabal.project` and `*.cabal` files (`Package → Suite → File → Group → Test`).
- **Multi-Framework Support**:
  - **Hspec** (`describe`, `context`, `it`, `prop`)
  - **Tasty** (`testGroup`, `testCase`, `testProperty`)
  - **Custom** `exitcode-stdio-1.0` runners emitting `[PASS] <name>` / `[FAIL] <name>`
- **Continuous Run (Watch Mode)** — Click the Testing eye icon to automatically rerun selected tests whenever `.hs`, `.lhs`, or `.cabal` files are saved.
- **Runtime Parametrized Discovery** — Runs `--dry-run` (Hspec) and `--list-tests` (Tasty) to discover dynamically generated and table-driven test cases.
- **Per-Test Timings & Exact Failure Navigation** — Displays test durations and jumps directly to `File.hs:line:col` on failures alongside structured expected/actual diffs.
- **DevContainer & Wrapper Support** — Configure `haskellTestRunner.commandPrefix` (such as `./exec.sh`) to run `cabal test` seamlessly inside Docker from a host VS Code window.

## Requirements

- **GHC** and **Cabal** available on `PATH` (either locally, inside a Dev Container, or via `haskellTestRunner.commandPrefix`).

## Extension Settings

| Setting | Default | Description |
| --- | --- | --- |
| `haskellTestRunner.buildTool` | `"auto"` | Build tool selection (`"auto"` or `"cabal"`). |
| `haskellTestRunner.commandPrefix` | `""` | Optional command prefix prepended before `cabal` (e.g. `"./exec.sh"`). |
| `haskellTestRunner.cabalPath` | `"cabal"` | Path to the `cabal` executable. |
| `haskellTestRunner.extraTestArgs` | `[]` | Extra arguments appended to `cabal test`. |
| `haskellTestRunner.runtimeDiscovery` | `true` | Discover dynamic/parametrized Hspec and Tasty cases at runtime. |

## Architecture

Built with a strict **Pure Core / Impure Shell** functional design (`fp-ts`), constructor-injected singletons via `awilix`, externalized YAML configuration (`config/runner.yaml`), and Null Object fallbacks (`NullBuildTool`, `NullFrameworkAdapter`) so additional build tools (such as Stack) can plug in cleanly via `IBuildTool`.

### System / Component Diagram

```mermaid
flowchart TD
    subgraph VSCode["VS Code Host"]
        EXT["extension.ts (activate)"]
        CTRL["HaskellTestController"]
        API["VS Code Testing API"]
    end

    subgraph DI["DI & Config"]
        CONT["container.ts (awilix)"]
        YML["YamlConfigLoader"]
        CFG["config/runner.yaml"]
    end

    subgraph Impure["Impure Shell (src/impure)"]
        CABAL["CabalBuildTool"]
        FS["fsReader (TaskEither)"]
        PROC["NodeProcessRunner"]
        CLI["Cabal CLI / Docker"]
    end

    subgraph Pure["Pure Functional Core (src/pure)"]
        CP["cabalParser"]
        CB["commandBuilder"]
        TB["treeBuilder"]
        FW["FrameworkRegistry & Adapters"]
    end

    EXT --> CONT
    CONT --> YML
    YML --> CFG
    CONT --> CTRL
    CONT --> CABAL
    CONT --> FW
    CONT --> PROC

    CTRL <--> API
    CTRL --> CABAL
    CTRL --> FS
    CTRL --> FW
    CTRL --> PROC

    CABAL --> FS
    CABAL --> CP
    CABAL --> CB
    FW --> TB
    PROC --> CLI
```

### Class Diagram

```mermaid
classDiagram
    class IConfigLoader {
        <<interface>>
        +load() Either~Error, RunnerYamlConfig~
    }

    class IBuildTool {
        <<interface>>
        +kind BuildToolKind
        +detect(workspaceRoot) TaskEither~Error, boolean~
        +discoverPackages(workspaceRoot) TaskEither~Error, HaskellPackage[]~
        +buildTestCommand(req) CommandSpec
        +buildListCommand(req) Option~CommandSpec~
    }

    class ITestFrameworkAdapter {
        <<interface>>
        +framework TestFramework
        +discoverInFile(filePath, content) DiscoveredTest[]
        +parseListOutput(suiteCabalFile, output) DiscoveredTest[]
        +parseOutput(output) TestCaseResult[]
    }

    class IProcessRunner {
        <<interface>>
        +run(spec, callbacks, signal) TaskEither~Error, ProcessResult~
    }

    class YamlConfigLoader {
        -configPath string
        +load() Either~Error, RunnerYamlConfig~
    }

    class CabalBuildTool {
        -config RunnerYamlConfig
        +detect(workspaceRoot) TaskEither~Error, boolean~
        +discoverPackages(workspaceRoot) TaskEither~Error, HaskellPackage[]~
        +buildTestCommand(req) CommandSpec
        +buildListCommand(req) Option~CommandSpec~
    }

    class NullBuildTool {
        +detect(workspaceRoot) TaskEither~Error, boolean~
        +discoverPackages(workspaceRoot) TaskEither~Error, HaskellPackage[]~
        +buildTestCommand(req) CommandSpec
        +buildListCommand(req) Option~CommandSpec~
    }

    class HspecAdapter {
        -config RunnerYamlConfig
        +discoverInFile(filePath, content) DiscoveredTest[]
        +parseListOutput(suiteCabalFile, output) DiscoveredTest[]
        +parseOutput(output) TestCaseResult[]
    }

    class TastyAdapter {
        -config RunnerYamlConfig
        +discoverInFile(filePath, content) DiscoveredTest[]
        +parseListOutput(suiteCabalFile, output) DiscoveredTest[]
        +parseOutput(output) TestCaseResult[]
    }

    class CustomTestAdapter {
        -config RunnerYamlConfig
        +discoverInFile(filePath, content) DiscoveredTest[]
        +parseListOutput(suiteCabalFile, output) DiscoveredTest[]
        +parseOutput(output) TestCaseResult[]
    }

    class NullFrameworkAdapter {
        +discoverInFile(filePath, content) DiscoveredTest[]
        +parseListOutput(suiteCabalFile, output) DiscoveredTest[]
        +parseOutput(output) TestCaseResult[]
    }

    class NodeProcessRunner {
        -config RunnerYamlConfig
        +run(spec, callbacks, signal) TaskEither~Error, ProcessResult~
    }

    class FrameworkRegistry {
        -adapters Map~TestFramework, ITestFrameworkAdapter~
        -fallback NullFrameworkAdapter
        +get(framework) ITestFrameworkAdapter
    }

    class HaskellTestController {
        -buildTools IBuildTool[]
        -frameworks FrameworkRegistry
        -processRunner IProcessRunner
        -config RunnerYamlConfig
        +refreshAll(token) Promise~void~
        +dispose() void
    }

    class AppContainer {
        +createAppContainer(output) AwilixContainer
    }

    IConfigLoader <|.. YamlConfigLoader
    IBuildTool <|.. CabalBuildTool
    IBuildTool <|.. NullBuildTool
    ITestFrameworkAdapter <|.. HspecAdapter
    ITestFrameworkAdapter <|.. TastyAdapter
    ITestFrameworkAdapter <|.. CustomTestAdapter
    ITestFrameworkAdapter <|.. NullFrameworkAdapter
    IProcessRunner <|.. NodeProcessRunner

    FrameworkRegistry o-- ITestFrameworkAdapter
    FrameworkRegistry --> NullFrameworkAdapter : fallback
    HaskellTestController --> IBuildTool : uses
    HaskellTestController --> NullBuildTool : fallback
    HaskellTestController --> FrameworkRegistry : uses
    HaskellTestController --> IProcessRunner : uses
    AppContainer ..> YamlConfigLoader : wires
    AppContainer ..> CabalBuildTool : wires
    AppContainer ..> FrameworkRegistry : wires
    AppContainer ..> NodeProcessRunner : wires
    AppContainer ..> HaskellTestController : wires
```

## Credits

Built and architected in collaboration with **Agy Neon (Antigravity / Gemini 4 Neon)**.

## Author & License

**Arjun Shekar Bharadwaj** — Licensed under the MIT License.
