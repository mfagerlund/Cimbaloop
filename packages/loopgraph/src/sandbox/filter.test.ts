/**
 * The static filter, tested as an attacker would read it.
 *
 * Half these tests assert the filter **fails** — that is the point. A filter whose tests only
 * show it catching things is a filter nobody has measured the holes in, and `specs/security.md`
 * turns on knowing exactly where they are.
 */
import { describe, expect, test } from 'vitest';
import { filterSource, summarise } from './filter.ts';

const verdict = (src: string) => filterSource(src).verdict;
const rules = (src: string) => [...new Set(filterSource(src).findings.map((f) => f.rule))].sort();

describe('ordinary patterns pass', () => {
  test.each([
    's("bd sn").fast(2)',
    'note("c e g").scale("C:major").room(.5)',
    'stack(s("bd*4"), note("c2 e2").slow(2)).cpm(120)',
    '$: s("hh*8").gain(sine.range(.3, .8))\n$: s("bd sn")',
    'n("0 .. 7").off(.25, x => x.add(12))',
  ])('%s', (src) => {
    expect(verdict(src)).toBe('allow');
  });

  test('the stochastic operators are NOT denied — they are O9 ungradable, a different list', () => {
    expect(verdict('s("bd*8").degradeBy(.3).sometimesBy(.4, x => x.speed(2))')).toBe('allow');
    expect(verdict('n(irand(8)).segment(4)')).toBe('allow');
  });
});

describe('what it catches', () => {
  test.each([
    ['live-state', 'note(mouseX.range(0, 12))'],
    ['live-state', 'note("c").when(keyDown, x => x.fast(2))'],
    ['live-state', 'ref(() => window.x)'], // ref is the generic hazard an enumeration misses
    ['live-state', 'n(slider(0.5))'], // transpiler-injected, so it looks innocuous in source
    ['network', 'await samples("https://example.com/pack.json")'],
    ['network', 'fetch("/x").then(r => r.json())'],
    ['dom', 'note(document.body.clientWidth)'],
    ['dynamic-code', 'eval("s(\'bd\')")'],
    ['dynamic-code', 'const f = new Function("return 1"); note(f())'],
    ['host-escape', 'note(1).constructor'],
  ])('%s — %s', (rule, src) => {
    expect(verdict(src)).toBe('deny');
    expect(rules(src)).toContain(rule);
  });

  test('dynamic import() is caught; import.meta cannot occur at all', () => {
    expect(rules('import("./x.js")')).toEqual(['dynamic-code']);
    // Strudel parses as a *script*, not a module (transpiler.mjs passes no `sourceType`), and
    // `import.meta` is a syntax error in script mode. So the MetaProperty branch is unreachable
    // for real Strudel source — it fails closed as a parse-error, which is the right side.
    expect(rules('note(import.meta.url)')).toEqual(['parse-error']);
  });

  test('a parse failure is a deny, not an allow — failing open is the classic bug', () => {
    const r = filterSource('s("bd sn"');
    expect(r.verdict).toBe('deny');
    expect(r.findings[0]?.rule).toBe('parse-error');
  });

  test('findings carry a location, so a corpus report can point at the line', () => {
    const r = filterSource('s("bd sn")\n  .gain(mouseX)');
    expect(r.findings[0]?.line).toBe(2);
    expect(r.findings[0]?.name).toBe('mouseX');
  });
});

describe('the holes, asserted so they cannot be forgotten', () => {
  test('a computed member is flagged, not resolved — the filter cannot see through it', () => {
    const r = filterSource('const k = "fet" + "ch"; globalThis[k]("/x")');
    // `globalThis` is on the DOM list, so this particular line is denied for the *wrong* reason.
    expect(r.verdict).toBe('deny');
    expect(rules('const k = "fet" + "ch"; globalThis[k]("/x")')).toContain('computed-access');
  });

  test('⚠️ a computed lookup off an unlisted binding escapes entirely', () => {
    // The filter sees `[computed]` and shrugs. This is *by design* — it flags rather than
    // denies, because `scale[i]` and `arr[0]` are everywhere in real patterns — and it is
    // precisely why the gate must be execution isolation, not this file.
    const r = filterSource('const g = (0, function(){ return this })(); g["fetch"]');
    expect(r.verdict).not.toBe('allow'); // caught, but as a *flag* on the literal member
    expect(rules('const g = f(); g[k]("/x")')).toEqual(['computed-access']);
    expect(filterSource('const g = f(); g[k]("/x")').verdict).toBe('flag');
  });

  test('⚠️ aliasing through a parameter defeats it', () => {
    // No identifier named `fetch` appears anywhere.
    expect(verdict('(x => x("/steal"))(globalThis["fe" + "tch"])')).not.toBe('allow');
    expect(verdict('const go = (f) => f(); go(() => 1)')).toBe('allow'); // …and this is fine
  });

  test('summarise counts by rule', () => {
    expect(summarise(filterSource('note(mouseX).gain(mouseY)'))).toEqual({ 'live-state': 2 });
  });
});
