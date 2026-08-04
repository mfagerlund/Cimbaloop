/** No `StrictMode` — its double-invoked effects would boot a second `AudioContext`. */
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './loop.css';

createRoot(document.getElementById('root')!).render(<App />);
