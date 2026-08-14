/**
 * Where a panel goes — the one piece of layout arithmetic in this editor that is not CSS.
 *
 * ❗It is tested at all because it **was wrong in a way only opening the panel could show**. The
 * placement ran once, on mount, against the size the panel happened to have then; the filter sweep
 * is the first control here that makes a panel *taller after it is open* (four rows and a drawing),
 * so a track panel opened low on the page grew straight off the bottom of the window. Reported from
 * use, invisible to a thousand green tests.
 *
 * Splitting the arithmetic out of the effect is what makes the rule checkable — the same move as
 * `tieCells`, which exists because a predicate living in a `.tsx` render can only be verified by
 * looking at it. What is *not* covered here is the observer that calls this on every resize; that
 * needs a real layout engine, and `ResizeObserver` under jsdom would be asserting the mock.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { anchorAt, placeAt } from './Popover.tsx';

const HERE = import.meta.url;
const read = (f: string): string => readFileSync(fileURLToPath(new URL(`./${f}`, HERE)), 'utf8');

const VIEW = { width: 1200, height: 800 };
const PANEL = { width: 336, height: 400 };

describe('a panel is placed at the anchor, then pushed back inside the window', () => {
  test('room for it: it opens exactly where you clicked', () => {
    expect(placeAt({ x: 300, y: 200 }, PANEL, VIEW)).toEqual({ x: 300, y: 200 });
  });

  test('near the right edge it slides left, near the bottom it slides up', () => {
    expect(placeAt({ x: 1150, y: 200 }, PANEL, VIEW).x).toBe(1200 - 336 - 8);
    expect(placeAt({ x: 300, y: 700 }, PANEL, VIEW).y).toBe(800 - 400 - 8);
  });

  /**
   * The reported bug, as arithmetic. A panel opened at y=560 fits while it is 200 tall and hangs
   * 168px off the bottom the moment the sweep opens it to 400 — and nothing recomputed, because the
   * anchor had not moved. The placement is a function of the *current* size, so the same anchor with
   * the new height is a different answer.
   */
  test('growing after it opens moves it, because the size is an input and not a memory', () => {
    const anchor = { x: 300, y: 560 };
    expect(placeAt(anchor, { width: 336, height: 200 }, VIEW).y).toBe(560);
    expect(placeAt(anchor, { width: 336, height: 400 }, VIEW).y).toBe(392);
  });

  /**
   * ❗And shrinking must give the position back. Computing from the *last* position rather than from
   * the anchor would be the obvious incremental version, and a panel switched sweep → fixed → sweep
   * would then walk up the screen a little further every time, ending nowhere near the track it
   * belongs to.
   */
  test('and shrinking again returns it to the anchor rather than leaving it where it climbed to', () => {
    const anchor = { x: 300, y: 560 };
    expect(placeAt(anchor, { width: 336, height: 200 }, VIEW)).toEqual(anchor);
  });

  /**
   * Taller than the window: the top edge wins. `.pop` carries `max-height: calc(100vh - 1rem)` and
   * scrolls, so 8px from the top is the whole of the panel rather than the start of it — the two
   * numbers are the same 1rem and have to stay that way.
   */
  test('a panel with nowhere to fit is pinned to the top-left margin, not pushed off it', () => {
    const huge = { width: 2000, height: 2000 };
    expect(placeAt({ x: 900, y: 700 }, huge, VIEW)).toEqual({ x: 8, y: 8 });
  });

  test('an anchor at the very edge never places it off-screen', () => {
    expect(placeAt({ x: 0, y: 0 }, PANEL, VIEW)).toEqual({ x: 8, y: 8 });
  });
});

/**
 * ❗**The sound browser's `+` adds a track and re-points the panel at it — a re-render, not a
 * remount — and two lines somewhere else are what make that true.**
 *
 * `SoundMenu` unhushes on unmount, deliberately: a hush that outlives its panel is indistinguishable
 * from the music having died, and there is no control left on screen to undo it. So the moment the
 * browser is *remounted* on every add, the loop comes back at full volume in the middle of a sweep
 * whose whole point is auditioning against silence. React reconciles by position, so today it is not
 * remounted; adding a `key={menu.id}` — the natural thing to reach for when a component's subject
 * changes — would remount it, and nothing else would fail.
 *
 * A source scan because reproducing it needs a DOM, a live `AudioContext` and an ear. The claim has
 * two halves and both are checked, since either alone is satisfiable while the behaviour is wrong.
 */
