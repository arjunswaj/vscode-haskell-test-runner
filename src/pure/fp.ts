import * as O from 'fp-ts/Option';
import { pipe } from 'fp-ts/function';

const ANSI_RE = /\x1B\[[0-9;]*[A-Za-z]/g;

export const splitLines = (text: string): readonly string[] => text.split(/\r?\n/);

export const stripAnsi = (text: string): string => text.replace(ANSI_RE, '');

export const indentOf = (line: string): number => line.length - line.trimStart().length;

export const nonEmpty = (s: string): O.Option<string> => (s.trim().length > 0 ? O.some(s.trim()) : O.none);

export const stripComment =
  (prefix: string) =>
  (line: string): string => {
    const idx = line.indexOf(prefix);
    return idx === -1 ? line : line.slice(0, idx);
  };

export const splitTokens = (raw: string): readonly string[] =>
  raw.split(/[\s,]+/).filter((s) => s.length > 0);

export const execRegex =
  (re: RegExp) =>
  (line: string): O.Option<RegExpExecArray> =>
    O.fromNullable(re.exec(line));

export const interpolate =
  (vars: Readonly<Record<string, string>>) =>
  (template: string): string =>
    Object.entries(vars).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, v), template);

export const splitShellArgs = (raw: string): readonly string[] =>
  pipe(
    raw.match(/"[^"]*"|'[^']*'|\S+/g) ?? [],
    (tokens) => tokens.map((t) => t.replace(/^['"]|['"]$/g, '')),
  );

export const popWhileIndent = <T extends { readonly indent: number }>(
  stack: readonly T[],
  indent: number,
): readonly T[] => {
  const idx = [...stack].reverse().findIndex((node) => node.indent < indent);
  return idx === -1 ? [] : stack.slice(0, stack.length - idx);
};
