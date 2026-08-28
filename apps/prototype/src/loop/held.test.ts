/**
 * What "you may not edit this right now" actually reaches.
 *
 * 🛑 **The arrangement was never held, and the editor looked held anyway.** `loop.css` carried
 * `.shell--held .grid, .shell--held .sections`, and the section strip's root class is `.arr` —
 * `sections` is what the *model* calls the list (`song.sections`), so the rule had been written from
 * the field name rather than from the markup. The grid greyed out and stopped taking clicks exactly
 * as designed, which is precisely what hid it: the screen plainly *looked* refused. Meanwhile
 * `+ section`, `duplicate`, `repeat this pass`, the section name field and the bar count stayed
 * live. Reported from a real browser, twice, before it was measured — *"the sections panel and the
 * play panel are both enabled even after I've logged out. I DID say that, didn't I?"*
 *
 * ❗**The existing scan runs markup → stylesheet and this is the other direction.** `css.test.ts`
 * asserts every class the TSX renders has a rule; a rule naming a class nothing renders is invisible
 * to it. That direction is usually only dead weight — but when the rule is a **gate**, dead means
 * *ungated*, and nothing anywhere was watching for it.
 *
 * ❗**And the second half: the song panel's fields.** `canEdit` reached exactly one control in it,
 * the name, so a refused editor could still drag the tempo, change the grid, change the key and
 * apply a preset — every one of them an edit, through a panel opened by a chip that is correctly
 * still clickable, because `download` lives in there too.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { HOLD_CLOSES } from './Grid.tsx';

const read = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8');

const CSS = read('loop.css').replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * Every class the editor's markup can put on an element.
 *
 * ❗**Every *literal* in the whole `className={…}` expression, however it is built.** Three
 * spellings appear in this tree and a scan that knows two of them is worse than useless, because the
 * classes it cannot see look exactly like classes nothing renders: `className="a b"`,
 * `` className={`a ${cond ? 'b' : ''}`} `` — where the conditional class lives *inside* the
 * interpolation — and `className={['a', cond ? 'b' : ''].join(' ')}`, which is how the arrangement
 * blocks are built. So this takes the balanced `{…}` and collects the string literals out of it,
 * rather than trying to parse the shape.
 */
function rendered(): Set<string> {
  const out = new Set<string>();
  const add = (text: string): void => {
    for (const word of text.split(/\s+/)) if (word !== '') out.add(word);
  };
  for (const file of ['Editor.tsx', 'Sections.tsx', 'Grid.tsx', 'menus.tsx', 'Room.tsx', 'RoomBar.tsx', 'Chrome.tsx', 'Popover.tsx', 'Info.tsx', 'Access.tsx', 'Library.tsx', 'Roll.tsx', 'SoundMenu.tsx', 'Arrive.tsx']) {
    let src: string;
    try {
      src = read(file);
    } catch {
      continue;
    }
    for (const m of src.matchAll(/className=/g)) {
      let i = m.index + 'className='.length;
      if (src[i] === '"') {
        add(src.slice(i + 1, src.indexOf('"', i + 1)));
        continue;
      }
      if (src[i] !== '{') continue;
      let depth = 0;
      const from = i;
      for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}' && --depth === 0) break;
      }
      const expr = src.slice(from, i + 1);
      for (const lit of expr.matchAll(/'([^']*)'|"([^"]*)"|`([^`$]*)`/g)) {
        add(lit[1] ?? lit[2] ?? lit[3] ?? '');
      }
      // A template with interpolations still has literal text between them.
      for (const tpl of expr.matchAll(/`([^`]*)`/g)) add(tpl[1]!.replace(/\$\{[^}]*\}/g, ' '));
    }
  }
  return out;
}

describe('a rule that refuses something has to reach it', () => {
  const marks = rendered();

  test('the scan read the markup it claims to', () => {
    expect(marks.size, 'no classNames found at all').toBeGreaterThan(150);
    for (const known of ['grid', 'arr', 'shell', 'top__pen']) {
      expect(marks, `the scan did not find .${known}`).toContain(known);
    }
  });

  /**
   * ❗**Bounded to the rules that gate**, not every rule in the file. A dead decorative rule is
   * clutter; a dead `pointer-events: none` is a control somebody believes is locked. Those are the
   * ones worth failing a build over, and the list is small enough to be honest about.
   */
  test('every class named by a pointer-events gate is a class the markup renders', () => {
    const gates = [...CSS.matchAll(/([^{}]+)\{([^}]*pointer-events:\s*none[^}]*)\}/g)];
    expect(gates.length, 'no pointer-events gate in the stylesheet, so this looked at nothing').toBeGreaterThan(0);
    const dead: string[] = [];
    for (const g of gates) {
      for (const cls of g[1]!.matchAll(/\.([\w-]+)/g)) {
        if (!marks.has(cls[1]!)) dead.push(`${cls[0]} in "${g[1]!.trim().replace(/\s+/g, ' ')}"`);
      }
    }
    expect(dead, 'a rule refuses a class nothing renders, so it refuses nothing').toEqual([]);
  });

  test('the control: the selector as it shipped names a class that is not there', () => {
    expect(marks.has('sections'), '`sections` is now a rendered class, so this control is spent').toBe(false);
    expect(marks.has('arr'), 'the strip’s real class').toBe(true);
  });
});

/**
 * The song panel. Every control in it that writes to the document must decline when editing does,
 * and the check is derived from the handlers rather than from a list somebody keeps up to date —
 * a hand-written list of fields rots exactly as fast as the fields it lists.
 */
/**
 * Comment-stripped, and at module scope because two describes below ask different questions of it.
 * Block comments first — the house rule from `guards-and-tests.md`: a line-comment pass run first
 * eats the `//` inside a block comment's URL and leaves the block unterminated.
 */
