/**
 * Selection expression AST. Grammar (case-insensitive keywords):
 *
 *   expr    := or
 *   or      := and ( ("or" | "|") and )*
 *   and     := not ( ("and" | "&") not )*
 *   not     := ("not" | "!") not | primary
 *   primary := "(" expr ")" | term
 *   term    := ns [ "(" args ")" ] ":" name [ "(" args ")" ] [ "[" qualifier "]" ]   semantic, e.g.  protac:linker
 *            | func "(" args ")"                                                      e.g.  smarts("C(=O)N"), atoms(1,2,3)
 *            | "all" | "none"
 *            | ("pymol" | "chimerax" | "vmd") "{" dialect text "}"                    e.g.  pymol{chain A and resi 10-20}
 *   args    := arg ( "," arg )*       arg := "string" | 'string' | number | word
 */
export interface Pos { start: number; end: number }

export type DialectName = 'pymol' | 'chimerax' | 'vmd';

export type Node =
  | { type: 'or'; left: Node; right: Node }
  | { type: 'and'; left: Node; right: Node }
  | { type: 'not'; expr: Node }
  | { type: 'term'; ns: string; nsArgs: string[]; name: string; args: string[]; qualifier?: string; pos: Pos }
  | { type: 'func'; name: string; args: string[]; pos: Pos }
  | { type: 'const'; value: 'all' | 'none' }
  /** a block in a classic dialect, e.g. pymol{chain A and resi 10-20}; `offset` is where its text starts in the source */
  | { type: 'dialect'; dialect: DialectName; text: string; offset: number; pos: Pos };

export interface SelectionIssue {
  severity: 'error' | 'warning';
  message: string;
  pos?: Pos;
}

export class ParseError extends Error {
  constructor(message: string, public readonly pos: Pos) {
    super(message);
    this.name = 'ParseError';
  }
}
