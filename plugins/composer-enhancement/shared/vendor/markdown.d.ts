/** Read-only view of the Lezer source tree. Only these public SyntaxNode fields are used. */
export interface BlockNode {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  readonly firstChild: BlockNode | null;
  readonly lastChild: BlockNode | null;
  readonly nextSibling: BlockNode | null;
}
export function parseBlocks(markdown: string): BlockNode;