describe('the sound browser is re-pointed, not re-mounted', () => {
  test('unhushing is tied to the component’s lifetime', () => {
    const src = read('SoundMenu.tsx');
    expect(src, 'nothing unhushes when the panel goes away').toMatch(
      /useEffect\(\(\) => \(\) => onHush\(false\)/,
    );
  });

  test('nothing keys the panel to the track it is browsing', () => {
    const grid = read('Grid.tsx');
    // Lazy, so the window closes at this element's own `/>` rather than the next component's.
    const el = /<SoundMenu[\s\S]*?\/>/.exec(grid);
    expect(el, 'the grid no longer renders a SoundMenu').not.toBeNull();
    expect(el![0], 'a key here remounts the browser on every add, and unhushes the loop').not.toMatch(
      /\bkey=/,
    );
  });

  /**
   * ❗**Browsing must cost the song nothing, and the first version of this got it backwards.**
   *
   * The transport's buttons used to create a track and open the browser *on* it, so every audition
   * was an edit: comparing two snares left a track behind whichever way you went, and backing out
   * meant deleting something you never asked for. Reported as "clicking the external button
   * shouldn't add anything, just open the modal; testing sounds should just sound them".
   *
   * Both halves are checked because either alone can be true while the behaviour is wrong — a button
   * that opens the panel is no use if the panel's own `onPick` still writes to the song.
   */
  test('the transport’s two buttons open the browser and add nothing', () => {
    const app = read('Editor.tsx');
    for (const cls of ['add__b--drum', 'add__b--pitched']) {
      // Lazy, so the window is this button and not the one after it.
      const button = new RegExp(`className="add__b ${cls}"[\\s\\S]*?</button>`).exec(app);
      expect(button, `nothing renders a .${cls}`).not.toBeNull();
      expect(button![0], 'the transport still creates a track before you have heard anything').toMatch(
        /onClick=\{\(e\) => openBrowser\(/,
      );
    }
  });

  /**
   * ❗**A click and a key repeat are not the same gesture, and one guard was serving both.**
   *
   * `pick` refuses a no-op because holding → at the end of the list called `onPick` ~30 times a
   * second — a rebuilt `Doc` on the thread the scheduler wakes on. Correct, and it was also eating
   * the *audition*, so the lateness report's "press again" was advice that did not work: reported as
   * *"clicking on the same sound multiple times doesn't play it again, I have to click away and
   * click back."* A click cannot repeat at 30 Hz and `hear` is coalesced anyway, so the two needed
   * two functions. Checked by scan because the failure is a sound not happening.
   */
  test('clicking the sound you are already on re-auditions it', () => {
    const src = read('SoundMenu.tsx');
    const press = /const press = \([\s\S]*?\n  \};/.exec(src);
    expect(press, 'the click path is gone — clicks are back on the key-repeat guard').not.toBeNull();
    expect(press![0], 'a second click on the same chip still does nothing').toMatch(
      /variant === row\.variant\) hear\(/,
    );
    expect(src, 'a chip is still wired to the key path, which swallows the retry').not.toMatch(
      /onClick=\{\(\) => pick\(/,
    );
  });

  test('a pick in the detached browser writes to the scratch row, not to the song', () => {
    const app = read('Editor.tsx');
    const panel = /\{menu !== null && menu\.kind === 'browse' && \([\s\S]*?\n      \)\}/.exec(app);
    expect(panel, 'the editor no longer renders the detached browser').not.toBeNull();
    expect(panel![0], 'browsing edits the song — auditioning is not free').not.toMatch(
      /\b(setSong|command|edit)\(/,
    );
    expect(panel![0], 'the scratch row is not what a pick updates').toMatch(/onPick=[\s\S]*?patchBrowse/);
  });
});

/**
 * ❗**A click that came from the keyboard has no coordinates**, and until this was here every panel
 * in the editor opened in the corner of the window for anyone who pressed Enter rather than clicked.
 * The bug is invisible to every other test: the panel opens, it is populated, it works. It is just
 * somewhere else. `SignIn` found it in a real browser and fixed it for one button; these cover the
 * other fifteen call sites, which all go through `anchorAt`.
 */
describe('an anchor when there was no pointer', () => {
  const button = { getBoundingClientRect: () => ({ left: 420, bottom: 96 }) };

  test('a pointer event is taken at its word', () => {
    expect(anchorAt({ clientX: 300, clientY: 200, currentTarget: button })).toEqual({ x: 300, y: 200 });
  });

  test('a keyboard activation lands under the control instead of at the origin', () => {
    // The control. Without the fallback this is `{ x: 0, y: 0 }` — the top-left corner, which
    // `placeAt` then clamps to the 8px margin and which looks exactly like a placement bug.
    expect(anchorAt({ clientX: 0, clientY: 0, currentTarget: button })).toEqual({ x: 420, y: 102 });
  });

  test('and with nothing to measure it is still the origin rather than a crash', () => {
    expect(anchorAt({ clientX: 0, clientY: 0 })).toEqual({ x: 0, y: 0 });
    expect(anchorAt({ clientX: 0, clientY: 0, currentTarget: null })).toEqual({ x: 0, y: 0 });
  });

  test('a right-click is a pointer event even though its `detail` is 0', () => {
    // Why the test is on the coordinates and not on `detail`: a contextmenu event reports
    // `detail === 0` while knowing exactly where the pointer is, and right-click is this popover's
    // primary gesture. Keying off `detail` would have moved every one of them onto the element.
    expect(anchorAt({ clientX: 640, clientY: 480, currentTarget: button })).toEqual({ x: 640, y: 480 });
  });
});
