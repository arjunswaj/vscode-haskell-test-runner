import * as O from 'fp-ts/Option';
import { pipe } from 'fp-ts/function';
import { makeDiscoveredTest } from '../domain/factories.js';
import type { DiscoveredTest } from '../domain/types.js';
import { popWhileIndent } from './fp.js';

export interface DiscoveredMatch {
  readonly label: string;
  readonly line: number;
  readonly indent: number;
  readonly isGroup: boolean;
}

interface TreeNode extends DiscoveredTest {
  readonly indent: number;
}

interface TreeState {
  readonly stack: readonly TreeNode[];
  readonly roots: readonly TreeNode[];
}

const fullNameFor = (sep: string, parent: O.Option<TreeNode>, label: string): string =>
  pipe(parent, O.map((p) => `${p.fullName}${sep}${label}`), O.getOrElse(() => label));

const attachChild = (node: TreeNode, parentId: string, child: TreeNode): TreeNode =>
  node.id === parentId
    ? { ...node, children: [...node.children, child] }
    : { ...node, children: node.children.map((c) => attachChild(c as TreeNode, parentId, child)) };

const stepMatch =
  (sep: string, filePath: string) =>
  (state: TreeState, m: DiscoveredMatch): TreeState => {
    const stack = popWhileIndent(state.stack, m.indent);
    const parent = O.fromNullable(stack[stack.length - 1]);
    const fullName = fullNameFor(sep, parent, m.label);
    const node: TreeNode = { ...makeDiscoveredTest(`${filePath}:${m.line}:${fullName}`, m.label, fullName, filePath, m.line), indent: m.indent };
    const roots = pipe(parent, O.match(() => [...state.roots, node], (p) => state.roots.map((r) => attachChild(r, p.id, node))));
    return { stack: m.isGroup ? [...stack, node] : stack, roots };
  };

const toPublicNode = (node: TreeNode): DiscoveredTest =>
  makeDiscoveredTest(node.id, node.label, node.fullName, node.filePath, node.line, node.children.map((c) => toPublicNode(c as TreeNode)));

export const buildTestTree =
  (separator: string) =>
  (filePath: string) =>
  (matches: readonly DiscoveredMatch[]): readonly DiscoveredTest[] =>
    matches.reduce(stepMatch(separator, filePath), { stack: [], roots: [] }).roots.map(toPublicNode);

const upsertNode = (tree: readonly DiscoveredTest[], updated: DiscoveredTest): readonly DiscoveredTest[] =>
  tree.some((n) => n.label === updated.label) ? tree.map((n) => (n.label === updated.label ? updated : n)) : [...tree, updated];

const insertSegs = (sep: string, filePath: string, tree: readonly DiscoveredTest[], segs: readonly string[], prefix: string): readonly DiscoveredTest[] => {
  if (segs.length === 0) return tree;
  const [head, ...tail] = segs;
  const fullName = prefix.length > 0 ? `${prefix}${sep}${head!}` : head!;
  const existing = tree.find((n) => n.label === head);
  return upsertNode(tree, makeDiscoveredTest(`${filePath}:0:${fullName}`, head!, fullName, filePath, 0, insertSegs(sep, filePath, existing?.children ?? [], tail, fullName)));
};

export const buildPathTree =
  (separator: string) =>
  (filePath: string) =>
  (paths: readonly string[]): readonly DiscoveredTest[] =>
    paths.reduce((tree, p) => insertSegs(separator, filePath, tree, p.split(separator).filter((s) => s.length > 0), ''), [] as readonly DiscoveredTest[]);
