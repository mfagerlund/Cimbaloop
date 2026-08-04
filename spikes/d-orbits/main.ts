/**
 * Spike D — orbit isolation (O8) and the ghost's orbit (P4).
 *
 * ❗ REBUILT 2026-08-03. The first two drafts asked questions that could not be answered, and the
 * reason is worth stating up front because it governs how every case below is built.
 *
 * What an orbit actually shares, from `superdough/superdoughoutput.mjs`:
 *
 *   An `Orbit` owns exactly ONE `reverbNode` and ONE `delayNode`. Every event on that orbit
 *   passes its own effect parameters into them — `getReverb(roomsize, roomfade, roomlp, roomdim)`
 *   REGENERATES the shared impulse response whenever they differ from the last event's, and
 *   `getDelay(delaytime, feedback)` does `setValueAtTime` on the shared node. Last writer wins.
 *   Upstream knows: the comment beside the `hasChanged` guard names
 *   `stack(s("a"), s("b").rsize(8)).room(.5)` as the case it exists to stop thrashing.
 *
 * So O8 is **parameter clobbering between layers that both use the effect** — not bleed onto a
 * neighbour that doesn't. And that distinction is fatal to the old cases, because
 * `superdough.mjs:938` gates the entire reverb block behind `if (room > 0)`, with no default for
 * `room`. A layer with no `.room()` never calls `getReverb` and never connects to the reverb node.
 *
 *   - D1 was `s("bd*2")` (dry) against `s("~ cp").room(.8)` on a shared orbit. The bd has no
 *     reverb send. Muting the cp could not change it, whether or not O8 is real.
 *   - D3/D4 was reported indistinguishable, correctly diagnosed as masking, and rebuilt as
 *     D6/D7 — a drenched pad against DRY hats. Which reproduces the exact defect it was fixing:
 *     hats with no `.room()` cannot grow a tail. The rebuild was not a fix.
 *
 * Every case below therefore gives BOTH layers a send to the contested effect, and differs only
 * in `orbit`. Two further things make the result readable rather than a feat of audio memory:
 *
 *   1. **A and B hot-swap into a running stream.** Click back and forth; the change arrives at
 *      the next cycle boundary and you hear it happen, instead of comparing two memories.
 *   2. **The reverb bus is instrumented.** We wrap `generate` on each shared IR and count
 *      regenerations per node. Two distinct `roomsize` values on one node IS the clobbering,
 *      printed rather than inferred — the ear then confirms a fact already established.
 *
 * Still a listening test where it must be (does it sound wrong?), but no longer *only* one.
 */
import { evalScope, repl } from '@strudel/core';
import { initAudioOnFirstClick, registerSynthSounds, samples, webaudioOutput, getAudioContext } from '@strudel/webaudio';
import { transpiler } from '@strudel/transpiler';

const log = (msg: string) => {
  document.getElementById('log')!.textContent = msg;
};

// ---------------------------------------------------------------------------------------------
// Instrumentation — make the shared reverb bus observable.
//
// `superdough/reverb.mjs` patches `BaseAudioContext.prototype.createReverb` at import time, and
// the convolver it returns carries an own-property `generate`. We wrap both: one line per IR
// created, and a running tally of the distinct roomsize values each one has been regenerated to.
// A single node showing two sizes is O8, observed. (The internal `generate` call inside the
// factory happens before we can wrap, so it is recorded as the creation size instead.)
// ---------------------------------------------------------------------------------------------

interface BusRecord {
  index: number;
  createdSize: unknown;
  regenerations: number;
  sizes: Set<string>;
}
const buses: BusRecord[] = [];

function instrumentReverb(): boolean {
  const proto = (globalThis as unknown as { BaseAudioContext?: { prototype: Record<string, unknown> } })
    .BaseAudioContext?.prototype;
  const original = proto?.['createReverb'];
  if (typeof original !== 'function') return false;
  proto!['createReverb'] = function (this: unknown, ...args: unknown[]) {
    const node = (original as (...a: unknown[]) => Record<string, unknown>).apply(this, args);
    const record: BusRecord = {
      index: buses.length,
      createdSize: args[0],
      regenerations: 0,
      sizes: new Set([String(args[0])]),
    };
    buses.push(record);
    const generate = node['generate'];
    if (typeof generate === 'function') {
      node['generate'] = function (this: unknown, ...gargs: unknown[]) {
        record.regenerations += 1;
        record.sizes.add(String(gargs[0]));
        return (generate as (...a: unknown[]) => unknown).apply(this, gargs);
      };
    }
    return node;
  };
  return true;
}

