/** No `StrictMode` — its double-invoked effects would boot a second `AudioContext`. */
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { Boundary } from './Boundary.tsx';
import { engineCensus } from '../engine.ts';
import './loop.css';

/**
 * The one thing this app publishes for a harness to read — `UI-PLAN.md` §5.4's probe.
 *
 * ❗**On the real build, not behind a development flag.** `scripts/smoke.mjs` is the only thing in
 * this repo that renders the app, and the whole point of it is that it drives what people run. A
 * probe that exists only in `DEV` would make the gate a statement about a build nobody uses — and
 * this one costs two integers read through a function that has no other effect.
 *
 * It reports the **census**, not the playhead, because the playhead cannot be read once the editor
 * has unmounted, and every substitute that can be read from outside advances on the broken build
 * too. See `engineCensus`.
 */
(globalThis as unknown as { cimbaloop?: unknown }).cimbaloop = { engineCensus };

/**
 * ❗**Wrapped, and this is the one place it can be.** `App` owns the route, so a boundary inside it
 * would be remounted by the very navigation a crashed page needs. See `Boundary`.
 */
createRoot(document.getElementById('root')!).render(
  <Boundary>
    <App />
  </Boundary>,
);
