import * as O from 'fp-ts/Option';
import * as RA from 'fp-ts/ReadonlyArray';
import { pipe } from 'fp-ts/function';
import * as path from 'node:path';
import { makePackage, makeSuite } from '../domain/factories.js';
import type { HaskellPackage, RunnerYamlConfig, TestFramework, TestSuiteInfo } from '../domain/types.js';
import { execRegex, indentOf, splitLines, splitTokens, stripComment } from './fp.js';

type SectionKind = 'common' | 'test-suite';
interface RawSection {
  readonly kind: SectionKind;
  readonly name: string;
  readonly fields: Readonly<Record<string, readonly string[]>>;
}
interface CabalState {
  readonly packageName: string;
  readonly sections: readonly RawSection[];
  readonly activeKey: O.Option<string>;
  readonly activeIndent: number;
}

const NAME_RE = /^name\s*:\s*(.+)$/i;
const SECTION_RE = /^(common|test-suite)\s+([A-Za-z0-9_.-]+)\s*$/i;
const FIELD_RE = /^([a-zA-Z-]+)\s*:\s*(.*)$/;
const PKG_TOKEN_RE = /^([A-Za-z0-9-]+(?::[A-Za-z0-9-]+)?)/;
const PROJECT_PKGS_RE = /^packages\s*:\s*(.*)$/i;
const TRACKED_KEYS = new Set(['import', 'hs-source-dirs', 'main-is', 'other-modules', 'build-depends']);

const extractDepNames = (rawDeps: readonly string[]): ReadonlySet<string> =>
  new Set(
    pipe(
      rawDeps.join(',').split(','),
      RA.filterMap((s) => pipe(execRegex(PKG_TOKEN_RE)(s.trim()), O.map((m) => (m[1] ?? '').toLowerCase()))),
    ),
  );

const matchesAny = (deps: ReadonlySet<string>, names: readonly string[] = []): boolean =>
  names.some((n) => deps.has(n));

export const inferTestFramework =
  (cfg: RunnerYamlConfig) =>
  (buildDepends: readonly string[]): TestFramework => {
    const deps = extractDepNames(buildDepends);
    if (matchesAny(deps, cfg.frameworks.hspec.packages)) return 'hspec';
    return matchesAny(deps, cfg.frameworks.tasty.packages) ? 'tasty' : cfg.frameworks.defaultFramework;
  };

const appendToLastSection = (sections: readonly RawSection[], key: string, val: string): readonly RawSection[] =>
  sections.length === 0
    ? sections
    : [
        ...sections.slice(0, -1),
        {
          ...sections[sections.length - 1]!,
          fields: { ...sections[sections.length - 1]!.fields, [key]: [...(sections[sections.length - 1]!.fields[key] ?? []), val] },
        },
      ];

const handleTopLevel = (state: CabalState, trimmed: string): CabalState =>
  pipe(
    execRegex(SECTION_RE)(trimmed),
    O.map((m): CabalState => ({
      ...state,
      sections: [...state.sections, { kind: m[1]!.toLowerCase() as SectionKind, name: m[2]!, fields: {} }],
      activeKey: O.none,
    })),
    O.getOrElse((): CabalState => ({
      ...state,
      packageName: pipe(execRegex(NAME_RE)(trimmed), O.map((m) => m[1]!.trim()), O.getOrElse(() => state.packageName)),
      activeKey: O.none,
    })),
  );

const handleFieldLine = (state: CabalState, indent: number, trimmed: string): CabalState =>
  pipe(
    execRegex(FIELD_RE)(trimmed),
    O.bindTo('m'),
    O.let('key', ({ m }) => m[1]!.toLowerCase()),
    O.filter(({ key }) => TRACKED_KEYS.has(key)),
    O.let('val', ({ m }) => (m[2] ?? '').trim()),
    O.map(({ key, val }): CabalState => ({
      ...state, activeKey: O.some(key), activeIndent: indent,
      sections: val.length > 0 ? appendToLastSection(state.sections, key, val) : state.sections,
    })),
    O.getOrElse((): CabalState => ({ ...state, activeKey: O.none })),
  );

const handleContinuation = (state: CabalState, indent: number, trimmed: string): CabalState =>
  pipe(
    state.activeKey,
    O.filter(() => indent > state.activeIndent && !trimmed.includes(':')),
    O.map((key): CabalState => ({ ...state, sections: appendToLastSection(state.sections, key, trimmed) })),
    O.getOrElse(() => handleFieldLine(state, indent, trimmed)),
  );

