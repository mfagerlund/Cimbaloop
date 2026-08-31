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

/**
 * Every `--name: value` declaration, in source order. Comments are stripped first.
 *
 * 🛑 **Anchored to the start of a declaration, because unanchored it harvested SELECTORS.**
 * `.btn--play:disabled {` matched `(--[\w-]+)\s*:\s*([^;{}]+)` and was read as a custom property
 * named `--play` with the value `disabled`: measured 2026-08-28, **16 of the 83 "declared" names
 * were BEM modifiers** (`--play`, `--danger`, `--on`, `--here`, `--tied`, …). Nothing was red,
 * because a phantom only ever *widens* the set of names a `var()` may refer to — which is precisely
 * the check below, so the guard was carrying sixteen holes shaped like the classes this stylesheet
 * uses most.
 */
function declarations(): { name: string; value: string }[] {
  return [...BODY.matchAll(/(?:^|[{;])\s*(--[\w-]+)\s*:\s*([^;{}]+)/gm)].map((m) => ({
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

  /**
   * ❗**The control on `declarations()` itself, and it is the reason the anchor is there.** A
   * `--name` this function invents widens `declared` and can only make the assertion below easier to
   * satisfy, so the failure is silent and permanent. `--play` is a BEM modifier on `.btn--play`, and
   * it was in the "declared" set with the value `disabled` until 2026-08-28.
   */
  test('the control: a BEM modifier in a selector is not a declaration', () => {
    const declared = new Set(declarations().map((d) => d.name));
    expect(BODY, 'the anchor is pinned to a selector no longer in the stylesheet').toContain('--play:');
    for (const phantom of ['--play', '--danger', '--tied', '--here']) {
      expect(declared, `${phantom} is a class modifier being read as a custom property`).not.toContain(phantom);
    }
    // …and the real ones are still found, or the anchor has simply stopped matching.
    expect(declared.size, 'the anchored scan found almost no declarations').toBeGreaterThan(50);
  });

  test('every var() refers to a property that is declared somewhere', () => {
    const declared = new Set(declarations().map((d) => d.name));
    const used = new Set([...BODY.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!));
    // `--steps`, `--base`, `--nudge` and `--in-step` are written from React as inline styles, and are
    // declared here as well precisely so this holds and so a row renders sanely before any is set.
    expect([...used].filter((n) => !declared.has(n))).toEqual([]);
  });

  /** Every `.tsx` beside this test, as `[name, source]`. The listing is an input. */
  const editorSources = (): [string, string][] =>
    readdirSync(fileURLToPath(HERE))
      .filter((f) => f.endsWith('.tsx'))
      .map((f) => [f, readFileSync(fileURLToPath(new URL(f, HERE)), 'utf8')]);

  /** The custom properties React writes as inline styles, and what had to be read to find them. */
  const writtenFromReact = (
    sources: [string, string][],
  ): { names: Set<string>; sites: number; writers: string[] } => {
    const names = new Set<string>();
    let sites = 0;
    const writers: string[] = [];
    for (const [file, src] of sources) {
      const found = [...src.matchAll(/'(--[\w-]+)'\s*:/g)];
      if (found.length > 0) writers.push(file);
      sites += found.length;
      for (const m of found) names.add(m[1]!);
    }
    return { names, sites, writers };
  };

  /**
   * ❗**What the scan looked at, because the assertion below is satisfied by looking at nothing.**
   * Measured 2026-08-31: **27 `.tsx` files, 19 `'--name':` sites across 8 of them, 9 distinct
   * names**. Each floor sits under the measurement so ordinary editing does not move it, and far
   * enough over zero that a scan reading nothing cannot clear it.
   */
  const FLOOR = { files: 20, sites: 14, writers: 6 };

  /** Every way the scan can have covered too little, labelled. Empty means it read enough. */
  const shortfalls = (sources: [string, string][]): string[] => {
    const { sites, writers } = writtenFromReact(sources);
    const out: string[] = [];
    if (sources.length < FLOOR.files) out.push(`files: read ${sources.length}, floor ${FLOOR.files}`);
    if (sites < FLOOR.sites) out.push(`sites: found ${sites}, floor ${FLOOR.sites}`);
    if (writers.length < FLOOR.writers) out.push(`writers: ${writers.length}, floor ${FLOOR.writers}`);
    return out;
  };

  /**
   * ❗The same check across the seam, which is where it actually bites.
   *
   * A property React writes and the stylesheet never declares is *not* a missing value — it makes
   * every `var()` reading it invalid at computed-value time, which drops the **whole declaration**
   * that contains it. `--base` is read inside the grid rules' `calc()`, so forgetting it would not
   * lose the bar line, it would lose all three weights of rule at once, with no error and CSS that
   * still parses. Exactly the `--head` failure, arriving from the other side.
   */
  test('every custom property set from React is declared in the stylesheet', () => {
    const declared = new Set(declarations().map((d) => d.name));
    const sources = editorSources();
    // The floor first: the only assertion below is a filter being empty, which is also exactly what
    // a scan that read no files, or read them and matched nothing, produces.
    expect(shortfalls(sources), 'the scan covered too little for an empty result to mean anything').toEqual([]);

    const { names } = writtenFromReact(sources);
    // Two canaries beside the counts, because a count can be met by the wrong files. `--steps` is
    // the per-row length `Grid.tsx` writes and `.row` re-derives `--strip` from; `--actor-hue` is
    // written from five different files, so it is the one that goes missing if the scan narrows to
    // whichever file happens to be biggest.
    for (const canary of ['--steps', '--actor-hue']) {
      expect(names, `${canary} is no longer being read — the scan has narrowed`).toContain(canary);
    }

    expect(
      [...names].filter((n) => !declared.has(n)),
      'React writes it, the stylesheet never declares it — every calc() reading it is dropped whole',
    ).toEqual([]);
  });

  /**
   * ❗**The control, in the two shapes the harvest can silently empty.** A directory the files have
   * moved out of, and a directory full of files the `'--name':` regex cannot read — an inline style
   * spelled `{[key]: v}`, or built somewhere that is not a `.tsx`. Both leave the real assertion
   * green, because an empty set has no member the stylesheet fails to declare.
   */
  test('the control: a scan that read nothing is red, not green', () => {
    const declared = new Set(declarations().map((d) => d.name));
    const nothing = writtenFromReact([]);
    expect(
      [...nothing.names].filter((n) => !declared.has(n)),
      'the real assertion is satisfied by a scan that read nothing, which is why the floor exists',
    ).toEqual([]);
    expect(shortfalls([]).map((s) => s.split(':')[0])).toEqual(['files', 'sites', 'writers']);

    // Every file still there, none of them legible to the regex: the listing floor passes and the
    // other two are what catch it.
    const blind = editorSources().map(([f]): [string, string] => [f, 'export const x = <b className="row" />;']);
    expect(blind.length, 'the listing is not full, so this control is testing the wrong half').toBeGreaterThanOrEqual(
      FLOOR.files,
    );
    expect(shortfalls(blind).map((s) => s.split(':')[0])).toEqual(['sites', 'writers']);
  });
});

/**
 * Resolve a custom property to pixels, following `var()` and `calc()`, with `1rem = 16px`.
 *
 * A deliberately small evaluator: `+ - * /`, parentheses, `rem`, `px` and bare numbers is the entire
 * grammar these declarations use. Anything outside it throws rather than guessing, because a
 * silently-wrong number here would be worse than no test.
 */
function resolvePx(name: string, seen: Set<string> = new Set()): number {
  if (seen.has(name)) throw new Error(`${name} is defined in terms of itself`);
  const found = declarations().find((d) => d.name === name);
  if (found === undefined) throw new Error(`${name} is not declared`);
  const flat = found.value.replace(/var\((--[\w-]+)\)/g, (_, ref: string) =>
    String(resolvePx(ref, new Set([...seen, name]))),
  );
  return evaluate(flat.replaceAll('calc(', '(').replace(/([\d.]+)rem/g, (_, n) => String(Number(n) * 16)).replace(/([\d.]+)px/g, '$1'));
}

/**
 * `+ - * /` and parentheses over decimal literals. No identifiers, no functions, no state.
 *
 * ❗**Scanned, not `match`ed.** `src.match(/…/g)` silently *drops* everything it does not recognise,
 * so `30garbage` tokenised to `[30]` and evaluated to a clean, integral, entirely fictional 30 — a
 * guard that reports a pass for input it could not read is worse than no guard. Every character now
 * has to belong to a token or the whole thing throws.
 */
function evaluate(src: string): number {
  const tokens: string[] = [];
  for (let i = 0; i < src.length; ) {
    const rest = src.slice(i);
    const m = /^(?:\s+|([\d.]+)|([()+\-*/]))/.exec(rest);
    if (m === null) throw new Error(`cannot tokenise "${src}" at ${JSON.stringify(rest.slice(0, 12))}`);
    if (m[1] !== undefined || m[2] !== undefined) tokens.push(m[0]);
    i += m[0].length;
  }
  let at = 0;
  const peek = (): string | undefined => tokens[at];
  const sum = (): number => {
    let v = product();
    for (let op = peek(); op === '+' || op === '-'; op = peek()) {
      at++;
      v = op === '+' ? v + product() : v - product();
    }
    return v;
  };
  const product = (): number => {
    let v = atom();
    for (let op = peek(); op === '*' || op === '/'; op = peek()) {
      at++;
      v = op === '*' ? v * atom() : v / atom();
    }
    return v;
  };
  const atom = (): number => {
    const t = tokens[at++];
    if (t === '(') {
      const v = sum();
      if (tokens[at++] !== ')') throw new Error(`unbalanced parentheses in "${src}"`);
      return v;
    }
    if (t === '-') return -atom();
    if (t === undefined || !/^[\d.]+$/.test(t)) throw new Error(`cannot evaluate "${src}"`);
    return Number(t);
  };
  const value = sum();
  if (at !== tokens.length) throw new Error(`trailing tokens in "${src}"`);
  return value;
}

/**
 * ❗**Every length the grid rules are built on has to be a whole pixel, and this has now failed
 * three times in three different places.**
 *
 * A 1px line whose position is fractional is not drawn as a 1px line: the browser antialiases it
 * across two pixels at roughly half intensity each, and how bad that looks depends on the fraction,
 * so it varies from step to step. The failures, in order:
 *
 *  - `--cell: 1.85rem` gave a 33.6px pitch, so the rules drifted .6, .2, .8, .4, .0 across the
 *    pixel grid and the *fifth* one — the exact 50/50 split — was reported as visibly weaker.
 *  - the lines were specified as `x ± 0.5px`, which puts both edges on half-pixels no matter how
 *    good the pitch is.
 *  - `--head-w: 14.8rem` made `--rules-x` 261.8px, shifting the whole overlay by 0.8px and undoing
 *    both of the above.
 *
 * Each was a different file location, each looked like a rounding detail, and each produced the same
 * symptom. So the invariant is asserted on the numbers rather than defended one edit at a time.
 */
/**
 * ❗**Everything below reads the stylesheet as text, so none of it notices a stylesheet that does not
 * parse.** A stray `*` left one docblock's closing delimiter orphaned mid-rule; every scan matched
 * what it was looking for, all 891 tests passed, and the failure appeared only in `vite build`, where
 * lightningcss said `Unexpected token Semicolon`. The app would have shipped with no styles at all.
 * `npm run check` now ends with the build for exactly this reason — the text scans check what the
 * rules *say*, and only a real parser checks that there are rules.
 */
describe('the grid geometry lands on whole pixels', () => {
  test.each(['--cell', '--cell-gap', '--pitch', '--beat', '--bar', '--rules-x', '--strip', '--bar-w'])(
    '%s is an integer number of px',
    (name) => {
      const value = resolvePx(name);
      expect(
        value,
        `${name} is ${value}px — a fractional length smears every 1px rule across two`,
      ).toBe(Math.round(value));
    },
  );
});

/**
 * ❗The whole-pixel test above says nothing about whether the rules exist — delete the overlay and it
 * stays green, because it only reads numbers. This is the part that checks the feature is wired.
 *
 * It is deliberately three narrow claims rather than a rendering test: the element is rendered, the
 * stylesheet has a rule for it, and it is inert to the pointer. That last one is the only line here
 * whose absence is a *catastrophe* rather than a cosmetic loss — the overlay spans every cell in the
 * grid, so without `pointer-events: none` the entire editing surface silently stops taking clicks.
 */
describe('the grid rules are actually wired up', () => {
  const RULES = /\.grid__rules\s*\{([^}]*)\}/.exec(BODY)?.[1] ?? '';

  test('the overlay element is rendered', () => {
    const grid = readFileSync(fileURLToPath(new URL('./Grid.tsx', HERE)), 'utf8');
    expect(grid).toContain('className="grid__rules"');
  });

  test('it is inert to the pointer', () => {
    expect(RULES, '.grid__rules has no rule at all').not.toBe('');
    expect(RULES.replace(/\s+/g, ' ')).toContain('pointer-events: none');
  });

  test('it draws all three weights', () => {
    const weights = [...RULES.matchAll(/var\((--rule-(?:step|beat|bar))\)/g)].map((m) => m[1]!);
    expect(new Set(weights)).toEqual(new Set(['--rule-step', '--rule-beat', '--rule-bar']));
  });
});

/**
 * The declarations of one rule, by selector, with comments already stripped.
 *
 * ❗**The selector has to be a whole selector, not a substring of one** — the same lesson as
 * stripping the comments, one level down. `.shell--zen .row__file` ends in `.row__file {`, so a
 * plain search found the *zen* rule and reported that `.row__file` sets no colour; the legibility
 * test then failed on a rule it had never read. Requiring the match to start a selector (after `{`'s
 * matching `}`, after a `,` in a list, or at the top of the file) is what distinguishes a rule for
 * this element from a rule for this element *inside something else*.
 */
function ruleBody(selector: string): string {
  const at = new RegExp(`(?:^|[},])\\s*${selector.replace(/[.\-]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(
    BODY,
  );
  expect(at, `${selector} has no rule of its own`).not.toBeNull();
  return at![1]!.replace(/\s+/g, ' ');
}

/**
 * ❗**A sticky pane with a see-through background is a bug you cannot see until you scroll.**
 *
 * The head and the roll's degree gutter stay put while the grid scrolls horizontally under them —
 * which is the whole reason a 32-step row is readable, since otherwise every track's name leaves the
 * screen and what is left is identical squares. But stickiness and opacity are two independent
 * declarations, and only the first one is obvious: drop the background and the cells slide *through*
 * the track name, drop the `z-index` and they slide *over* it. Both look perfect at scroll 0, which
 * is where a screenshot is taken.
 *
 * Three claims, no rendering: it sticks, it is opaque, and it out-ranks the cells (`z-index: auto`)
 * and the grid rules (`0`) without reaching the popovers (`10`).
 */
describe('the track head survives a scroll', () => {
  test.each(['.row__head', '.roll__deg'])('%s is sticky, opaque and above the cells', (selector) => {
    const rule = ruleBody(selector);
    expect(rule, `${selector} does not stick`).toContain('position: sticky');
    expect(rule, `${selector} would let the cells scroll through it`).toMatch(
      /background: var\(--panel[\w-]*\)/,
    );
    const z = /z-index: (\d+)/.exec(rule);
    expect(z, `${selector} has no z-index — the cells paint over it`).not.toBeNull();
    expect(Number(z![1]), `${selector} sits outside cells…popovers`).toBeGreaterThan(0);
    expect(Number(z![1])).toBeLessThan(10);
  });
});

/**
 * ❗**The head is a fixed column and its contents are not, which is how the octave chip ended up half
 * hidden behind step 1.**
 *
 * `--head-w` is one number that four other things measure from, so it is easy to add a control to
 * the head and change nothing else — and the overflow lands on the *music*, not on the head. Line 1
 * is the checkable half: every control on it declares a fixed width, so their sum plus the flex gaps
 * is a number this can compare. Line 2's chips are content-sized and cannot be asserted statically;
 * they are the reason for the slack this test leaves.
 */
describe('the track head fits its column', () => {
  test('line 1 is narrower than --head-w', () => {
    const width = (selector: string): number => {
      const found = /(?:^| )(?:min-)?width: ([\d.]+)rem/.exec(ruleBody(selector));
      expect(found, `${selector} has no fixed width — the head column cannot be budgeted`).not.toBeNull();
      return Number(found![1]) * 16;
    };
    // A pitched row's head: grip, mute, voice, roll toggle, octave, and the gaps between them.
    const controls = ['.row__grip', '.row__mute', '.pick--voice', '.row__roll', '.pick--oct'].map(width);
    const gap = Number(/gap: ([\d.]+)rem/.exec(ruleBody('.row__id'))![1]) * 16;
    const needed = controls.reduce((a, b) => a + b, 0) + gap * (controls.length - 1);
    const have = resolvePx('--head-w');
    expect(needed, `the head's own controls are ${needed}px wide in a ${have}px column`).toBeLessThanOrEqual(have);
  });
});

