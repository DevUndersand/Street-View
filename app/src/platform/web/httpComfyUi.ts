import type { MoodId } from '@/characters/bible';
import type { TimeOfDayId } from '@/city/timeOfDay';
import type {
  ComfyFolderTarget,
  ComfyGenerationJobSummary,
  ComfyPlaceBackgroundGenerationInput,
  ComfyPlaceBackgroundGenerationResult,
  ComfyPosePreset,
  ComfyPoseSaveInput,
  ComfySpriteGenerationInput,
  ComfySpriteGenerationResult,
  ComfyUiAdapter,
  ComfyUiStatus,
} from '@/imagegen/comfyuiTypes';

const COMFYUI_API_BASE = '/__sv/comfyui';

type FetchLike = typeof fetch;

async function parseStatus(response: Response, action: string): Promise<ComfyUiStatus> {
  let body: unknown = null;
  try {
    body = (await response.json()) as unknown;
  } catch {
    /* handled below */
  }
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `${action} failed (HTTP ${response.status}).`;
    throw new Error(message);
  }
  if (!body || typeof body !== 'object') {
    throw new Error(`${action} returned an unreadable response.`);
  }
  return body as ComfyUiStatus;
}

/** Browser adapter for the local Vite ComfyUI setup bridge. */
export function createHttpComfyUi(fetchImpl: FetchLike = fetch): ComfyUiAdapter {
  const request = async (
    path: string,
    init: RequestInit,
    action: string,
  ): Promise<ComfyUiStatus> => {
    let response: Response;
    try {
      response = await fetchImpl(`${COMFYUI_API_BASE}${path}`, init);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Could not reach the local ComfyUI setup service. Run the app through the local dev/preview server. (${detail})`,
      );
    }
    return parseStatus(response, action);
  };

  return {
    status(baseUrl?: string) {
      const query = baseUrl ? `?baseUrl=${encodeURIComponent(baseUrl)}` : '';
      return request(`/status${query}`, { method: 'GET' }, 'ComfyUI status');
    },
    install() {
      return request('/install', { method: 'POST' }, 'ComfyUI install');
    },
    launch() {
      return request('/launch', { method: 'POST' }, 'ComfyUI launch');
    },
    downloadModels(ids?: string[]) {
      return request(
        '/models/download',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ids ? { ids } : {}),
        },
        'Model download',
      );
    },
    installCustomNodes(ids?: string[]) {
      return request(
        '/custom-nodes/install',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ids ? { ids } : {}),
        },
        'Custom node install',
      );
    },
    async openFolder(target: ComfyFolderTarget) {
      let response: Response;
      try {
        response = await fetchImpl(`${COMFYUI_API_BASE}/open-folder`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(target),
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(
          `Could not reach the local ComfyUI setup service. Run the app through the local dev/preview server. (${detail})`,
        );
      }
      let body: unknown = null;
      try {
        body = (await response.json()) as unknown;
      } catch {
        /* handled below */
      }
      if (!response.ok) {
        const message =
          body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
            ? body.error
            : `Open folder failed (HTTP ${response.status}).`;
        throw new Error(message);
      }
      if (
        !body ||
        typeof body !== 'object' ||
        !('ok' in body) ||
        body.ok !== true ||
        !('path' in body) ||
        typeof body.path !== 'string'
      ) {
        throw new Error('Open folder returned an unreadable response.');
      }
      return { ok: true as const, path: body.path };
    },
    async listPoses() {
      const response = await fetchImpl(`${COMFYUI_API_BASE}/poses`, { method: 'GET' });
      const body = await parseJson(response, 'Pose list');
      return readPoses(body);
    },
    async savePose(input: ComfyPoseSaveInput) {
      const response = await fetchImpl(`${COMFYUI_API_BASE}/poses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const body = await parseJson(response, 'Pose save');
      return readPoses(body);
    },
    async deletePose(id: string) {
      const response = await fetchImpl(`${COMFYUI_API_BASE}/poses/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const body = await parseJson(response, 'Pose delete');
      return readPoses(body);
    },
    async readPoseImage(id: string) {
      let response: Response;
      try {
        response = await fetchImpl(`${COMFYUI_API_BASE}/poses/${encodeURIComponent(id)}/image`, {
          method: 'GET',
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(
          `Could not reach the local ComfyUI setup service. Run the app through the local dev/preview server. (${detail})`,
        );
      }
      if (!response.ok) {
        let body: unknown = null;
        try {
          body = (await response.json()) as unknown;
        } catch {
          /* handled below */
        }
        const message =
          body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
            ? body.error
            : `Pose image failed (HTTP ${response.status}).`;
        throw new Error(message);
      }
      return response.blob();
    },
    async generateSprites(input: ComfySpriteGenerationInput) {
      const startResponse = await fetchImpl(`${COMFYUI_API_BASE}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      let job = readJob(await parseJson(startResponse, 'Sprite generation'));
      const maxPolls = 1400;
      for (let polls = 0; job.phase === 'running'; polls += 1) {
        if (polls >= maxPolls) throw new Error('ComfyUI sprite generation timed out.');
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const statusResponse = await fetchImpl(
          `${COMFYUI_API_BASE}/generate/${encodeURIComponent(job.id)}`,
          { method: 'GET' },
        );
        job = readJob(await parseJson(statusResponse, 'Sprite generation status'));
      }
      if (job.phase === 'error') {
        throw new Error(job.error || job.message || 'Sprite generation failed.');
      }
      const sprites = {} as Record<MoodId, Blob>;
      for (const key of job.outputs) {
        const res = await fetchImpl(
          `${COMFYUI_API_BASE}/generate/${encodeURIComponent(job.id)}/output/${encodeURIComponent(key)}`,
          { method: 'GET' },
        );
        if (!res.ok) {
          throw new Error(`Could not download generated ${key} sprite (HTTP ${res.status}).`);
        }
        sprites[key as MoodId] = await res.blob();
      }
      return { seed: job.seed, sprites } satisfies ComfySpriteGenerationResult;
    },
    async generatePlaceBackgrounds(input: ComfyPlaceBackgroundGenerationInput) {
      const startResponse = await fetchImpl(`${COMFYUI_API_BASE}/generate-place`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      let job = readJob(await parseJson(startResponse, 'Place background generation'));
      const maxPolls = 1400;
      for (let polls = 0; job.phase === 'running'; polls += 1) {
        if (polls >= maxPolls) throw new Error('ComfyUI place background generation timed out.');
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const statusResponse = await fetchImpl(
          `${COMFYUI_API_BASE}/generate/${encodeURIComponent(job.id)}`,
          { method: 'GET' },
        );
        job = readJob(await parseJson(statusResponse, 'Place background generation status'));
      }
      if (job.phase === 'error') {
        throw new Error(job.error || job.message || 'Place background generation failed.');
      }
      const backgrounds = {} as Record<TimeOfDayId, Blob>;
      for (const key of job.outputs) {
        const res = await fetchImpl(
          `${COMFYUI_API_BASE}/generate/${encodeURIComponent(job.id)}/output/${encodeURIComponent(key)}`,
          { method: 'GET' },
        );
        if (!res.ok) {
          throw new Error(
            `Could not download generated ${key} background (HTTP ${res.status}).`,
          );
        }
        backgrounds[key as TimeOfDayId] = await res.blob();
      }
      return { seed: job.seed, backgrounds } satisfies ComfyPlaceBackgroundGenerationResult;
    },
  };
}

async function parseJson(response: Response, action: string): Promise<unknown> {
  let body: unknown = null;
  try {
    body = (await response.json()) as unknown;
  } catch {
    /* handled below */
  }
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `${action} failed (HTTP ${response.status}).`;
    throw new Error(message);
  }
  if (!body || typeof body !== 'object') {
    throw new Error(`${action} returned an unreadable response.`);
  }
  return body;
}

function readPoses(body: unknown): ComfyPosePreset[] {
  if (!body || typeof body !== 'object' || !('poses' in body) || !Array.isArray(body.poses)) {
    throw new Error('Pose list returned an unreadable response.');
  }
  return body.poses as ComfyPosePreset[];
}

function readJob(body: unknown): ComfyGenerationJobSummary {
  if (!body || typeof body !== 'object' || !('job' in body) || !body.job) {
    throw new Error('Generation response did not include a job.');
  }
  return body.job as ComfyGenerationJobSummary;
}