function renderBuses() {
  const el = document.getElementById('buses')!;
  if (buses.length === 0) {
    el.textContent = 'no reverb bus created yet — play a case with .room()';
    return;
  }
  el.innerHTML = buses
    .map((b) => {
      const sizes = [...b.sizes].join(', ');
      const contested = b.sizes.size > 1;
      return `<div class="${contested ? 'contested' : 'clean'}">reverb IR #${b.index} — ${
        b.regenerations
      } regenerations · roomsize values seen: <b>${sizes}</b>${
        contested ? ' &nbsp;⇐ two layers are fighting over this bus' : ''
      }</div>`;
    })
    .join('');
}

// ---------------------------------------------------------------------------------------------
// Cases. Every one is an A/B where the ONLY difference is which orbit the second layer is on.
// ---------------------------------------------------------------------------------------------

interface Variant {
  label: string;
  code: string;
}
interface Case {
  id: string;
  title: string;
  why: string;
  listen: string;
  a: Variant;
  b: Variant | null;
}

const CASES: Case[] = [
  {
    id: 'mute',
    title: "O8's actual gate — can a layer you cannot hear change one you can?",
    why:
      'Both layers send to orbit 1&rsquo;s reverb, and they disagree about its size: the kick wants a ' +
      'small room (roomsize .3), the clap a cathedral (roomsize 14). In <b>B</b> the clap is at ' +
      '<code>gain(0)</code> — it is <em>completely silent</em>, and it is silent the way the game will ' +
      'mute a layer, still evaluated and still holding its orbit. But <code>room &gt; 0</code> is ' +
      'still true for it, so it still reaches <code>getReverb</code> and still regenerates the ' +
      'shared IR to 14.',
    listen:
      'A and B contain <b>exactly the same audible notes</b> — the clap adds nothing you can hear. ' +
      'If the kick nonetheless moves from a tight room into a huge hall when you switch to B, that ' +
      'is O8, and P9 is load-bearing rather than tidy.',
    a: {
      label: 'kick alone, small room',
      code: `$: s("bd*2").room(.6).roomsize(.3).orbit(1)`,
    },
    b: {
      label: 'plus a SILENT layer that wants roomsize 14',
      code: `$: s("bd*2").room(.6).roomsize(.3).orbit(1)
$: s("~ cp").room(.6).roomsize(14).gain(0).orbit(1)`,
    },
  },
  {
    id: 'mute-separate',
    title: 'The control — the same silent layer, on its own orbit',
    why:
      'Byte-identical to the case above except <code>orbit(2)</code>. The silent layer now has its ' +
      'own reverb node to regenerate, and cannot touch the kick&rsquo;s.',
    listen:
      'A and B should be <b>indistinguishable</b>. If they differ, distinct orbits do not isolate ' +
      'and P9 does not save us — which would be the most expensive result this spike can produce. ' +
      'The bus panel should show a second IR appearing, each with one size.',
    a: {
      label: 'kick alone, small room',
      code: `$: s("bd*2").room(.6).roomsize(.3).orbit(1)`,
    },
    b: {
      label: 'plus the silent layer, own orbit',
      code: `$: s("bd*2").room(.6).roomsize(.3).orbit(1)
$: s("~ cp").room(.6).roomsize(14).gain(0).orbit(2)`,
    },
  },
  {
    id: 'delay',
    title: 'Reverb is not the only shared node — the delay line too',
    why:
      'An orbit owns one <code>delayNode</code>, and each event does <code>setValueAtTime</code> on ' +
      'its delay time and feedback. In <b>B</b> a silent hat layer on the same orbit asks for a much ' +
      'longer echo. Worth its own case because a fix aimed only at reverb would look like it worked.',
    listen:
      'The kick&rsquo;s echoes in A are eighth-notes. In B, does their spacing change or smear, ' +
      'even though the hats are silent?',
    a: {
      label: 'kick with 1/8 echoes',
      code: `$: s("bd*2").delay(.6).delaytime(.125).delayfeedback(.7).orbit(1)`,
    },
    b: {
      label: 'plus a SILENT layer wanting a long echo',
      code: `$: s("bd*2").delay(.6).delaytime(.125).delayfeedback(.7).orbit(1)
$: s("hh*4").delay(.6).delaytime(.5).delayfeedback(.7).gain(0).orbit(1)`,
    },
  },
  {
    id: 'ghost',
    title: 'Where the ghost goes (P4)',
    why:
      'The ghost is the reference layer playing quietly behind the player&rsquo;s attempt, and it ' +
      'must be reverbed like the target or it is not a reference. The realistic hazard is not the ' +
      'finished level — it is the player <em>mid-edit</em>, whose own layer has a different room ' +
      'from the one they are trying to match. Here the player is in a tight room (roomsize .3) and ' +
      'the ghost is in the target&rsquo;s hall (roomsize 8).',
    listen:
      'In <b>A</b> the ghost is a distant muffled hall behind a dry, tight foreground — two ' +
      'coherent spaces. In <b>B</b>, does the <em>player&rsquo;s own layer</em> get dragged into the ' +
      'ghost&rsquo;s hall? If it does, the scaffold is changing the thing being scored, and P4 needs ' +
      'its own orbit.',
    a: {
      label: 'ghost on its own orbit',
      code: `$: note("c3 e3 g3").s("sawtooth").room(.7).roomsize(.3).orbit(1)
$: note("c3 e3 g3").s("sawtooth").room(.7).roomsize(8).lpf(500).gain(.3).orbit(2)`,
    },
    b: {
      label: "ghost on the player's orbit",
      code: `$: note("c3 e3 g3").s("sawtooth").room(.7).roomsize(.3).orbit(1)
$: note("c3 e3 g3").s("sawtooth").room(.7).roomsize(8).lpf(500).gain(.3).orbit(1)`,
    },
  },
  {
    id: 'multichannel',
    title: 'Multichannel — are layers 2+ still audible on a stereo device?',
    why:
      'Distinct orbits route to distinct physical channels when Strudel&rsquo;s multichannel flag is ' +
      'on. P9 gives every layer its own orbit, so a level with five layers uses five.',
    listen: 'All four parts audible. Nothing above orbit 1 goes silent.',
    a: {
      label: 'four layers, four orbits',
      code: `$: s("bd*2").orbit(0)
$: s("hh*4").orbit(1)
$: s("~ cp").orbit(2)
$: note("c2").s("sawtooth").orbit(3)`,
    },
    b: null,
  },
];

