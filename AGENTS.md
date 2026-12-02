# AGENTS.md — vscode-haskell-test-runner

VS Code Testing API extension for Haskell Cabal projects, built and packaged inside a Node v26.14.0 / npm 12.2.3 Docker devcontainer.

## Hard rules

- **Never run Node, npm, npx, tsc, or esbuild on the host.** The macOS host must never mutate local Node/npm state or install project dependencies. Run every build, typecheck, test, and package command inside Docker via `./exec.sh …` (or `bash .devcontainer/exec.sh …`).
- **Touch only this project's Docker image, container, and volumes** (`hs-test-runner-dev:local`, `hs-test-runner-node-modules`, `hs-test-runner-npm-cache`). Do not prune unrelated Docker state.
- **Do not ship source code in `.vsix` packages.** Keep `.vscodeignore` excluding `src/**`, `test/**`, `out/**`, and `.devcontainer/**` so only `dist/extension.js`, `config/runner.yaml`, `package.json`, and `README.md` are packaged.
- **Never push without approval.**

## Architecture and coding standards

- **Functional & pure/impure split.** Keep pure transformations under `src/pure/` and side effects (FS, child processes, VS Code API, config loading) under `src/impure/`.
- **Small functions (max 5 lines).** Every function and method should be smaller than 5 lines of code; extract helpers and compose rather than writing long bodies.
- **Top-level readability.** Top-level functions and controllers must read like English by delegating and composing.
- **One-line lambdas.** Keep every lambda a single line; prefer point-free method/function references where clear.
- **Higher-order functions & currying.** Use curried/partial functions and HOFs to eliminate WET logic and build clean abstractions.
- **FP error & optionality handling.** Return `Option`, `Either`, or `TaskEither` (`fp-ts`) and chain with `pipe`/`map`/`flatMap`. Avoid `null`/`undefined` checks and explicit `isEmpty` checks—use Null Objects (`NullBuildTool`, `NullFrameworkAdapter`) and `Option` combinators instead.
- **`fp-ts` Do notation & code conventions.** Prefer `Do`, `bindTo`, `bind`, `apS`, `let`, and `tap` over nested `pipe`/`flatMap` blocks. Follow `fp-ts` conventions: import via `import * as <Mod> from 'fp-ts/<Module>'`, use `E`-suffixed effectful destructors (e.g. `TE.matchE`) instead of fire-and-forget promises, and use `K`-suffixed Kleisli helpers where lifting functions.
- **Composition over inheritance & GoF patterns.** Use Strategy (`IBuildTool`, `ITestFrameworkAdapter`), Factory (`src/domain/factories.ts` for POJOs), Null Object, and Registry patterns naturally without force-fitting.
- **Dependency Injection.** Wire singletons via constructor injection inside the `awilix` DI container (`src/impure/container.ts`); construct POJOs via factories (`src/domain/factories.ts`).
- **Minimal public surface.** Keep internal helpers module-private; export only the minimal required APIs.
- **Externalized YAML config & no magic numbers.** Store configuration, command templates, framework tokens, and numeric constants in `config/runner.yaml`, never hardcoded in TypeScript.
- **Tests.** Follow strict **Arrange / Act / Assert (AAA)** structure and use parametrized test tables to avoid WET test code. Test real core behavior rather than contrived unusual cases.

## Running commands in the devcontainer

Edit files on the host; the repository is bind-mounted at `/workspace`.
`./exec.sh` automatically starts the `dev` Compose service (`hs-test-runner-dev:local`) and runs `.devcontainer/post-create.sh` on first use.

```bash
# Typecheck, run unit tests, and bundle
./exec.sh npm run typecheck
./exec.sh npm test
./exec.sh npm run build

# Package .vsix (compiled bundle + config only, no source files)
./exec.sh npm run package

# Long command logged in tmux / interactive shell
./exec.sh --watch npm test
./exec.sh --interactive

# Rebuild or stop the dev container
docker compose --profile dev up -d --build dev
docker compose --profile dev down
```
