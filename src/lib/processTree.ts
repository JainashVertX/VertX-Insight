import type { ProcessSummary } from './types';

export interface TreeNode extends ProcessSummary {
  /** Nummer in het proceshuis, bijv. "2.1.3". */
  code: string;
  depth: number;
  children: TreeNode[];
}

/** Bouwt de boom van het proceshuis met nummering. */
export function buildTree(list: ProcessSummary[]): TreeNode[] {
  const byParent = new Map<string | null, ProcessSummary[]>();
  for (const p of list) {
    const key = p.parentId && list.some((x) => x.id === p.parentId) ? p.parentId : null;
    (byParent.get(key) ?? byParent.set(key, []).get(key)!).push(p);
  }
  const walk = (parent: string | null, prefix: string, depth: number): TreeNode[] =>
    (byParent.get(parent) ?? [])
      .sort((a, b) => a.order - b.order)
      .map((p, i) => {
        const code = prefix ? `${prefix}.${i + 1}` : String(i + 1);
        return { ...p, code, depth, children: walk(p.id, code, depth + 1) };
      });
  return walk(null, '', 0);
}

export function flatten(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children)]);
}

/** Pad van de wortel naar dit proces (voor de kruimelnavigatie). */
export function pathTo(nodes: TreeNode[], id: string): TreeNode[] {
  for (const n of nodes) {
    if (n.id === id) return [n];
    const sub = pathTo(n.children, id);
    if (sub.length) return [n, ...sub];
  }
  return [];
}

/** Alle id's onder dit proces (om te voorkomen dat je een proces onder zichzelf hangt). */
export function descendants(node: TreeNode): Set<string> {
  return new Set(flatten(node.children).map((n) => n.id));
}