/**
 * ❗**A control whose label changes with its own state must not change size with it.**
 *
 * The play button read `▶ start`, then `■ stop`, then `loading samples…` — three widths on one
 * button, at the head of a flex row, so every press shoved the tempo, the key and the add buttons
 * sideways and back, twice per play/stop cycle. It is the same failure `.chip--more` has a
 * `min-width` for, and the same one `.pick--voice` is a fixed 8rem for: nothing in this editor may
 * resize because of what it currently says.
 *
 * Two halves, and each is useless alone — a fixed box around a growing label clips it, and a
 * one-glyph label in an elastic box still moves. So both are asserted, on opposite sides of the seam.
 */
describe('pressing play does not move the transport', () => {
  test('the button is a fixed square that cannot flex', () => {
    const rule = ruleBody('.btn--play');
    expect(rule, 'no fixed width — the label decides the size again').toMatch(
      /(?:^| )width: [\d.]+rem/,
    );
    expect(rule, 'no fixed height').toMatch(/(?:^| )height: [\d.]+rem/);
    expect(rule, 'a flex item that may grow or shrink is not a fixed width').toContain('flex: none');
  });

  test('each state is a single glyph, so the words have to be in the title', () => {
    const app = readFileSync(fileURLToPath(new URL('./Editor.tsx', HERE)), 'utf8');
    const at = /PLAY_GLYPH = \{([^}]*)\}/.exec(app);
    expect(at, 'Editor.tsx has no PLAY_GLYPH — the states are spelled inline and unguarded').not.toBeNull();
    const glyphs = [...at![1]!.matchAll(/'([^']*)'/g)].map((m) => m[1]!);
    expect(glyphs.length, 'expected the three states').toBe(3);
    // By code point, not by `.length`: a two-unit surrogate pair is still one glyph, and a word is
    // not. What is being ruled out is a *label*.
    const wide = glyphs.filter((g) => [...g].length !== 1);
    expect(wide, 'a play button state wide enough to move everything after it').toEqual([]);
  });
});

