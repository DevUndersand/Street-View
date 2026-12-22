import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDefaultCity } from '@/city/city';
import {
  clearSetupSession,
  loadSetupSession,
  saveSetupSession,
} from '@/repositories/setupSessionRepo';
import { createSetupDraft } from '@/wizard/setup';
import { MainMenu } from './MainMenu';
import { useGame, type SaveCardData } from '@/store/gameStore';
import { useUI } from '@/store/uiStore';

function saveSetupFixture(): void {
  const city = createDefaultCity(1);
  saveSetupSession({
    draft: createSetupDraft(city, [], 1),
    stepIndex: 2,
    focusedPlaceId: null,
    selectedCastId: null,
    generateDone: false,
    completedTaskIds: [],
  });
}

function makeSave(overrides: Partial<SaveCardData> = {}): SaveCardData {
  return {
    id: 'save-1',
    title: 'A Lamp in the Window',
    protagonist: 'Wren',
    place: 'Maple Street Flat',
    cash: 640,
    excerpt: 'Rain taps the sill while the kettle clicks off.',
    cast: [{ name: 'Maya', mood: 'warm', affinity: 4, attraction: 1 }],
    updatedAt: Date.now() - 5 * 60_000,
    ...overrides,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  clearSetupSession();
  useGame.setState({
    library: { places: 0, characters: 0 },
    recentSaves: [],
    activeSaveId: null,
  });
  useUI.setState({ engineConnected: false, busy: false, screen: 'mainMenu' });
});

describe('MainMenu', () => {
  it('shows the title, primary actions and empty state when there are no saves', () => {
    useGame.setState({ library: { places: 7, characters: 4 } });
    render(<MainMenu />);

    expect(screen.getByRole('heading', { level: 1, name: 'Street View' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'New Game' })).toBeEnabled();

    expect(screen.getByRole('button', { name: 'Load Game (0 saves)' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'City' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Characters' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Codex (reserved)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Settings (engine not connected)' })).toBeEnabled();

    expect(screen.getByText('No saved stories yet')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();

    // Load Game opens the full saved-games screen even when there are no saves.
    fireEvent.click(screen.getByRole('button', { name: 'Load Game (0 saves)' }));
    expect(useUI.getState().screen).toBe('load');
  });

  it('shows Resume New Game only when a wizard session is saved; New Game starts fresh and clears it', () => {
    const first = render(<MainMenu />);
    expect(screen.queryByRole('button', { name: 'Resume New Game' })).not.toBeInTheDocument();
    first.unmount();

    saveSetupFixture();
    const menu = render(<MainMenu />);
    const resume = screen.getByRole('button', { name: 'Resume New Game' });
    expect(resume).toBeEnabled();
    // Resume keeps the saved session for SetupWizard to load.
    fireEvent.click(resume);
    expect(useUI.getState().screen).toBe('setup');
    expect(loadSetupSession()).not.toBeNull();
    menu.unmount();

    useUI.setState({ screen: 'mainMenu' });
    render(<MainMenu />);
    // New Game starts a fresh setup and clears the saved session.
    fireEvent.click(screen.getByRole('button', { name: 'New Game' }));
    expect(useUI.getState().screen).toBe('setup');
    expect(loadSetupSession()).toBeNull();
  });

  it('lists at most three recent saves and Continue loads the most recent save', () => {
    const now = Date.now();
    const saves = [
      makeSave({ id: 'b', title: 'Save B', ended: true, updatedAt: now - 120_000 }),
      makeSave({ id: 'a', title: 'Save A', latest: true, updatedAt: now - 60_000 }),
      makeSave({ id: 'c', title: 'Save C', midChoice: true, updatedAt: now - 180_000 }),
      makeSave({ id: 'd', title: 'Save D', updatedAt: now - 240_000 }),
    ];
    // An older save is marked active, but Continue must pick the most recently updated save.
    useGame.setState({ recentSaves: saves, activeSaveId: 'c' });
    useUI.setState({ engineConnected: true });
    render(<MainMenu />);

    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Load Game (4 saves)' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Settings (engine connected)' })).toBeInTheDocument();

    expect(screen.getByText('Save A')).toBeInTheDocument();
    expect(screen.getByText('Save B')).toBeInTheDocument();
    expect(screen.getByText('Save C')).toBeInTheDocument();
    expect(screen.queryByText('Save D')).not.toBeInTheDocument();
    expect(screen.queryByText('No saved stories yet')).not.toBeInTheDocument();

    // Continue marks the most recent save active and opens its home screen.
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(useUI.getState().screen).toBe('game');
    expect(useGame.getState().activeSaveId).toBe('a');
  });

  it('renders save card details: badges, metadata, excerpt, cast affinity and timestamp', () => {
    useGame.setState({
      recentSaves: [
        makeSave({
          latest: true,
          midChoice: true,
          updatedAt: Date.now() - 2 * 60 * 60_000,
        }),
      ],
    });
    render(<MainMenu />);

    const card = screen.getByRole('article', { name: 'Save: A Lamp in the Window' });
    expect(card).toHaveTextContent('Latest save');
    expect(card).toHaveTextContent('Mid-choice');
    expect(card).not.toHaveTextContent('Ended');
    expect(card).toHaveTextContent('Wren');
    expect(card).toHaveTextContent('Maple Street Flat');
    expect(card).not.toHaveTextContent('Turn');
    expect(card).toHaveTextContent('$640');
    expect(card).toHaveTextContent('Rain taps the sill');
    expect(card).toHaveTextContent('Maya');
    expect(card).toHaveTextContent('+4');
    expect(card).toHaveTextContent('2h ago');
    expect(within(card).getByRole('button', { name: 'Continue this save' })).toBeEnabled();
  });

  it('continues the specific save whose card button was clicked', () => {
    const now = Date.now();
    useGame.setState({
      recentSaves: [
        makeSave({
          id: 'save-newest',
          title: 'Save Newest',
          latest: true,
          updatedAt: now - 60_000,
        }),
        makeSave({ id: 'save-older', title: 'Save Older', updatedAt: now - 180_000 }),
      ],
      activeSaveId: null,
    });
    render(<MainMenu />);

    const olderCard = screen.getByRole('article', { name: 'Save: Save Older' });
    fireEvent.click(within(olderCard).getByRole('button', { name: 'Continue this save' }));
    expect(useGame.getState().activeSaveId).toBe('save-older');
    expect(useUI.getState().screen).toBe('game');
  });

  it('disables menu actions while an operation is running', () => {
    useGame.setState({ recentSaves: [makeSave()] });
    saveSetupFixture();
    useUI.setState({ busy: true });
    render(<MainMenu />);

    expect(screen.getByRole('button', { name: 'Resume New Game' })).toBeInTheDocument();
    for (const button of screen.getAllByRole('button')) {
      expect(button).toBeDisabled();
    }
    expect(screen.getByRole('status')).toHaveTextContent('Working…');
  });
});