const stepCabalLine = (state: CabalState, line: string): CabalState => {
  const indent = indentOf(line);
  const trimmed = line.trim();
  return indent === 0 ? handleTopLevel(state, trimmed) : handleContinuation(state, indent, trimmed);
};

const collectField = (sec: RawSection, key: string): readonly string[] => sec.fields[key] ?? [];

const resolveCommonField = (commons: ReadonlyMap<string, RawSection>, imports: readonly string[], key: string): readonly string[] =>
  imports.flatMap((imp) => pipe(O.fromNullable(commons.get(imp)), O.map((c) => collectField(c, key)), O.getOrElse((): readonly string[] => [])));

const toSuiteInfo =
  (cfg: RunnerYamlConfig, pkgName: string, cabalFile: string, commons: ReadonlyMap<string, RawSection>) =>
  (sec: RawSection): TestSuiteInfo => {
    const imps = collectField(sec, 'import').flatMap(splitTokens);
    const dirs = [...resolveCommonField(commons, imps, 'hs-source-dirs'), ...collectField(sec, 'hs-source-dirs')].flatMap(splitTokens);
    const mods = [...resolveCommonField(commons, imps, 'other-modules'), ...collectField(sec, 'other-modules')].flatMap(splitTokens);
    const deps = [...resolveCommonField(commons, imps, 'build-depends'), ...collectField(sec, 'build-depends')];
    const mainIs = collectField(sec, 'main-is').slice(-1)[0] ?? cfg.cabal.defaultMainIs;
    return makeSuite({ name: sec.name, packageName: pkgName, packageDir: path.dirname(cabalFile), cabalFile, sourceDirs: dirs.length > 0 ? dirs : cfg.cabal.defaultSourceDirs, mainIs, otherModules: mods, framework: inferTestFramework(cfg)(deps) });
  };

export const parseCabalFile =
  (cfg: RunnerYamlConfig) =>
  (cabalFile: string, content: string): HaskellPackage => {
    const init: CabalState = { packageName: path.basename(cabalFile, cfg.cabal.cabalExtension), sections: [], activeKey: O.none, activeIndent: 0 };
    const final = pipe(splitLines(content).map(stripComment(cfg.cabal.commentPrefix)).filter((l) => l.trim().length > 0), (ls) => ls.reduce(stepCabalLine, init));
    const commons = new Map(final.sections.filter((s) => s.kind === 'common').map((s) => [s.name, s]));
    const suites = final.sections.filter((s) => s.kind === 'test-suite').map(toSuiteInfo(cfg, final.packageName, cabalFile, commons));
    return makePackage(final.packageName, path.dirname(cabalFile), cabalFile, suites);
  };

interface ProjectAcc {
  readonly inPkgs: boolean;
  readonly entries: readonly string[];
}

const stepProjectLine = (acc: ProjectAcc, line: string): ProjectAcc =>
  indentOf(line) === 0
    ? pipe(execRegex(PROJECT_PKGS_RE)(line.trim()), O.match((): ProjectAcc => ({ ...acc, inPkgs: false }), (m): ProjectAcc => ({ inPkgs: true, entries: [...acc.entries, ...splitTokens(m[1] ?? '')] })))
    : acc.inPkgs
      ? { ...acc, entries: [...acc.entries, ...splitTokens(line.trim())] }
      : acc;

export const parseCabalProjectPackages =
  (cfg: RunnerYamlConfig) =>
  (content: string): readonly string[] =>
    splitLines(content).map(stripComment(cfg.cabal.commentPrefix)).filter((l) => l.trim().length > 0).reduce(stepProjectLine, { inPkgs: false, entries: [] }).entries;

const toPosixRel = (dir: string, file: string): string => path.relative(dir, file).replaceAll('\\', '/');

const matchesSuiteModule = (suite: TestSuiteInfo, mainRel: string, modSet: ReadonlySet<string>) => (file: string): boolean =>
  suite.sourceDirs.some((d) => {
    const rel = toPosixRel(path.resolve(suite.packageDir, d), file);
    return !rel.startsWith('..') && (rel === mainRel || modSet.has(rel.replace(/\.(?:l?hs)$/, '')));
  });

export const filterSuiteFiles = (suite: TestSuiteInfo) => (files: readonly string[]): readonly string[] =>
  suite.otherModules.length === 0 ? files : files.filter(matchesSuiteModule(suite, suite.mainIs.replace(/^\.\//, '').replaceAll('\\', '/'), new Set(suite.otherModules.map((m) => m.replaceAll('.', '/')))));