/**
 * ❗**Zen hides chrome. The two things it must not do are move the music and hide its own way out.**
 *
 * Both are the kind of mistake that is one line away at all times. Redeclaring `--head-w` under
 * `.shell--zen` is *tempting* — the head is a line shorter with the numbers gone — and it would put
 * step 1 at a different x, so a toggle about attention would make the whole grid jump sideways. It
 * would also silently defeat two tests above, which resolve the first declaration they find.
 *
 * And a mode is a trap if its switch is part of what it hides. Nothing catches that but looking,
 * once, in the mode — which is exactly the check nobody repeats after the next rule is added here.
 */
/**
 * ❗**The pending counter's 400 ms delay is a scheduling device, and the reduced-motion block eats
 * scheduling devices.** A command round-trips in about a millisecond, so without the delay the box
 * flashes on every click — reported, and fixed with `transition: visibility 0s 400ms`. But
 * `@media (prefers-reduced-motion: reduce)` sets `transition: none !important` on `*`, because "no
 * transitions" is written in terms of the mechanism rather than the effect. Nothing here moves or
 * fades; deleting the override brings the flicker back **only for people who asked for less motion**,
 * which is a regression nobody testing on this machine would ever see.
 */
describe('the delay that stops the pending counter flashing', () => {
  /** Rules inside the reduced-motion block, which is the only `@media` in the file. */
  const BLOCK = /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\n\}/.exec(BODY)?.[0] ?? '';
  const REDUCED = BLOCK;
  /**
   * ❗**The rest of the file, with that block cut out — and the first version of this test did not
   * do it.** The `@media` block is near the top of `loop.css` and the real rules are ~3 000 lines
   * below, so an `exec` over the whole body finds the *override* first: `delayOf(BODY, …)` was
   * reading the reduced-motion rule, and the test comparing the two was comparing it with itself. It
   * passed for every possible implementation. Found by running the control, which is the argument
   * for running them.
   */
  const MAIN = BODY.replace(BLOCK, '');

  const delayOf = (css: string, selector: string): string | null => {
    const rule = new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`).exec(css);
    return rule === null ? null : (/transition:\s*visibility\s+0s\s+([\d.]+m?s)/.exec(rule[1]!)?.[1] ?? null);
  };

  test('the block was found at all', () => {
    // Its own control: every assertion below is vacuous if this regex stops matching.
    expect(REDUCED, 'the reduced-motion block is no longer recognisable').toContain('animation: none');
  });

  test('the busy state waits before it draws', () => {
    expect(delayOf(MAIN, '.room__pending--busy'), 'no delay — the counter draws on every click').not.toBeNull();
  });

  test('and it still waits under reduced motion', () => {
    // Equal, not merely present: an override that restored the transition without its delay would
    // pass a "is there a transition" check and reintroduce exactly the reported behaviour.
    expect(delayOf(REDUCED, '.room__pending--busy')).toBe(delayOf(MAIN, '.room__pending--busy'));
  });

  test('leaving the busy state is not delayed, in either cascade', () => {
    // The way out has to be immediate or the count outlives the commands it is counting. A
    // transition's timing comes from the state being *entered*, so this is a different declaration
    // from the one above and can be got wrong on its own.
    for (const [where, css] of [['normally', MAIN], ['under reduced motion', REDUCED]] as const) {
      const rule = /\.room__pending\s*\{([^}]*)\}/.exec(css);
      expect(rule, `no base .room__pending rule ${where}`).not.toBeNull();
      expect(rule![1], `the counter lingers ${where}`).toMatch(/transition:\s*visibility\s+0s\s*(!important)?\s*;/);
    }
  });
});

describe('zen hides chrome without moving the music', () => {
  const ZEN = [...BODY.matchAll(/(\.shell--zen[^{]*)\{([^}]*)\}/g)].map((m) => ({
    selector: m[1]!.replace(/\s+/g, ' ').trim(),
    body: m[2]!.replace(/\s+/g, ' '),
  }));

  test('there is a zen mode at all', () => {
    expect(ZEN.length, 'no .shell--zen rules — the class is applied and styles nothing').toBeGreaterThan(0);
    const app = readFileSync(fileURLToPath(new URL('./Editor.tsx', HERE)), 'utf8');
    expect(app, 'nothing ever applies the class').toContain('shell--zen');
  });

  test('no zen rule redeclares a length the grid geometry is built from', () => {
    const geometry = ['--head-w', '--head-gap', '--cell', '--cell-gap', '--row-pad', '--strip', '--pitch'];
    const bad = ZEN.flatMap((r) => geometry.filter((n) => r.body.includes(`${n}:`)).map((n) => `${r.selector} sets ${n}`));
    expect(bad, 'zen would move step 1 — the grid jumps sideways on the toggle').toEqual([]);
  });

  /**
   * ❗**A panel is not chrome, and an unqualified zen selector cannot tell the difference.**
   *
   * `.shell--zen .add__b` was written for the transport's `+ drum`/`+ pitched`. Popovers render
   * inside the shell like everything else, so it also hid the sound browser's own add buttons and
   * the library's `create` — a panel opened deliberately, in zen, missing the controls it exists to
   * offer. Zen is about what stands around the grid; nothing inside a panel you opened on purpose
   * is that.
   *
   * The check is **qualification, not the class name**: a zen rule may hide `.add__b` provided it
   * says *where* (`.shell--zen .transport .add__b`). Two parts and a class a panel renders is a rule
   * that cannot have been thinking about the panel.
   */
  test('no zen rule hides a control that a panel renders, unless it says where', () => {
    const panels = ['SoundMenu.tsx', 'Library.tsx', 'menus.tsx', 'Info.tsx']
      .map((f) => readFileSync(fileURLToPath(new URL(`./${f}`, HERE)), 'utf8'))
      .join('\n');
    const bad = ZEN.filter((r) => /display: none/.test(r.body))
      .flatMap((r) => r.selector.split(',').map((s) => s.trim()))
      .filter((s) => {
        const parts = s.split(/\s+/).filter(Boolean);
        const terminal = parts.at(-1)!;
        if (!terminal.startsWith('.')) return false;
        return parts.length < 3 && new RegExp(`\\b${terminal.slice(1)}\\b`).test(panels);
      });
    expect(bad, 'zen reaches into a popover and blanks part of it').toEqual([]);
  });

  test('it does not hide the transport, ▶, or the switch that leaves it', () => {
    const hidden = ZEN.filter((r) => /display: none/.test(r.body)).flatMap((r) =>
      r.selector.split(',').map((s) => s.trim()),
    );
    const trapped = hidden.filter((s) => /(\.transport|\.btn--play|\.toggle)$/.test(s));
    expect(trapped, 'zen hides its own way out — the mode cannot be left').toEqual([]);
  });

  /**
   * ❗**A door, not just the way out — and this is the second attempt at saying so.**
   *
   * Zen hides `.row__stats`, which is the three readouts *and* the `⋯` that opens the track panel:
   * span, nudge, speed, filter, reverse, clear, delete. On a **pitched** track that costs
   * nothing, because its octave chip is a second door in a different container — so the one kind of
   * track a melody mode gets tried on looked fine, and a drum track had no way in at all.
   *
   * The first guard for it was a deny-list naming `.row__stats`, which fixed the case and not the
   * class: `.row__gear` now carries the route instead, so hiding `.row__stats` became correct again
   * and the deny-list would have blocked the right answer. What has to be true is a *pairing* — if
   * zen hides the chips, something else must be visible in zen and must open the same panel — and
   * that is what this checks, in the stylesheet and in the markup, because either half alone is a
   * control that is drawn and does nothing, or a handler nobody can reach.
   */
  test('hiding a track’s numbers hands the panel to something else', () => {
    const hidden = ZEN.filter((r) => /display: none/.test(r.body)).flatMap((r) =>
      r.selector.split(',').map((s) => s.trim()),
    );
    /**
     * 🛑 **This was `if (…) return;`, which is seven assertions that switch themselves off.** The
     * premise — zen hides `.row__stats` — is true today and is the *reason* the test exists, so a
     * whitespace change in that rule, or a rename of the class, would have turned the whole test
     * into a silent no-op reported as a pass. A precondition a guard depends on is a thing to
     * assert, not to branch on: if the chips ever stop being hidden this should go red and be
     * deleted deliberately, by somebody reading the paragraph above.
     */
    expect(
      hidden.some((s) => /\.row__stats$/.test(s)),
      'zen no longer hides .row__stats — the pairing below is about a state that has gone',
    ).toBe(true);

    const shown = ZEN.find((r) => /\.row__gear$/.test(r.selector));
    expect(shown, 'zen hides the chips and nothing takes over the panel').toBeDefined();
    expect(shown!.body, '.row__gear is handed the route and then not drawn').not.toMatch(
      /display: none/,
    );
    expect(ruleBody('.row__gear'), 'the gear is drawn outside zen too — two doors, one head').toContain(
      'display: none',
    );

    const grid = readFileSync(fileURLToPath(new URL('./Grid.tsx', HERE)), 'utf8');
    // Lazy, so it stops at this button's own close — the window only has to be wide enough for the
    // longest the element can get, and buttons do not nest.
    const gear = /className="row__gear"[\s\S]{0,1400}?<\/button>/.exec(grid);
    expect(gear, 'nothing in the grid renders a .row__gear').not.toBeNull();
    expect(gear![0], 'the gear does not open the track panel').toMatch(/onOpen\(\{\s*kind:\s*'row'/);
    // Not inside a `row.pitched &&` branch — a route only drum tracks lack is the bug itself.
    expect(
      grid.slice(Math.max(0, gear!.index - 600), gear!.index),
      'the gear is behind a pitched-only branch, which is the asymmetry it exists to fix',
    ).not.toMatch(/row\.pitched && \($/);

    // Both codepoints. U+FE0E is invisible in the source and is what keeps the gear from rendering
    // as a colour emoji, so a paste that drops it leaves a glyph that still renders and is wrong.
    expect(gear![0], 'the gear glyph lost its text-presentation selector').toContain('⚙︎');
  });
});

/**
 * Relative luminance of a `#rrggbb`, per WCAG — the only ordering that matches what an eye does.
 *
 * ❗It **throws** on anything that is not six hex digits, rather than returning `NaN`. The comparison
 * below is `<=`, and every comparison against `NaN` is false, so a rule respelled as a perfectly
 * valid `rgb(…)` — which the stylesheet's own classifier accepts — would have made the ordering test
 * pass by being unreadable. A guard must fail loudly on input it cannot judge, never quietly.
 */
function luminance(colour: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(colour)) {
    throw new Error(`luminance() understands #rrggbb only, got "${colour}" — widen it or respell the value`);
  }
  const ch = (at: number): number => {
    const v = Number.parseInt(colour.slice(at, at + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
}

/**
 * ❗**A readout drawn faintly enough is not "subtle", it is absent — and it gets reported as the
 * control being missing.**
 *
 * The track's length, hits and gain chips shipped as 8.8px of `--ink-faint` (2.92:1 against the
 * panel) inside a `--line` border (1.27:1), and came back as "there used to be controls for setting
 * steps — they're now missing". They were rendering. Every test was green, because nothing here can
 * see a pixel and legibility is not a layout property.
 *
 * So it is asserted where it can be: on the tokens. These four are the readouts that are the **only
 * place a fact appears** — no other surface says how long a row is, how many steps sound, how loud
 * it is, or which file a drum key resolves to. That is the line: an annotation beside a big control
 * may be faint (`.pop__label` is, deliberately — the word "gain" next to a slider), a sole carrier
 * may not. 3:1 is WCAG's floor for large text and for anything non-textual; these are small, so it is
 * a floor and not a target.
 */
describe('a readout that is the only copy of a fact is legible', () => {
  const colourOf = (selector: string): string => {
    const found = /(?:^| )color: var\((--[\w-]+)\)/.exec(ruleBody(selector));
    expect(found, `${selector} sets no colour of its own — it inherits, and this cannot judge it`).not.toBeNull();
    const token = declarations().find((d) => d.name === found![1]!);
    expect(token, `${found![1]} is not declared`).toBeDefined();
    return token!.value;
  };
  const ratio = (a: string, b: string): number => {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
    return (x + 0.05) / (y + 0.05);
  };

  /** What all four of these sit on: the chips' own `--panel-lift`, and the row's `--panel` behind
   *  `.row__file`. Judged against the lighter of the two is the wrong way round, so take the worse
   *  case — whichever ground gives the smaller ratio. */
  const grounds = ['--panel', '--panel-lift'].map((n) => {
    const found = declarations().find((d) => d.name === n);
    expect(found, `${n} is not declared`).toBeDefined();
    return found!.value;
  });

  test.each(['.chip__k', '.chip__v', '.chip--more', '.row__file'])(
    '%s reaches 3:1 against the panel it sits on',
    (selector) => {
      const ink = colourOf(selector);
      const got = Math.min(...grounds.map((g) => ratio(ink, g)));
      expect(
        Number(got.toFixed(2)),
        `${selector} is ${got.toFixed(2)}:1 — at this size that reads as texture, not as a value`,
      ).toBeGreaterThanOrEqual(3);
    },
  );
});

/**
 * ❗The grid rules have to out-rank the borders they sit between, and the first version did not.
 *
 * A rule is painted in the 0.25rem gap between two cells, and both of those cells carry a 1px
 * `--line` border — so the gap already contains two bright edges. `--rule-step` started at `#21261e`,
 * *darker* than `--line`, which is not "subtle", it is invisible: there is no viewing condition
 * under which a dim line between two brighter ones reads as a line. It went unnoticed in the compact
 * row, where a cell is 41px tall, and was reported immediately in the piano roll, where a lane is 17
 * and the borders are most of the gap.
 *
 * The ordering below is the whole design of the feature — three weights only exist if they are three
 * — and it is the kind of thing a palette tweak silently flattens.
 */
describe('the grid rules are a hierarchy', () => {
  test('each weight is brighter than the cell border it sits between, and than the one below it', () => {
    const value = (name: string): string => {
      const found = declarations().find((d) => d.name === name);
      expect(found, `${name} is not declared`).toBeDefined();
      return found!.value;
    };
    const ladder = ['--line', '--rule-step', '--rule-beat', '--rule-bar'].map((n) => ({
      name: n,
      lum: luminance(value(n)),
    }));
    const wrong = ladder
      .slice(1)
      .filter((r, i) => r.lum <= ladder[i]!.lum)
      .map((r) => `${r.name} is no brighter than ${ladder[ladder.indexOf(r) - 1]!.name}`);
    expect(wrong, 'a grid rule dimmer than what it sits between cannot be seen').toEqual([]);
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

/**
 * ❗**A class the stylesheet has never heard of is a control drawn with no styling at all, and
 * nothing anywhere says so.** It renders — as a bare `<button>`, browser default, wrong size, wrong
 * colour, usually still clickable — which is the same shape as every other failure this file exists
 * for: a rule that is missing rather than wrong.
 *
 * Three ways to arrive at one, all of them one keystroke: a typo (`pop__acts` vs `pop__act`), a
 * rename that touched the markup and not the stylesheet, and a new control whose CSS was going to be
 * written next. The last is the common one, and it is invisible in review because the *diff* looks
 * complete.
 *
 * Deliberately weak on purpose: it asks only whether the name appears in a selector *somewhere*, not
 * whether the rule is any good. A stronger claim would need a rendering engine; this one needs
 * nothing and catches the whole class of "I forgot the CSS".
 */
describe('every class in the markup exists in the stylesheet', () => {
  /**
   * The text of every `className=` value, however it is spelled.
   *
   * ❗**Balanced, and the regex version was blind to the biggest className in the editor.** Pass 1
   * used to be `className=(?:"…"|\{`([^`]*)`\})`, and `[^`]*` cannot cross a backtick — so any
   * template carrying a **nested** template silently did not match *at all*: not reported, not
   * counted, just absent. `.row`'s className ends in `` ${mark === null ? '' : `row--drop-${mark}`} ``,
   * so the guard shipped without ever reading `row--muted`, `row--pitched`, `row--panel`,
   * `row--silent`, `row--shadowed` — or the three classes the commit before it had just added. The
   * array form (`className={[…].join(' ')}`) was invisible for the same reason.
   *
   * A guard that skips an attribute *and says nothing* is worse than one that reports a false
   * positive, because the pass is indistinguishable from coverage.
   */
  /** Past the string starting at `i`. A template's `${…}` holes are skipped as code, not as text. */
  function skipString(src: string, i: number): number {
    const quote = src[i]!;
    for (i++; i < src.length; i++) {
      const c = src[i];
      if (c === '\\') i++;
      else if (c === quote) return i + 1;
      else if (quote === '`' && c === '$' && src[i + 1] === '{') i = skipCode(src, i + 2) - 1;
    }
    return i;
  }

  /** Past the `}` that closes the code region starting at `i`. Recurses through strings and braces. */
  function skipCode(src: string, i: number): number {
    for (; i < src.length; i++) {
      const c = src[i]!;
      if (c === "'" || c === '"' || c === '`') i = skipString(src, i) - 1;
      else if (c === '{') i = skipCode(src, i + 1) - 1;
      else if (c === '}') return i + 1;
    }
    return i;
  }

  /** The text of every `className=` value, whatever its spelling. */
  function classNameValues(src: string): string[] {
    const out: string[] = [];
    for (const at of [...src.matchAll(/className=/g)]) {
      const i = at.index + at[0].length;
      if (src[i] === '"' || src[i] === "'") out.push(src.slice(i, skipString(src, i)));
      else if (src[i] === '{') out.push(src.slice(i, skipCode(src, i + 1)));
    }
    return out;
  }

  /**
   * The class names one value contributes.
   *
   * Two idioms, and they need opposite rules. A **template** carries its classes as static text and
   * its holes are conditionals, so only the text and the two arms of a ternary count — taking every
   * literal would collect `song` out of `${transport === 'song' ? 'seg__b--on' : ''}`, which is the
   * value being *compared*. An **array** (`{['strip__b', sel ? 'x' : '', …]}`) carries them as plain
   * literals, so there every literal counts.
   *
   * A name built by interpolation (`` `row--drop-${mark}` ``) is resolvable from nothing here, so it
   * is skipped with the hole around it. Those are asserted where the *vocabulary* lives — see
   * `reorder.test.ts`, which owns the `above|below` that completes this one.
   */
  function classesIn(value: string): string[] {
    const out: string[] = [];
    for (const arm of value.matchAll(/\?\s*'([^']*)'\s*:\s*'([^']*)'/g)) out.push(arm[1]!, arm[2]!);
    if (value.startsWith('"') || value.startsWith("'")) {
      out.push(value.slice(1, -1));
    } else if (/^\{\s*\[/.test(value)) {
      for (const lit of value.matchAll(/'([^']*)'/g)) out.push(lit[1]!);
    } else {
      // Every template's static text, at the top level of the expression only.
      for (let i = 0; i < value.length; i++) {
        if (value[i] !== '`') {
          if (value[i] === "'" || value[i] === '"') i = skipString(value, i) - 1;
          continue;
        }
        // ❗Accumulated, not pushed per character — `out` is joined on spaces at the end, so pushing
        // one character at a time turned `row--muted` into twenty-three single letters and reported
        // the alphabet as unstyled classes.
        let text = '';
        for (i++; i < value.length && value[i] !== '`'; i++) {
          if (value[i] === '\\') i++;
          else if (value[i] === '$' && value[i + 1] === '{') {
            out.push(text);
            text = '';
            i = skipCode(value, i + 2) - 1;
          } else text += value[i];
        }
        out.push(text);
      }
    }
    return out
      .join(' ')
      .split(/\s+/)
      .filter((c) => /^[\w-]+$/.test(c));
  }

  test('no element carries a class nothing styles', () => {
    const styled = new Set([...BODY.matchAll(/\.([\w-]+)/g)].map((m) => m[1]!));
    const used = new Set<string>();
    for (const f of readdirSync(fileURLToPath(HERE)).filter((x) => x.endsWith('.tsx'))) {
      const src = readFileSync(fileURLToPath(new URL(f, HERE)), 'utf8');
      for (const value of classNameValues(src)) for (const c of classesIn(value)) used.add(c);
    }

    expect(
      [...used].filter((c) => !styled.has(c)).sort(),
      'the markup names a class the stylesheet does not — the control renders unstyled',
    ).toEqual([]);

    /**
     * ❗**The canary for the bug this was rewritten for**, and it is a class rather than a count.
     * `row--muted` is carried *only* by `.row`'s className — the one whose template contains a
     * nested template, which the regex version could not match and therefore skipped in silence. If
     * this name stops being seen, the scan has quietly stopped reading the biggest attribute in the
     * editor again, and every assertion above it will still pass.
     */
    expect(used, 'the scan is not reading .row — nested templates are being skipped again').toContain(
      'row--muted',
    );
  });
});

describe('a declined control looks declined', () => {
  test('every class that can be disabled has a disabled style', () => {
    const styled = new Set([...BODY.matchAll(/\.([\w-]+):disabled/g)].map((m) => m[1]!));
    const harvest = readdirSync(fileURLToPath(HERE))
      .filter((f) => f.endsWith('.tsx'))
      .flatMap((f) => disabledControls(readFileSync(fileURLToPath(new URL(f, HERE)), 'utf8')));
    /**
     * ❗**What it looked at, and not only what it failed to find.** The only assertion below is
     * `naked` being empty, which is also what an empty harvest looks like — a moved directory, a
     * renamed attribute, or `disabledControls`' own `className` regex quietly failing to read a
     * nested template (which is a defect this file has already had, two describes up). Both halves
     * are floored: the controls found, and the `:disabled` rules they are checked against.
     */
    expect(harvest.length, 'no disabled control was found in the whole editor').toBeGreaterThan(20);
    expect(styled.size, 'the stylesheet has no :disabled rules, so every control below "matches"').toBeGreaterThan(10);
    const naked = harvest
      // Any one of an element's classes carrying the rule is enough — `btn btn--primary` is styled
      // by the modifier, `hits__b hits__b--sel` by the base.
      .filter((classes) => !classes.some((c) => styled.has(c)))
      .map((classes) => classes.join(' '));

    expect(
      [...new Set(naked)],
      'a control that can be disabled but is drawn identically either way',
    ).toEqual([]);
  });

  /**
   * ❗**Disabled and absent are two different claims, and the rule that picks between them is the
   * TYPE.** Asked as "why are those settings visible but disabled and the sweep settings hidden?",
   * which is a fair question about what looked like two habits. It is one:
   *
   * - A field of `Track` — `resonance`, `lpenv`, `lpattack` — always holds a value. With no cutoff
   *   `rowChain` declines to emit it and the value survives, so the control is **disabled**: it says
   *   "yours, kept, doing nothing", and that is what makes the decline visible at all.
   * - A field of `Sweep` — `shape`, `range`, `rate` — exists only while `Track.lpf` *is* a `Sweep`.
   *   When it is not, there is no value to show, so the control is **absent**. Drawing it disabled
   *   would mean greying out `DEFAULT_SWEEP`'s numbers: a control displaying something the document
   *   does not contain.
   *
   * Both directions are a real regression and neither would fail anything else. Hiding the three
   * `Track` fields is how the chord buttons declined invisibly. Showing the `Sweep` fields always is
   * a panel inventing state. The scan is the cheap half — it cannot see *why* a control is absent,
   * so it only pins that the three that must be greyed are rendered unconditionally and carry
   * `disabled`, which is precisely the property a tidy-up would remove.
   */
  test('a control the row always holds is greyed, never hidden', () => {
    const src = readFileSync(fileURLToPath(new URL('menus.tsx', HERE)), 'utf8')
      // Comments name these controls repeatedly, including the docblock stating this very rule.
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    for (const field of ['resonance', 'envelope', 'attack']) {
      const at = src.indexOf(`label="${field}"`);
      expect(at, `the panel no longer renders a "${field}" field`).toBeGreaterThan(-1);
      // Its control must take a `disabled` prop: the decline has to be drawn, not achieved by the
      // field vanishing. Bounded to this field's own JSX by the start of the next `<Field`.
      const next = src.indexOf('<Field', at);
      const block = src.slice(at, next < 0 ? src.length : next);
      expect(block, `"${field}" is rendered with no disabled state`).toMatch(/disabled=\{/);
      expect(block, `"${field}" declines with no reason on it`).toMatch(/title=\{/);
    }
  });
});

/**
 * ❗**Two modifiers of one class disagreeing about one property, resolved by source order.**
 *
 * `About` and `how it works` ask for `page` *and* `wide`. `.modal--wide { width: 64rem }` is declared
 * below `.modal--page`, so at equal specificity it won, and a full-bleed page rendered as a 64rem
 * strip of borderless full-height panel with the editor showing down both sides. Reported as "broken
 * css" — which it was, and nothing about either rule looks wrong on its own.
 *
 * The fix is `.modal.modal--page`, and this is the guard: the page rules must out-specify the width
 * they are overriding, not merely follow it. Source order is the one thing about a stylesheet nobody
 * reads.
 */
describe('a full-bleed page beats the width it overrides', () => {
  const pageRules = [...BODY.matchAll(/(^|\})\s*([^{}]*\.modal--page[^{}]*)\{/gm)].map((m) => m[2]!.trim());

  test('there are page rules to check, and they were found', () => {
    // Asserts what was scanned. A selector rename would otherwise empty this list and pass.
    expect(pageRules.length, 'no .modal--page rules in the stylesheet at all').toBeGreaterThan(2);
  });

  test('none of them sets a property on a bare .modal--page', () => {
    // `.modal__scrim--page` is a different class and is allowed; what must not appear is
    // `.modal--page` qualifying `.modal` with the same one-class weight `.modal--wide` has.
    const bare = pageRules.filter((s) => /(^|[\s,>])\.modal--page\b/.test(s));
    expect(bare, 'a one-class .modal--page rule loses to .modal--wide, which is declared later').toEqual([]);
  });

  test('and the width override is actually present', () => {
    expect(pageRules.some((s) => s.includes('.modal.modal--page'))).toBe(true);
    const doubled = /\.modal\.modal--page\s*\{([^}]*)\}/.exec(BODY);
    expect(doubled, 'the doubled-class block is gone').not.toBeNull();
    expect(doubled![1], 'the whole point is beating width: 64rem').toMatch(/max-width:\s*none/);
  });
});

/**
 * 🛑 **The type ladder, and the reason it needs a guard rather than a docblock.**
 *
 * Before this existed the stylesheet carried fourteen font sizes between `0.7rem` and `1.15rem` —
 * thirteen rungs across a 0.45rem range, plus a stray `11px`. Not one of them was wrong on its own;
 * each was a local decision that looked fine in the rule it was written in, and the sum was a page
 * where two labels meant to match differed by 0.02rem. That is invisible in review and cumulative on
 * screen, which makes it exactly the shape of defect a test catches and a reader does not.
 *
 * ❗**A ladder is only a ladder while nothing steps between the rungs.** The failure this prevents is
 * not "somebody used the wrong token" — it is the next `font-size: 0.86rem` written in good faith
 * because the token nearest to hand was a shade off. Once one lands the ladder is decorative again.
 */
describe('every type size is on the ladder', () => {
  // `--t-2xl` was the top rung and is gone: its one user was `.modal__brand`, the second wordmark
  // About and How drew under the header's own. A rung nothing is set in is not a rung.
  const RUNGS = ['--t-2xs', '--t-xs', '--t-sm', '--t-md', '--t-lg', '--t-xl'];

  /**
   * ❗Sizes as *used*, not as declared: the `font:` shorthand carries one and `font-size` carries
   * one, and scanning only the longhand would have missed twenty-six of the thirty-three.
   * `/1.5`-style line heights are stripped first — a line height is a ratio, not a rung.
   */
  const sizes = [
    ...[...BODY.matchAll(/font-size:\s*([^;}]+)/g)].map((m) => m[1]!.trim()),
    ...[...BODY.matchAll(/(?:^|[;{])\s*font:\s*([^;}]+)/g)].map((m) =>
      (/(?:^|\s)((?:var\(--[\w-]+\)|[\d.]+(?:rem|px|em))(?:\/[\d.]+)?)\s/.exec(`${m[1]!.trim()} `)?.[1] ?? '')
        .replace(/\/[\d.]+$/, ''),
    ),
  ].filter((s) => s !== '');

  test('there are sizes to check, and the shorthand ones were found', () => {
    // The control. A `font:` shorthand whose size this regex cannot see reads as a clean file, which
    // is the same green as a compliant one — so the count is asserted, not just the violations.
    expect(sizes.length, 'the scan found almost nothing, so it is not scanning').toBeGreaterThan(60);
    const shorthand = [...BODY.matchAll(/(?:^|[;{])\s*font:\s/g)].length;
    expect(shorthand, 'no `font:` shorthands found — the second half of the scan is dead').toBeGreaterThan(20);
  });

  test('no size is a literal, with `body` the one documented exception', () => {
    const literal = sizes.filter((s) => !s.startsWith('var('));
    // `body` sets the root at `15px` on purpose: every rung is a `rem`, so this is the rung's own
    // unit and cannot itself be one. It is the only literal allowed, and naming it here means a
    // second one has to be argued for rather than merged.
    expect(literal, 'a font size that is not on the ladder — pick the nearer rung').toEqual(['15px']);
  });

  test('every size that is a token is a rung, not some other custom property', () => {
    const named = sizes.filter((s) => s.startsWith('var(')).map((s) => /var\((--[\w-]+)/.exec(s)![1]!);
    expect(named.length).toBeGreaterThan(60);
    expect([...new Set(named)].filter((n) => !RUNGS.includes(n)), 'not a rung of the ladder').toEqual([]);
  });

  test('and the rungs are far enough apart to be seen', () => {
    // A ladder whose steps differ by 2% is the disorder it replaced with tokens on it. Each rung is
    // at least 10% above the last, which is the smallest gap that reads as deliberate.
    const px = RUNGS.map((n) => resolvePx(n));
    for (let i = 1; i < px.length; i++) {
      expect(px[i]! / px[i - 1]!, `${RUNGS[i]} is not a visible step above ${RUNGS[i - 1]}`).toBeGreaterThan(1.1);
    }
  });
});

/**
 * A row's step column is the row's own length, and the mechanism is easy to delete by accident.
 *
 * ❗**A custom property inherits its *computed* value.** `--strip` is declared on `.grid` as
 * `calc(var(--steps) * …)`, so the `var(--steps)` inside it resolves **there**, once, against the
 * longest row — and a descendant setting `--steps` inherits the number `.grid` already arrived at.
 * `Grid.tsx` writes `--steps` per row precisely so a short track stops where its cells stop, and
 * that only works because `.row` **re-declares** `--strip` from its own `--steps`.
 *
 * Delete that one declaration and nothing breaks loudly: the inline style is still written, the
 * property is still inherited, every test still passes, and the grid quietly goes back to drawing
 * eight-step tracks across thirty-two columns of beat rules — which is the defect this replaced,
 * reported as *"grid cells where the track has looped, they look like they're empty, when they in
 * fact don't exist"*.
 */
describe('a row draws its own length', () => {
  const block = (sel: string): string => {
    const i = BODY.indexOf(`\n${sel} {`);
    expect(i, `no \`${sel}\` rule in loop.css at all — this guard is scanning nothing`).toBeGreaterThan(-1);
    return BODY.slice(i, BODY.indexOf('\n}', i));
  };

  test('`.grid` declares the full strip, and `.row` re-derives its own', () => {
    // The control first: both halves have to be present for the assertion below to mean anything.
    expect(block('.grid'), '`.grid` no longer declares `--strip`').toContain('--strip:');
    expect(
      block('.row'),
      '`.row` does not re-declare `--strip`, so the per-row `--steps` written by `Grid.tsx` is inherited-over and does nothing',
    ).toContain('--strip: calc(var(--steps)');
  });

  test('the row that writes `--steps` is the row that redraws itself', () => {
    const tsx = readFileSync(fileURLToPath(new URL('./Grid.tsx', import.meta.url)), 'utf8');
    expect(
      tsx,
      '`Grid.tsx` no longer sets `--steps` per row — the CSS above is then deriving every row from the grid’s value',
    ).toContain("'--steps': String(row.cells.length)");
  });
});

/**
 * ❗**The song panel opened behind the room strip**, from the pen that now sits beside the song's
 * name. Nothing was mis-set: `.pop` was `11`, chosen against a grid whose top rung is 3, and the
 * chrome was `20`–`22`, each of those chosen against the one neighbour that prompted it. The two
 * groups had never been compared, and did not need to be while every control that opened a popover
 * lived below the header — the panel dropped away from the chrome, so the bug was latent for as
 * long as there was no trigger in the header.
 *
 * That is the failure this file exists for: nothing errors, the panel is correct, and it is simply
 * underneath. The fix is a named ladder (`--z-chrome`/`--z-pop`/`--z-modal`/`--z-error`), and this
 * is what keeps the next number from being chosen against one neighbour again.
 */
describe('the stacking rungs are a ladder', () => {
  const rungs = new Map(
    declarations()
      .filter((d) => d.name.startsWith('--z-'))
      .map((d) => [d.name, Number(d.value)] as const),
  );

  test('the rungs are declared, and every one is a number', () => {
    expect([...rungs.keys()].sort()).toEqual(['--z-chrome', '--z-error', '--z-modal', '--z-page', '--z-pop']);
    for (const [name, value] of rungs) {
      expect(Number.isFinite(value), `${name} is not a number`).toBe(true);
    }
  });

  test('chrome is under popovers, popovers under modals, modals under what went wrong', () => {
    const order = ['--z-page', '--z-chrome', '--z-pop', '--z-modal', '--z-error'];
    const values = order.map((n) => rungs.get(n)!);
    expect(values, order.join(' < ')).toEqual([...values].sort((a, b) => a - b));
    // Equal rungs are not an ordering — two surfaces on one number are resolved by source order,
    // which is the one thing about a stylesheet nobody reads.
    expect(new Set(values).size, 'two rungs share a number').toBe(order.length);
  });

  /**
   * The gaps are ten so a rule may sit one above its own rung — `.top__bar` over `.roombar`, `.pop`
   * over `.pop__scrim` — without quietly entering the rung above.
   */
  test('a rule offset from its rung does not reach the next one', () => {
    const sorted = [...rungs.entries()].sort((a, b) => a[1] - b[1]);
    const offsets = [...BODY.matchAll(/z-index:\s*calc\(var\((--z-[\w-]+)\)\s*\+\s*(\d+)\)/g)];
    expect(offsets.length, 'no rule offsets from a rung, so this test looked at nothing').toBeGreaterThan(0);
    for (const m of offsets) {
      const name = m[1]!;
      const at = sorted.findIndex(([n]) => n === name);
      expect(at, `${name} is not a declared rung`).toBeGreaterThan(-1);
      const next = sorted[at + 1];
      if (next === undefined) continue;
      expect(sorted[at]![1] + Number(m[2]), `${name} + ${m[2]} reaches ${next[0]}`).toBeLessThan(next[1]);
    }
  });

  test('nothing that stacks above the grid picks its own number', () => {
    const literals = [...BODY.matchAll(/z-index:\s*(\d+)\s*;/g)].map((m) => Number(m[1]));
    expect(literals.length, 'the scan found no z-index at all, so it proves nothing').toBeGreaterThan(0);
    expect(
      literals.filter((n) => n >= 10),
      'a stacking value above the grid, written as a number rather than taken from a rung',
    ).toEqual([]);
  });

  /**
   * 🛑 **The rung a surface is on is decided by its *modifier*, not by the class it shares.** When
   * this ladder was first written both scrims were `.modal__scrim`, so `--z-modal` lifted the
   * full-bleed page variant along with the dialog — from 20 to 40 — and the shelf began painting its
   * opaque background over the header at 21. The rule below it went on explaining that `.top__bar`
   * is lifted *above* this scrim, a sentence that had quietly stopped being true. It is the whole
   * failure this ladder exists to prevent, introduced by the ladder, and no test could see it until
   * the rungs had names to be compared.
   */
  test('a page stays under the chrome and a dialog goes over it', () => {
    const page = ruleBody('.modal__scrim--page');
    const dialog = ruleBody('.modal__scrim');
    expect(page, '.modal__scrim--page sets no stacking position, so it takes the dialog’s').toContain('z-index');
    expect(page).toContain('var(--z-page)');
    expect(dialog).toContain('var(--z-modal)');
    expect(rungs.get('--z-page')!, 'a navigated-to page covers the way home').toBeLessThan(rungs.get('--z-chrome')!);
    expect(rungs.get('--z-modal')!, 'a dialog does not interrupt the header').toBeGreaterThan(rungs.get('--z-chrome')!);
  });

  /**
   * The control, and it is the state the file was actually in: delete the page variant's own rung and
   * the two surfaces collapse onto one number again.
   */
  test('the control: without its own rung the page rides on the dialog’s', () => {
    const doctored = BODY.replace(/(\.modal__scrim--page\s*\{)[^}]*?z-index:[^;]*;/, '$1');
    expect(doctored, 'the control is anchored to text that is no longer in the file').not.toBe(BODY);
    const at = /\.modal__scrim--page\s*\{([^}]*)\}/.exec(doctored);
    expect(at![1]).not.toContain('z-index');
  });

  test('the control: a rule that picks its own number is caught', () => {
    const doctored = BODY.replace('z-index: var(--z-pop);', 'z-index: 11;');
    expect(doctored, 'the control is anchored to text that is no longer in the file').not.toBe(BODY);
    const literals = [...doctored.matchAll(/z-index:\s*(\d+)\s*;/g)].map((m) => Number(m[1]));
    expect(literals.filter((n) => n >= 10)).toEqual([11]);
  });
});

/**
 * 🛑 **A class defined twice, by two people who each thought they were naming it.**
 *
 * Observed while adding a lit badge for the caller's role: `.acc__role` already existed and was the
 * styling for the invite panel's four `<select>`s — of which exactly one is a role, the other three
 * having copied the class from it. The new rule was declared *above* the old one, so the selects
 * silently picked up `text-transform: uppercase` and `letter-spacing` (set only by the new rule)
 * while the badge lost its colour and font to the old one (later, so it wins). Two surfaces wrong,
 * nothing thrown, and both still render.
 *
 * ❗**Nothing here could see it.** The class-exists scan asks only whether a name is *present*, and
 * the custom-property guard is about `var()` shadowing one layer down. This is the same failure as
 * `--head` being redeclared — a name that means two things, resolved by source order — and it had no
 * guard at all.
 *
 * ❗**A pinned set, not a ban, because sixteen classes are deliberately declared twice.** A base rule
 * plus a later refinement is a normal and readable thing to write here: `.pop` collects its entry
 * animation with the other animations at the foot of the file, `.room__role` shares five properties
 * with `.acc__role` and then overrides its spacing. Banning that would be wrong. What is worth
 * catching is the *seventeenth* — and specifically the case that produced this entry, a name
 * somebody believed they were inventing.
 */
describe('a class means one thing', () => {
  /**
   * Every class that is the **whole** of some selector, and how many rules do that.
   *
   * ❗Single-class selectors only. `.a.b` and `.a .b` are statements about a *relationship*, not a
   * second definition of either, and counting them would bury the signal under every modifier in the
   * file. That is also the exact shape the collision took.
   */
  function definedAlone(css: string): Map<string, number> {
    const seen = new Map<string, number>();
    for (const m of css.matchAll(/(?:^|\})\s*([^{}@]+?)\s*\{/g)) {
      for (const part of m[1]!.split(',')) {
        const solo = /^\s*\.([\w-]+)\s*$/.exec(part);
        if (solo !== null) seen.set(solo[1]!, (seen.get(solo[1]!) ?? 0) + 1);
      }
    }
    return seen;
  }

  const twice = (css: string): string[] =>
    [...definedAlone(css)]
      .filter(([, n]) => n > 1)
      .map(([name]) => name)
      .sort();

  test('the scan reads the stylesheet it claims to', () => {
    expect(definedAlone(BODY).size, 'the rule scan matched nothing, so everything below is vacuous').toBeGreaterThan(200);
  });

  /**
   * 🛑 Adding a name here is a decision. Before you do: is the second rule a *refinement* of the
   * first, written by somebody who knew the first existed? Or did you just take a name that was
   * already taken? The second is `.acc__role`, and it is why this test exists.
   */
  test('no class picks up a second bare definition unnoticed', () => {
    expect(twice(BODY), 'a class is defined twice and source order now decides what it looks like').toEqual([
      'account__fine',
      'browse__variants',
      'btn--play',
      'cell__count',
      'cell__hits',
      'lib__size',
      'pop',
      'pop__why',
      'room__pending',
      'room__pending--busy',
      'room__role',
      'roombar__said',
      'row__flash',
      'sweep',
      'sweep__hi',
      'sweep__lo',
    ]);
  });

  test('the control: taking a name that is already taken is what this catches', () => {
    const doctored = `${BODY}\n.acc__pick { color: red; }\n`;
    expect(twice(doctored)).toContain('acc__pick');
    expect(twice(BODY), 'the control changed nothing, so it proves nothing').not.toContain('acc__pick');
  });
});
