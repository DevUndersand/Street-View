import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { platform } from '@/platform';
import type { ComfyTaskState, ComfyUiStatus } from '@/imagegen/comfyuiTypes';
import { ComfyUiSettingsPanel } from './ComfyUiSettingsPanel';

function task(phase: ComfyTaskState['phase'], message: string): ComfyTaskState {
  return {
    phase,
    message,
    bytesDone: 0,
    bytesTotal: null,
    error: null,
    updatedAt: 1,
  };
}

function baseStatus(): ComfyUiStatus {
  return {
    baseUrl: 'http://127.0.0.1:8188',
    connected: false,
    connectionError: 'fetch failed',
    serverVersion: null,
    installed: false,
    installDir: 'Data/ComfyUI',
    launcher: null,
    installTask: null,
    models: [
      {
        id: 'checkpoint',
        label: 'Test Checkpoint',
        directory: 'checkpoints',
        filename: 'test.safetensors',
        url: 'http://example.test/test.safetensors',
        downloadable: true,
        sourceUrl: null,
        note: null,
        installed: false,
        sizeBytes: null,
        task: null,
      },
      {
        id: 'manual-lora',
        label: 'Manual LoRA',
        directory: 'loras',
        filename: 'manual.safetensors',
        downloadable: false,
        sourceUrl: 'https://example.test/manual-lora',
        note: 'Download manually.',
        installed: false,
        sizeBytes: null,
        task: null,
      },
    ],
    modelsTask: null,
    customNodes: [
      {
        id: 'test-node',
        label: 'Test Node',
        folder: 'TestNode',
        repo: 'https://example.test/test-node.git',
        sourceUrl: 'https://example.test/test-node',
        note: null,
        installed: false,
        task: null,
      },
    ],
    customNodesTask: null,
    updatedAt: 1,
  };
}

beforeEach(() => {
  vi.spyOn(platform.comfyui, 'listPoses').mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ComfyUiSettingsPanel', () => {
  it('shows setup status and wires install, launch and model download actions', async () => {
    let current = baseStatus();
    const statusSpy = vi.spyOn(platform.comfyui, 'status').mockImplementation(async () => current);
    const installSpy = vi.spyOn(platform.comfyui, 'install').mockImplementation(async () => {
      current = {
        ...current,
        installed: true,
        launcher: 'Data/ComfyUI/ComfyUI_windows_portable/run_cpu.bat',
        installTask: task('done', 'Portable ComfyUI installed.'),
      };
      return current;
    });
    const launchSpy = vi.spyOn(platform.comfyui, 'launch').mockImplementation(async () => {
      current = {
        ...current,
        connected: true,
        connectionError: null,
        serverVersion: '0.3.0',
      };
      return current;
    });
    const downloadSpy = vi
      .spyOn(platform.comfyui, 'downloadModels')
      .mockImplementation(async () => current);
    const installNodesSpy = vi
      .spyOn(platform.comfyui, 'installCustomNodes')
      .mockImplementation(async () => current);
    const openFolderSpy = vi
      .spyOn(platform.comfyui, 'openFolder')
      .mockResolvedValue({ ok: true, path: 'Data/ComfyUI/models/loras' });
    const onBaseUrlChange = vi.fn();

    render(
      <ComfyUiSettingsPanel baseUrl="http://127.0.0.1:8188" onBaseUrlChange={onBaseUrlChange} />,
    );

    await waitFor(() => expect(statusSpy).toHaveBeenCalledWith('http://127.0.0.1:8188'));
    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    expect(screen.getByText('Not installed')).toBeInTheDocument();
    expect(screen.getByText('Test Checkpoint')).toBeInTheDocument();
    expect(screen.getByText('Manual LoRA')).toBeInTheDocument();
    expect(screen.getByText('Test Node')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download & set up resources' })).toBeDisabled();
    expect(screen.getAllByText('Missing')).toHaveLength(2);
    expect(screen.getByText('Manual')).toBeInTheDocument();
    const manualLink = screen.getByRole('link', { name: 'Download page for Manual LoRA' });
    expect(manualLink).toHaveAttribute('href', 'https://example.test/manual-lora');
    expect(screen.getByRole('link', { name: 'Source page for Test Node' })).toHaveAttribute(
      'href',
      'https://example.test/test-node',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open folder for Manual LoRA' }));
    await waitFor(() =>
      expect(openFolderSpy).toHaveBeenCalledWith({ kind: 'model', id: 'manual-lora' }),
    );

    const urlInput = screen.getByLabelText('ComfyUI URL');
    fireEvent.change(urlInput, { target: { value: 'http://127.0.0.1:9000' } });
    expect(onBaseUrlChange).toHaveBeenCalledWith('http://127.0.0.1:9000');

    fireEvent.click(screen.getByRole('button', { name: 'Download & install ComfyUI' }));
    await waitFor(() => expect(installSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('button', { name: 'Launch ComfyUI' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Download & set up resources' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Launch ComfyUI' }));
    await waitFor(() => expect(launchSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Connected')).toBeInTheDocument();
    expect(screen.getByText('ComfyUI 0.3.0')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Download & set up resources' }));
    await waitFor(() => expect(downloadSpy).toHaveBeenCalledTimes(1));
    expect(installNodesSpy).toHaveBeenCalledTimes(1);
  });

  it('shows an indeterminate extraction meter without stale download bytes', async () => {
    vi.spyOn(platform.comfyui, 'status').mockResolvedValue({
      ...baseStatus(),
      installTask: {
        phase: 'extracting',
        message: 'Extracting portable ComfyUI…',
        bytesDone: 2048,
        bytesTotal: 2048,
        error: null,
        updatedAt: 1,
      },
    });
    render(
      <ComfyUiSettingsPanel baseUrl="http://127.0.0.1:8188" onBaseUrlChange={() => undefined} />,
    );
    expect(await screen.findByText('Extracting portable ComfyUI…')).toBeInTheDocument();
    expect(screen.queryByText(/100%/)).not.toBeInTheDocument();
    expect(screen.queryByText(/2\.0 KB/)).not.toBeInTheDocument();
    const meter = screen.getByRole('progressbar', { name: 'Extracting portable ComfyUI' });
    expect(meter).not.toHaveAttribute('aria-valuenow');
    expect(screen.getByText('Not installed')).toBeInTheDocument();
  });

  it('shows an error when the local setup service is unavailable', async () => {
    vi.spyOn(platform.comfyui, 'status').mockRejectedValue(
      new Error('Could not reach the local ComfyUI setup service.'),
    );
    render(
      <ComfyUiSettingsPanel baseUrl="http://127.0.0.1:8188" onBaseUrlChange={() => undefined} />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not reach the local ComfyUI setup service.',
    );
  });
});
