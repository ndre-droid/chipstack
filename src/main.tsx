import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/orbitron/500.css';
import '@fontsource/orbitron/700.css';
import '@fontsource/orbitron/900.css';
// TV skins only (phase 2). Per-skin display fonts (latin subset to keep the bundle lean): casino = serif,
// playful = rounded/chunky, pokernacht = condensed grotesk. Minimal keeps the
// system sans, sci-fi keeps Orbitron.
import '@fontsource/playfair-display/latin-600.css';
import '@fontsource/playfair-display/latin-700.css';
import '@fontsource/fredoka/latin-500.css';
import '@fontsource/fredoka/latin-600.css';
import '@fontsource/fredoka/latin-700.css';
// pokernacht = condensed broadcast grotesk. Oswald's figures are even-width, so it
// carries the ticking clock as well as the headings.
import '@fontsource/oswald/latin-400.css';
import '@fontsource/oswald/latin-500.css';
import '@fontsource/oswald/latin-600.css';
import '@fontsource/oswald/latin-700.css';
// App type: Barlow Condensed (numbers + headings, legible from 1 m) and Inter (body).
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import './design/tokens.css';
import './design/base.css';
import './design/shell.css';
import './design/controls.css';
import './design/plan.css';
import './design/sheet.css'; // the counting sheet, by hand and with the camera
import './design/features.css'; // stage 2: Chips, Table, Cash, Settings, sheets
import './design/photo.css'; // counting stacks from a photo
import './design/live-table.css'; // the players round the table, on the phone
import './design/tv.css'; // phase 2: the big screen
import './design/tv-table.css'; // the cash game's table view
import './design/tv-motion.css'; // the big screen's choreography (ring, level-up, ambient, scenes)
import './design/motion.css'; // morphs: table clock, level-up island, nav pill
import './design/theme-scifi.css'; // style: Sci-Fi (Settings → Stil)
import './design/theme-casino.css'; // style: Casino Felt
import App from './App.tsx';
import { completeSpotifyLogin } from './lib/spotify';
import ErrorBoundary from './components/ErrorBoundary.tsx';

/* The boundary sits OUTSIDE App on purpose: App mounts the store, and a state this
   build cannot load is the crash most worth surviving. See components/ErrorBoundary. */
/* A page load that is Spotify handing back a login (?code=…) trades it for tokens
   and returns to the TV screen first; every other load renders straight away. */
completeSpotifyLogin()
  .catch(() => false)
  .then((navigating) => {
    if (navigating) return;
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </StrictMode>,
    );
  });
