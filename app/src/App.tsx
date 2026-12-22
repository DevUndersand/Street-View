import { CityScreen } from '@/components/city/CityScreen';
import { CharactersScreen } from '@/components/characters/CharactersScreen';
import { HomeScreen } from '@/components/home/HomeScreen';
import { LoadGame } from '@/components/load-game/LoadGame';
import { MainMenu } from '@/components/main-menu/MainMenu';
import { SettingsModal } from '@/components/settings/SettingsModal';
import { SetupWizard } from '@/components/setup/SetupWizard';
import { useUI } from '@/store/uiStore';

/**
 * App shell: picks the screen from the UI store. The Settings modal renders
 * above whichever screen is active.
 */
export function App() {
  const screen = useUI((s) => s.screen);
  const settingsOpen = useUI((s) => s.settingsOpen);

  let content;
  switch (screen) {
    case 'setup':
      content = <SetupWizard />;
      break;
    case 'load':
      content = <LoadGame />;
      break;
    case 'game':
      content = <HomeScreen />;
      break;
    case 'authoringCity':
      content = <CityScreen />;
      break;
    case 'authoringCharacters':
      content = <CharactersScreen />;
      break;
    case 'mainMenu':
    default:
      content = <MainMenu />;
  }

  return (
    <>
      {content}
      {settingsOpen && <SettingsModal />}
    </>
  );
}