const MENUS = read('menus.tsx')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

describe('the song panel declines when the song does', () => {

  /**
   * Each `<input …>` / `<select …>` element, as text, up to the `>` that opens it.
   *
   * ❗**Not `/<input[^>]*>/`, and the reason is worth the function.** These elements carry arrow
   * handlers, so the first `>` in the tag is the one in `(e) =>` — a regex that stops there reads
   * four characters of an element and finds no `disabled` in any of them, which is a guard that
   * passes by seeing nothing. Depth-counting `{}` is what distinguishes the tag's own `>` from one
   * inside an expression.
   */
  function fields(src: string): string[] {
    const out: string[] = [];
    for (const m of src.matchAll(/<(?:input|select)\b/g)) {
      let depth = 0;
      for (let i = m.index; i < src.length; i++) {
        const c = src[i];
        if (c === '{') depth++;
        else if (c === '}') depth--;
        else if (c === '>' && depth === 0) {
          out.push(src.slice(m.index, i + 1));
          break;
        }
      }
    }
    return out;
  }

  test('the scan finds the panel’s fields', () => {
    expect(fields(MENUS).length, 'no inputs or selects in menus.tsx').toBeGreaterThan(5);
  });

  test('a field that writes to the song is disabled when editing is refused', () => {
    const writers = fields(MENUS).filter((f) => /\bon(Loop|Name|Preset)\(/.test(f));
    expect(writers.length, 'no field in menus.tsx writes to the song, so this proves nothing').toBeGreaterThan(4);
    const open = writers.filter((f) => !f.includes('disabled={!canEdit}'));
    expect(
      open.map((f) => /aria-label="([^"]*)"|className="([^"]*)"/.exec(f)?.[0] ?? f.slice(0, 60)),
      'a control that edits the song is live while editing is refused',
    ).toEqual([]);
  });

  test('the control: a writer without the guard is caught', () => {
    const doctored = MENUS.replace(' disabled={!canEdit}\n', '\n');
    expect(doctored, 'the control is anchored to text no longer in the file').not.toBe(MENUS);
    const writers = fields(doctored).filter((f) => /\bon(Loop|Name|Preset)\(/.test(f));
    expect(writers.filter((f) => !f.includes('disabled={!canEdit}')).length).toBeGreaterThan(0);
  });
});

/**
 * 🛑 **The scan above passed while the one control that could replace the whole song stayed live.**
 *
 * Held-mode gating was audited twice by reading `menus.tsx`, and `import` was missed both times
 * for two reasons that compound: it is not a `<button>` or a `<select>` — it is a `<label>`
 * wrapping a hidden `<input type="file">`, which no `disabled` scan of writing *fields* can see
 * — and its handler is `onImport`, which is not in the `on(Loop|Name|Preset)` family the scan
 * above recognises. 2 251 tests were green across the whole of it. What found it was driving the
 * real held state in a real browser and enumerating what was still not `disabled`.
 *
 * The generalisation, and the reason this is a second describe rather than another filter above:
 * **the set of controls that change the document is not the set of controls that look like fields.**
 * A guard keyed on shape misses the one that is shaped differently, so this one is keyed on the
 * *handler* — every call site of a prop that replaces or rewrites the song, wherever it is drawn
 * and whatever element draws it.
 */
describe('a control that replaces the song is not offered while editing is held', () => {
  /** The props that hand the editor a different document, rather than editing this one. */
  const REPLACERS = ['onImport'];

  test('the scan finds them', () => {
    for (const name of REPLACERS) {
      expect(MENUS.includes(name + '('), name + ' is not called in menus.tsx — the guard is stale').toBe(true);
    }
  });

  /**
   * ❗**`canEdit ? … : …`, not `disabled`.** A `<label>` has no `disabled` attribute, so the
   * only honest way to decline it is to render something else — which is why this asserts the call
   * site sits inside a conditional on `canEdit` rather than looking for an attribute that cannot
   * exist on the element in question.
   */
  function guarded(src: string, call: string): boolean {
    const at = src.indexOf(call + '(');
    if (at === -1) return false;
    // The nearest `{canEdit ? ` opening above it, and no closing of that expression in between.
    const before = src.slice(0, at);
    const opened = before.lastIndexOf('{canEdit ? (');
    if (opened === -1) return false;
    return src.slice(opened, at).includes('<label') || src.slice(opened, at).includes('<input');
  }

  test('import is behind the guard', () => {
    for (const name of REPLACERS) {
      expect(guarded(MENUS, name), name + ' can replace the song while editing is refused').toBe(true);
    }
  });

  test('the control: with the guard removed it is caught', () => {
    const doctored = MENUS.replace('{canEdit ? (', '{true ? (');
    expect(doctored, 'the control is anchored to text no longer in the file').not.toBe(MENUS);
    expect(guarded(doctored, 'onImport')).toBe(false);
  });
});

/**
 * 🛑 **The panels drawn beside the grid, which the grid's `inert` does not reach.**
 *
 * `GridProps.held` puts `inert` on the grid's **root** rather than a `disabled` on each control,
 * because the list of controls is the thing that rots. The five panels are rendered as *siblings* of
 * that root — they have to be, they are positioned against the viewport — so they are outside the
 * subtree it covers, and four of the five were handed nothing at all: the step editor, the row
 * panel with `dice`, `clear` and `remove a track` in it, the length panel and the spread panel all
 * kept every control they had while the editor was refused.
 *
 * The rule this holds is the one `HOLD_CLOSES` states: **a panel either answers the question or
 * does not outlive it.** `sound`, `browse` and `loop` take a `canEdit` and are deliberately live
 * while held (auditioning is not an edit; `download` and `export` are not edits). Everything else is
 * closed by `Editor`. A new panel is in one of the two sets by construction, and this is what says
 * so — the alternative is a sixth panel that renders, looks right, and does nothing.
 */
describe('a panel outside the grid is gated or gone', () => {
  const GRID = read('Grid.tsx')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  /** Each `{… menu.kind === 'x' && (<Menu …/>)}` render block, as text. */
  function panels(src: string): { kind: string; component: string; text: string }[] {
    const out: { kind: string; component: string; text: string }[] = [];
    for (const m of src.matchAll(/menu\.kind === '(\w+)' && \(\s*<(\w+)/g)) {
      const end = src.indexOf('/>', m.index);
      if (end === -1) continue;
      out.push({ kind: m[1]!, component: m[2]!, text: src.slice(m.index, end) });
    }
    return out;
  }

  const found = panels(GRID);
  /** The set, asked about a word read out of a file — the scan has text, not a `Menu`. */
  const closes = (kind: string): boolean => (HOLD_CLOSES as ReadonlySet<string>).has(kind);

  test('the scan found the panels it is about', () => {
    expect(found.map((p) => p.kind).sort(), 'Grid stopped rendering panels the way this scan reads').toEqual(
      ['cell', 'length', 'row', 'sound', 'spread'],
    );
    // ❗And every kind the rule names is one that is actually drawn — a set naming a panel nobody
    // renders is a rule about nothing.
    for (const kind of HOLD_CLOSES) {
      expect(found.some((p) => p.kind === kind), `HOLD_CLOSES names ${kind}, which Grid does not draw`).toBe(true);
    }
  });

  test('every panel either takes canEdit or is closed when editing is refused', () => {
    const wrong = found.filter((p) => /\bcanEdit=/.test(p.text) === closes(p.kind));
    expect(
      wrong.map((p) => `${p.component} (${p.kind})`),
      'a panel is neither gated while held nor closed by it',
    ).toEqual([]);
  });

  test('the control: the panel as it shipped — no canEdit, not closed — is caught', () => {
    // `sound` is the one that has a `canEdit`; take it away and it becomes the shape the other four
    // were in, since `sound` is deliberately not in `HOLD_CLOSES`.
    const doctored = GRID.replace('canEdit={props.held !== true}', '');
    expect(doctored, 'the control is anchored to text no longer in the file').not.toBe(GRID);
    expect(panels(doctored).filter((p) => !/\bcanEdit=/.test(p.text) && !closes(p.kind))).toHaveLength(1);
  });

  test('and the rule is consulted where the state is', () => {
    // ❗A set nothing reads is a comment. `Editor` owns `menu`, so `Editor` is where it is applied.
    const editor = read('Editor.tsx').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(editor, 'nothing closes a held panel').toMatch(/HOLD_CLOSES\.has\(menu\.kind\)[\s\S]{0,40}setMenu\(null\)/);
  });
});
