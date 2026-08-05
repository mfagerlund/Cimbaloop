/** No `StrictMode` — the same reason as the editor's own entry: a second `AudioContext`. */
import { createRoot } from 'react-dom/client';
import { Soak } from './Soak.tsx';
import '../loop/loop.css';
import './soak.css';

createRoot(document.getElementById('root')!).render(<Soak />);
