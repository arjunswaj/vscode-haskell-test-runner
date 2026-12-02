import * as E from 'fp-ts/Either';
import * as TE from 'fp-ts/TaskEither';
import { pipe } from 'fp-ts/function';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export const pathExists = (target: string): TE.TaskEither<Error, boolean> =>
  async () => E.right(await fs.access(target).then(() => true, () => false));

export const readUtf8 = (filePath: string): TE.TaskEither<Error, string> =>
  TE.tryCatch(() => fs.readFile(filePath, 'utf8'), E.toError);

const readDirSafe = (dir: string): TE.TaskEither<Error, readonly import('node:fs').Dirent[]> =>
  async () => E.right(await fs.readdir(dir, { withFileTypes: true }).catch(() => []));

const hasAnyExt = (exts: readonly string[]) => (name: string): boolean =>
  exts.some((ext) => name.endsWith(ext));

const entriesToFiles = (dir: string, exts: readonly string[]) => (entries: readonly import('node:fs').Dirent[]): TE.TaskEither<Error, readonly string[]> =>
  pipe(
    entries.map((e) => e.isDirectory() ? listFilesByExt(exts)(path.join(dir, e.name)) : e.isFile() && hasAnyExt(exts)(e.name) ? TE.right([path.join(dir, e.name)]) : TE.right([])),
    TE.sequenceArray,
    TE.map((chunks) => chunks.flat().sort()),
  );

export const listFilesByExt =
  (exts: readonly string[]) =>
  (dir: string): TE.TaskEither<Error, readonly string[]> =>
    pipe(readDirSafe(dir), TE.flatMap(entriesToFiles(dir, exts)));

export const listDirectFilesByExt =
  (exts: readonly string[]) =>
  (dir: string): TE.TaskEither<Error, readonly string[]> =>
    pipe(
      readDirSafe(dir),
      TE.map((entries) => entries.filter((e) => e.isFile() && hasAnyExt(exts)(e.name)).map((e) => path.join(dir, e.name)).sort()),
    );