let evaluate: ((code: string) => Promise<unknown>) | null = null;
let scheduler: { stop: () => void } | null = null;
const active = new Map<string, 'a' | 'b'>();

function renderCases() {
  const root = document.getElementById('cases')!;
  root.innerHTML = CASES.map(
    (c) => `
    <div class="case" data-case="${c.id}">
      <h3>${c.title}</h3>
      <p class="why">${c.why}</p>
      <p class="listen"><b>Listen for:</b> ${c.listen}</p>
      <div class="variants">
        <button data-case="${c.id}" data-variant="a">▶ A — ${c.a.label}</button>
        ${c.b ? `<button data-case="${c.id}" data-variant="b">▶ B — ${c.b.label}</button>` : ''}
      </div>
      <pre data-code="${c.id}">${(c.b ?? c.a).code.replace(/</g, '&lt;')}</pre>
    </div>`,
  ).join('');

  for (const button of root.querySelectorAll<HTMLButtonElement>('button[data-variant]')) {
    button.addEventListener('click', () => play(button.dataset['case']!, button.dataset['variant'] as 'a' | 'b'));
  }
}

async function play(id: string, variant: 'a' | 'b') {
  const kase = CASES.find((c) => c.id === id)!;
  const chosen = variant === 'b' ? kase.b : kase.a;
  if (!chosen) return;
  if (!evaluate) return log('start audio first');
  active.set(id, variant);
  document.querySelector(`pre[data-code="${id}"]`)!.textContent = chosen.code;
  for (const b of document.querySelectorAll<HTMLButtonElement>(`button[data-case="${id}"]`)) {
    b.classList.toggle('active', b.dataset['variant'] === variant);
  }
  try {
    await evaluate(`setcps(0.5)\n${chosen.code}`);
    log(`playing ${id} — ${variant.toUpperCase()}: ${chosen.label}. Click the other one; it swaps at the next cycle.`);
  } catch (e) {
    log(`eval failed: ${(e as Error).message}`);
  }
}

async function boot() {
  await initAudioOnFirstClick();
  await evalScope(
    import('@strudel/core'),
    import('@strudel/mini'),
    import('@strudel/tonal'),
    import('@strudel/webaudio'),
  );
  await registerSynthSounds();
  await samples('github:tidalcycles/dirt-samples');
  const instance = repl({
    defaultOutput: webaudioOutput,
    getTime: () => getAudioContext().currentTime,
    transpiler,
  });
  evaluate = instance.evaluate;
  scheduler = instance.scheduler;
  log('audio started — start with the first case, and switch A/B while it runs');
}

const instrumented = instrumentReverb();
document.getElementById('instrumented')!.textContent = instrumented
  ? 'reverb bus instrumented ✓'
  : '⚠ could not instrument the reverb bus — the panel below will stay empty, and the cases become pure listening tests';

renderCases();
renderBuses();
setInterval(renderBuses, 500);

document.getElementById('start')!.addEventListener('click', () => {
  boot().catch((e) => log(`boot failed: ${e.message}`));
});
document.getElementById('stop')!.addEventListener('click', () => {
  scheduler?.stop();
  log('stopped');
});
