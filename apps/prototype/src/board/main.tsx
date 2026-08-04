/**
 * The operator-chain board, Option A. **Kept as the control, not as the direction.**
 *
 * Played 2026-08-03 and rejected: too many clicks per musical idea, and closed-value arguments
 * walked with `‹ ›` steppers where a picker belonged. `src/loop/` is what replaced it. This stays
 * reachable at `/board.html` so the two surfaces can be compared rather than remembered.
 *
 * No `StrictMode` — its double-invoked effects would boot a second `AudioContext`.
 */
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './board.css';

createRoot(document.getElementById('root')!).render(<App />);
