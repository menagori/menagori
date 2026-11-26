import './state/legacyNames';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { preloadPhysics } from './state/physics';
import { startAutoVersions } from './state/versions';
import { App } from './App';
import './styles.css';
import { canvasMeasurer, setTextMeasurer } from './core/textMeasure';
import { showPlatformKeyNames } from './ui/platformKeys';

// Text laid out letter by letter (along a path) measures its letters with the browser's fonts.
setTextMeasurer(canvasMeasurer());

// Windows and Linux: ⌘ ⌥ ⇧ in the UI text are shown as Ctrl, Alt, Shift.
showPlatformKeyNames();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// The physics engine loads when the browser is idle (it isn't needed to open the editor).
preloadPhysics();
// Automatic versions of the open project (on open, every 10 minutes of editing).
startAutoVersions();
