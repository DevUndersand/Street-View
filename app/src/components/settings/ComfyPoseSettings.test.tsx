import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { platform } from '@/platform';
import type { ComfyPosePreset } from '@/imagegen/comfyuiTypes';
import { ComfyPoseSettings } from './ComfyPoseSettings';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ComfyPoseSettings', () => {
  it('adds, edits and removes pose presets with skeleton images', async () => {
    let poses: ComfyPosePreset[] = [];
    vi.spyOn(platform.comfyui, 'listPoses').mockImplementation(async () => poses);
    const saveSpy = vi.spyOn(platform.comfyui, 'savePose').mockImplementation(async (input) => {
      if (input.id) {
        poses = poses.map((pose) =>
          pose.id === input.id ? { ...pose, name: input.name, tag: input.tag } : pose,
        );
      } else {
        poses = [
          {
            id: 'folded_hands',
            name: input.name,
            tag: input.tag,
            imageFile: 'folded_hands.png',
            imageMime: 'image/png',
            addedAt: 1,
          },
        ];
      }
      return poses;
    });
    const deleteSpy = vi.spyOn(platform.comfyui, 'deletePose').mockImplementation(async (id) => {
      poses = poses.filter((pose) => pose.id !== id);
      return poses;
    });
    vi.spyOn(platform.comfyui, 'readPoseImage').mockResolvedValue(
      new Blob(['skeleton'], { type: 'image/png' }),
    );
    const openFolderSpy = vi
      .spyOn(platform.comfyui, 'openFolder')
      .mockResolvedValue({ ok: true, path: 'Data/ComfyUI/poses' });

    render(<ComfyPoseSettings />);
    expect(await screen.findByText(/No pose presets yet/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open poses folder' }));
    await waitFor(() => expect(openFolderSpy).toHaveBeenCalledWith({ kind: 'poses' }));

    // Missing skeleton image is rejected client-side.
    fireEvent.change(screen.getByLabelText('Pose name'), {
      target: { value: 'Folded hands' },
    });
    fireEvent.change(screen.getByLabelText('Pose tag'), {
      target: { value: 'own_hands_together' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add pose' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Choose a skeleton image (PNG, JPEG, or WebP).',
    );
    expect(saveSpy).not.toHaveBeenCalled();

    const skeleton = new File(['skeleton-bytes'], 'folded.png', { type: 'image/png' });
    const fileInput = screen.getByLabelText('Skeleton image') as HTMLInputElement;
    Object.defineProperty(fileInput, 'files', { configurable: true, value: [skeleton] });
    fireEvent.change(fileInput);
    expect(screen.getByText('Selected: folded.png')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add pose' }));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));
    expect(saveSpy.mock.calls[0]![0]).toMatchObject({
      name: 'Folded hands',
      tag: 'own_hands_together',
      image: {
        name: 'folded.png',
        mime: 'image/png',
        dataUrl: expect.stringMatching(/^data:image\/png;base64,/),
      },
    });
    expect(await screen.findByText('Folded hands')).toBeInTheDocument();
    expect(screen.getByText('own_hands_together')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'Folded hands skeleton' })).toBeInTheDocument(),
    );

    // Edit keeps the existing skeleton image when no new file is picked.
    fireEvent.click(screen.getByRole('button', { name: 'Edit pose Folded hands' }));
    fireEvent.change(screen.getByLabelText('Pose tag'), {
      target: { value: 'own_hands_together, arms_at_sides' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save pose' }));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(2));
    expect(saveSpy.mock.calls[1]![0]).toEqual({
      id: 'folded_hands',
      name: 'Folded hands',
      tag: 'own_hands_together, arms_at_sides',
    });
    expect(await screen.findByText('own_hands_together, arms_at_sides')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove pose Folded hands' }));
    await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith('folded_hands'));
    expect(await screen.findByText(/No pose presets yet/)).toBeInTheDocument();
  });
});
