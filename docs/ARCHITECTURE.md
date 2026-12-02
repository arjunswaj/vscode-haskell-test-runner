# Architecture

Haskell Test Runner follows a strict **Pure Core / Impure Shell** functional design (`fp-ts`), constructor-injected singletons via `awilix`, externalized YAML configuration (`config/runner.yaml`), and Null Object fallbacks (`NullBuildTool`, `NullFrameworkAdapter`) supporting both Cabal and Stack via `IBuildTool`.

## Layers

- `config/runner.yaml`: externalized settings, flags, framework tokens, and constants.
- `src/domain/`: immutable domain models (`types.ts`) and POJO factories (`factories.ts`).
- `src/ports/`: `IBuildTool`, `ITestFrameworkAdapter`, `IProcessRunner`, `IConfigLoader`, plus `NullBuildTool` and `NullFrameworkAdapter`.
- `src/pure/`: pure functional parsers (`cabalParser.ts`, `stackParser.ts`), curried command builder (`commandBuilder.ts`), immutable tree builder (`treeBuilder.ts`), and framework adapters (`frameworkAdapters.ts`).
- `src/impure/`: `awilix` DI container (`container.ts`), `YamlConfigLoader`, `fsReader`, `StackBuildTool`, `CabalBuildTool`, `NodeProcessRunner`, and `HaskellTestController`.

## System / Component Diagram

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
        STACK["StackBuildTool"]
        FS["fsReader (TaskEither)"]
        PROC["NodeProcessRunner"]
        CLI["Cabal / Stack CLI / Docker"]
    end

    subgraph Pure["Pure Functional Core (src/pure)"]
        CP["cabalParser"]
        SP["stackParser"]
        CB["commandBuilder"]
        TB["treeBuilder"]
        FW["FrameworkRegistry & Adapters"]
    end

    EXT --> CONT
    CONT --> YML
    YML --> CFG
    CONT --> CTRL
    CONT --> CABAL
    CONT --> STACK
    CONT --> FW
    CONT --> PROC

    CTRL <--> API
    CTRL --> CABAL
    CTRL --> STACK
    CTRL --> FS
    CTRL --> FW
    CTRL --> PROC

    CABAL --> FS
    CABAL --> CP
    CABAL --> CB
    STACK --> FS
    STACK --> SP
    STACK --> CP
    STACK --> CB
    FW --> TB
    PROC --> CLI
```

## Class Diagram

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

    class StackBuildTool {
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
    IBuildTool <|.. StackBuildTool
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
    AppContainer ..> StackBuildTool : wires
    AppContainer ..> FrameworkRegistry : wires
    AppContainer ..> NodeProcessRunner : wires
    AppContainer ..> HaskellTestController : wires
```
