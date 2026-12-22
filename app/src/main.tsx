import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { bootApp } from './boot';
import { listGameSaves, loadActiveSaveId, saveCardFromSave } from './repositories/saveRepo';
import { useCity } from './store/cityStore';
import { useCharacters } from './store/charactersStore';
import { useGame } from './store/gameStore';
import './styles/tokens.css';
import './styles/global.css';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Street View: #root element not found');

bootApp();
// Load the shared libraries (city places + character folders) in the
// background so the Main Menu's library counts are current; the editor screens
// show any load errors themselves.
void useCity.getState().load();
void useCharacters.getState().load();
// Load the save database into the Main Menu (recent saves + active save id).
void (async () => {
  const saves = await listGameSaves();
  const storedActive = await loadActiveSaveId();
  const activeId =
    storedActive && saves.some((save) => save.id === storedActive)
      ? storedActive
      : (saves[0]?.id ?? null);
  useGame.getState().setRecentSaves(saves.map(saveCardFromSave));
  useGame.getState().setActiveSaveId(activeId);
})();

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
