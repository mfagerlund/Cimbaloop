/**
 * What is currently being dragged.
 *
 * It lives outside React and outside `dataTransfer` for one reason: during `dragover` the browser
 * refuses to let you read `dataTransfer` — the data is only readable on `drop` — and the insertion
 * marker has to know *what kind of thing* is coming while the pointer is still moving. So the
 * payload rides alongside; `dataTransfer` still gets a value so the drag is valid at all.
 */
export type DragPayload =
  /** A tile picked up from the palette. */
  | { kind: 'palette'; fn: string }
  /** An operator already on the board, being reordered. */
  | { kind: 'move'; index: number };

let current: DragPayload | null = null;

export const setDrag = (p: DragPayload | null): void => {
  current = p;
};

export const getDrag = (): DragPayload | null => current;
