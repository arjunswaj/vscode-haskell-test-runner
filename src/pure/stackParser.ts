import * as E from 'fp-ts/Either';
import * as O from 'fp-ts/Option';
import * as RA from 'fp-ts/ReadonlyArray';
import { pipe } from 'fp-ts/function';
import * as yaml from 'js-yaml';
import * as path from 'node:path';
import { makePackage, makeSuite } from '../domain/factories.js';
import type { HaskellPackage, RunnerYamlConfig, TestSuiteInfo } from '../domain/types.js';
import { inferTestFramework } from './cabalParser.js';
import { nonEmpty } from './fp.js';

type YamlRecord = Readonly<Record<string, unknown>>;

const REMOTE_RE = /^(?:https?:|ssh:|git:)/i;

const isRecord = (v: unknown): v is YamlRecord => typeof v === 'object' && v !== null && !Array.isArray(v);

const parseYamlDoc = (content: string): O.Option<YamlRecord> =>
  pipe(E.tryCatch(() => yaml.load(content), E.toError), O.fromEither, O.filter(isRecord));

const isLocalLocation = (loc: string): boolean => loc.trim().length > 0 && !REMOTE_RE.test(loc.trim());

const extractLocation = (entry: unknown): O.Option<string> =>
  typeof entry === 'string'
    ? pipe(nonEmpty(entry), O.filter(isLocalLocation))
    : isRecord(entry) && typeof entry.location === 'string'
      ? pipe(nonEmpty(entry.location), O.filter(isLocalLocation))
      : O.none;

export const parseStackYamlPackages =
  (cfg: RunnerYamlConfig) =>
  (content: string): readonly string[] =>
    pipe(
      parseYamlDoc(content),
      O.map((doc) => (Array.isArray(doc.packages) ? RA.filterMap(extractLocation)(doc.packages) : [])),
      O.filter((pkgs) => pkgs.length > 0),
      O.getOrElse(() => cfg.stack.defaultPackages),
    );

const toStringList = (raw: unknown): readonly string[] =>
  typeof raw === 'string'
    ? pipe(nonEmpty(raw), O.match(() => [], (s) => [s]))
    : Array.isArray(raw)
      ? raw.filter((x): x is string => typeof x === 'string')
      : [];

const resolvePkgName = (doc: YamlRecord, file: string): string =>
  pipe(O.fromNullable(typeof doc.name === 'string' ? doc.name : null), O.flatMap(nonEmpty), O.getOrElse(() => path.basename(path.dirname(file))));

const resolveMainIs = (cfg: RunnerYamlConfig, raw: YamlRecord): string =>
  pipe(O.fromNullable(typeof raw.main === 'string' ? raw.main : null), O.flatMap(nonEmpty), O.getOrElse(() => cfg.cabal.defaultMainIs));

const toStackSuite =
  (cfg: RunnerYamlConfig, pkgName: string, file: string, topDeps: readonly string[]) =>
  ([name, raw]: readonly [string, unknown]): O.Option<TestSuiteInfo> =>
    pipe(
      O.fromPredicate(isRecord)(raw),
      O.map((sec) => {
        const dirs = toStringList(sec['source-dirs']);
        const deps = [...topDeps, ...toStringList(sec.dependencies)];
        return makeSuite({ name, packageName: pkgName, packageDir: path.dirname(file), cabalFile: file, sourceDirs: dirs.length > 0 ? dirs : cfg.cabal.defaultSourceDirs, mainIs: resolveMainIs(cfg, sec), otherModules: toStringList(sec['other-modules']), framework: inferTestFramework(cfg)(deps) });
      }),
    );

const buildPackageFromDoc = (cfg: RunnerYamlConfig, file: string) => (doc: YamlRecord): HaskellPackage => {
  const pkgName = resolvePkgName(doc, file);
  const topDeps = toStringList(doc.dependencies);
  const suites = isRecord(doc.tests) ? RA.filterMap(toStackSuite(cfg, pkgName, file, topDeps))(Object.entries(doc.tests)) : [];
  return makePackage(pkgName, path.dirname(file), file, suites);
};

export const parsePackageYaml =
  (cfg: RunnerYamlConfig) =>
  (packageYamlFile: string, content: string): HaskellPackage =>
    pipe(parseYamlDoc(content), O.map(buildPackageFromDoc(cfg, packageYamlFile)), O.getOrElse(() => makePackage(path.basename(path.dirname(packageYamlFile)), path.dirname(packageYamlFile), packageYamlFile, [])));
