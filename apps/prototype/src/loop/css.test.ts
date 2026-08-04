/**
 * Two things about `loop.css` that a type checker cannot see and a screenshot barely shows.
 *
 * Custom properties are untyped and dynamically scoped, so a name means whatever the nearest
 * ancestor last said it meant. That makes exactly one mistake possible and silent: **redeclaring a
 * name at a lower scope with a value of a different kind.** It happened — `--head` was the
 * playhead's blue in `:root`, and adding `--head: 14.8rem` to `.grid` (a column width, arrived at
 * from a completely unrelated layout fix) shadowed the colour for every rule inside the grid.
 * `box-shadow: inset 0 0 0 2px 14.8rem` is invalid at computed-value time, so the whole declaration
 * is dropped and the playhead simply stops being drawn. Nothing errors, nothing warns, and the CSS
 * still parses — the only symptom is a feature that quietly is not there.
 *
 * The third is the same shape one layer out: a rule that is *missing* rather than dropped. A
 * `disabled` control with no disabled styling is pixel-identical to a working one, so a panel that
 * correctly declines every edit is indistinguishable from a panel that is broken — which is exactly
 * how the chord buttons were reported. `:hover` still matches a disabled element, so the untouched
 * version even lit up under the pointer.
 *
 * None of the three is about style. All three are about a rule failing silently.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const HERE = new URL('./', import.meta.url);
const CSS = readFileSync(fileURLToPath(new URL('./loop.css', import.meta.url)), 'utf8');
/**
 * ❗Every scan below runs on this, never on `CSS`. A comment naming a rule reads exactly like the
 * rule — the disabled-style guard passed its own negative control because the comment above
 * `.pick:disabled` mentions `.hits__b:disabled`, so deleting the real rule changed nothing.
 */
const BODY = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

/** Every `--name: value` declaration, in source order. Comments are stripped first. */
function declarations(): { name: string; value: string }[] {
  return [...BODY.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)/g)].map((m) => ({
    name: m[1]!,
    value: m[2]!.trim(),
  }));
}

type Kind = 'colour' | 'length' | 'other';

function kindOf(value: string): Kind {
  if (/^(#[0-9a-f]{3,8}|rgba?\(|hsla?\(|color-mix\()/i.test(value)) return 'colour';
  if (/^-?[\d.]+(rem|px|em|ch|vw|vh|%)$/.test(value)) return 'length';
  // A `calc()` counts as a length only if it actually carries a unit — `calc(var(--a) + var(--b))`
  // is whatever its operands are, which is the question rather than the answer.
  if (/^calc\(/.test(value) && /\d(rem|px|em|ch|vw|vh|%)/.test(value)) return 'length';
  return 'other';
}

describe('loop.css custom properties', () => {
  test('no name is declared as both a colour and a length', () => {
    const kinds = new Map<string, Set<Kind>>();
    for (const { name, value } of declarations()) {
      const k = kindOf(value);
      if (k === 'other') continue;
      let seen = kinds.get(name);
      if (seen === undefined) kinds.set(name, (seen = new Set()));
      seen.add(k);
    }
    const clashing = [...kinds].filter(([, seen]) => seen.size > 1).map(([name]) => name);
    // The message names the property because the failure it prevents is invisible in the browser:
    // whichever rule loses the shadowing just stops painting.
    expect(clashing, 'a custom property means two different kinds of thing').toEqual([]);
  });

  test('every var() refers to a property that is declared somewhere', () => {
    const declared = new Set(declarations().map((d) => d.name));
    const used = new Set([...BODY.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!));
    // `--steps`, `--nudge` and `--in-step` are written from React as inline styles, and are declared
    // here as well precisely so this holds and so a row renders sanely before any of them is set.
    expect([...used].filter((n) => !declared.has(n))).toEqual([]);
  });
});

/**
 * The JSX elements that can be `disabled`, with the classes they carry.
 *
 * An element is taken to be everything from its opening `<` to the next one, which over-reads a
 * little and cannot mis-attribute a class to a control that has none — the direction that matters,
 * since a false pass here is a control that looks alive and is not.
 */
function disabledControls(src: string): string[][] {
  const found: string[][] = [];
  for (const at of [...src.matchAll(/\bdisabled=/g)]) {
    const start = src.lastIndexOf('<', at.index);
    if (start === -1) continue;
    const next = src.indexOf('<', at.index);
    const el = src.slice(start, next === -1 ? undefined : next);
    const classes = [...el.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)]
      // Template holes are conditional modifiers (`${sel ? 'hits__b--sel' : ''}`); the literal
      // classes around them are what is always on the element.
      .flatMap((m) => (m[1] ?? m[2] ?? '').replace(/\$\{[^}]*\}/g, ' ').split(/\s+/))
      .filter(Boolean);
    if (classes.length > 0) found.push(classes);
  }
  return found;
}

describe('a declined control looks declined', () => {
  test('every class that can be disabled has a disabled style', () => {
    const styled = new Set([...BODY.matchAll(/\.([\w-]+):disabled/g)].map((m) => m[1]!));
    const naked = readdirSync(fileURLToPath(HERE))
      .filter((f) => f.endsWith('.tsx'))
      .flatMap((f) => disabledControls(readFileSync(fileURLToPath(new URL(f, HERE)), 'utf8')))
      // Any one of an element's classes carrying the rule is enough — `btn btn--primary` is styled
      // by the modifier, `hits__b hits__b--sel` by the base.
      .filter((classes) => !classes.some((c) => styled.has(c)))
      .map((classes) => classes.join(' '));

    expect(
      [...new Set(naked)],
      'a control that can be disabled but is drawn identically either way',
    ).toEqual([]);
  });
});
