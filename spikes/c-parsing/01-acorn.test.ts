/**
 * Spike C / 1 — parse raw source with acorn (D11).
 *
 * D11 is already settled, so this is confirmation, not choice: that Strudel source really is
 * syntactically valid JS under Strudel's own acorn options, and that `onComment` plus
 * `.start`/`.end` give `Opaque` and `Comment` everything `PLAN.md` §3.2 needs.
 */
import { parse } from 'acorn';
import { describe, expect, test } from 'vitest';
import { FIXTURES } from './fixtures.ts';

/** Exactly the options `@strudel/transpiler@1.2.6` uses (transpiler.mjs:25). */
const ACORN_OPTIONS = {
  ecmaVersion: 2022 as const,
  allowAwaitOutsideFunction: true,
  locations: true,
};

describe('every fixture parses as plain JS', () => {
  for (const f of FIXTURES) {
    test(`${f.name} — ${f.note}`, () => {
      const comments: any[] = [];
      const ast = parse(f.source, { ...ACORN_OPTIONS, onComment: comments });
      expect(ast.type).toBe('Program');
      expect(ast.body.length).toBeGreaterThan(0);
    });
  }
});

describe('what the IR needs from the AST', () => {
  test('$: is a LabeledStatement, so layers are visible before any transform', () => {
    const src = FIXTURES.find((f) => f.name === 'dollar-layers')!.source;
    const ast: any = parse(src, ACORN_OPTIONS);
    const labels = ast.body.filter((n: any) => n.type === 'LabeledStatement');
    expect(labels).toHaveLength(3);
    expect(labels.map((n: any) => n.label.name)).toEqual(['$', '$', '$']);
    expect(ast.body[0].type).toBe('ExpressionStatement'); // setcps — the preamble
  });

  test('label metadata (name, mute, solo) survives, which a stack branch cannot carry', () => {
    const src = FIXTURES.find((f) => f.name === 'named-and-muted-layers')!.source;
    const ast: any = parse(src, ACORN_OPTIONS);
    const names = ast.body.map((n: any) => n.label.name);
    expect(names).toEqual(['drums', '_bass', 'Slead']);
    // The conventions, restated as predicates over the label:
    const muted = (l: string) => l.startsWith('_') || l.endsWith('_');
    const soloed = (l: string) => l.startsWith('S');
    expect(names.map(muted)).toEqual([false, true, false]);
    expect(names.map(soloed)).toEqual([false, false, true]);
  });

  test('.start/.end slice back to the exact source text — this is Opaque\'s payload', () => {
    const src = FIXTURES.find((f) => f.name === 'lambdas-and-oprefs')!.source;
    const ast: any = parse(src, ACORN_OPTIONS);
    const expr = ast.body[0].body.expression; // the chain
    expect(src.slice(expr.start, expr.end)).toBe(src.slice(src.indexOf('note('), src.length).trim());
    // …and the same holds for an arbitrary interior node, which is what P7 relies on.
    const arrow = findFirst(ast, 'ArrowFunctionExpression');
    expect(src.slice(arrow.start, arrow.end)).toBe('x => x.add(note(12)).gain(.5)');
  });

  test('onComment captures text, kind and position for every comment', () => {
    const src = FIXTURES.find((f) => f.name === 'comments')!.source;
    const comments: any[] = [];
    parse(src, { ...ACORN_OPTIONS, onComment: comments });
    expect(comments).toHaveLength(5);
    // With an array collector acorn reports `type: 'Line' | 'Block'` — there is no `block`
    // flag, which only appears on the callback form. Easy to get wrong and silently get zero.
    expect(comments.filter((c) => c.type === 'Block')).toHaveLength(1);
    expect(comments.filter((c) => c.type === 'Line')).toHaveLength(4);
    for (const c of comments) {
      expect(typeof c.start).toBe('number');
      expect(src.slice(c.start, c.end)).toContain(c.value.trim().split('\n')[0]!.trim());
    }
  });

  test('comments inside a chain cannot be told from trailing ones by span alone', () => {
    // §3.2 has nowhere to hang `.fast(2) // INSIDE a chain`, so import is lossy for it — and
    // `emit` idempotence will never notice, because it is gone before the first emit.
    //
    // The finding: a "trailing" comment on the first line of a multi-line chain is *also*
    // inside the statement's span. Span containment does not separate the two; the importer
    // needs the line number (`locations: true` gives it) and the position of the last token
    // on that line. Anything simpler silently relocates comments on emit.
    const src = FIXTURES.find((f) => f.name === 'comments')!.source;
    const comments: any[] = [];
    const ast: any = parse(src, { ...ACORN_OPTIONS, onComment: comments });
    const layer = ast.body.find((n: any) => n.type === 'LabeledStatement');
    const inside = comments.filter((c) => c.start > layer.start && c.end < layer.end);
    expect(inside.map((c) => c.value.trim())).toEqual([
      'trailing on a layer',
      'INSIDE a chain — this one has no IR home',
    ]);
    expect(inside.map((c) => c.loc.start.line)).toEqual([6, 7]);
  });

  test('a template literal keeps its interpolations in the AST', () => {
    const src = FIXTURES.find((f) => f.name === 'template-literal')!.source;
    const ast: any = parse(src, ACORN_OPTIONS);
    const tpl = findFirst(ast, 'TemplateLiteral');
    expect(tpl.expressions).toHaveLength(1);
    expect(tpl.expressions[0].name).toBe('n');
    expect(tpl.quasis.map((q: any) => q.value.raw)).toEqual(['bd*', ' sn']);
  });
});

function findFirst(node: any, type: string): any {
  let found: any = null;
  const walk = (n: any) => {
    if (!n || typeof n !== 'object' || found) return;
    if (n.type === type) {
      found = n;
      return;
    }
    for (const key of Object.keys(n)) {
      const v = n[key];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(node);
  if (!found) throw new Error(`no ${type} in AST`);
  return found;
}
