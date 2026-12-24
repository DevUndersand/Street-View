import { createServer, request as httpRequest, type Server } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import {
  ComfyUiService,
  handleComfyUiRequest,
  type ComfyUiConfigFile,
} from '../../../vite-plugin-comfyui';
import type { ComfyTaskState } from '@/imagegen/comfyuiTypes';

/** Minimal Node-http fetch shim (no streaming body: downloadFile uses arrayBuffer). */
function nodeFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input), 'http://127.0.0.1');
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method: init.method ?? 'GET',
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          const status = res.statusCode ?? 0;
          const headers = res.headers;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            headers: {
              get: (name: string) => {
                const value = headers[name.toLowerCase()];
                return Array.isArray(value) ? value.join(', ') : (value ?? null);
              },
            },
            text: async () => buffer.toString('utf8'),
            json: async () => JSON.parse(buffer.toString('utf8')),
            arrayBuffer: async () =>
              buffer.buffer.slice(
                buffer.byteOffset,
                buffer.byteOffset + buffer.byteLength,
              ) as ArrayBuffer,
          } as unknown as Response);
        });
      },
    );
    req.on('error', reject);
    if (typeof init.body === 'string') req.write(init.body);
    req.end();
  });
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForTask(
  service: ComfyUiService,
  pick: (status: Awaited<ReturnType<ComfyUiService['status']>>) => ComfyTaskState | null,
): Promise<ComfyTaskState> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const task = pick(await service.status());
    if (task && task.phase === 'done') return task;
    if (task && task.phase === 'error') throw new Error(task.error ?? task.message);
    await delay(10);
  }
  throw new Error('Task did not finish in time');
}

let server: Server;
let baseUrl = '';
let healthy = true;
let tempDir = '';
let historyCalls = 0;
let promptRequest: Record<string, unknown> | null = null;
const archiveBytes = zipSync({
  'ComfyUI_windows_portable/run_cpu.bat': strToU8('@echo off'),
  'ComfyUI_windows_portable/ComfyUI/main.py': strToU8('print("comfy")'),
  'ComfyUI_windows_portable/ComfyUI/models/checkpoints/.keep': strToU8(''),
});
const modelBytes = Buffer.from('model-bytes');

const generationMoods = ['neutral', 'warm', 'sad', 'angry', 'surprised', 'guarded', 'aroused'];
const outputNodeByMood: Record<string, string> = {
  neutral: '80',
  warm: '88',
  sad: '96',
  angry: '104',
  surprised: '112',
  guarded: '120',
  aroused: '128',
};

const miniWorkflow = {
  nodes: [
    { id: 4, type: 'PrimitiveStringMultiline', widgets_values_named: { value: '' } },
    { id: 5, type: 'PrimitiveStringMultiline', widgets_values_named: { value: '' } },
    { id: 6, type: 'PrimitiveStringMultiline', widgets_values_named: { value: '' } },
    { id: 9, type: 'PrimitiveString', widgets_values_named: { value: '' } },
    { id: 10, type: 'LoadImage', widgets_values_named: { image: 'folded_hands.png' } },
    { id: 11, type: 'SeedNode', widgets_values_named: { seed: 0 } },
    ...generationMoods.map((mood) => ({
      id: Number(outputNodeByMood[mood]),
      type: 'SaveImage',
      widgets_values_named: { filename_prefix: 'ComfyUI' },
    })),
  ],
  links: [],
};

const miniObjectInfo = {
  PrimitiveStringMultiline: { input: { required: { value: ['STRING', {}] } } },
  PrimitiveString: { input: { required: { value: ['STRING', {}] } } },
  LoadImage: { input: { required: { image: ['COMBO', {}] } } },
  SeedNode: { input: { required: { seed: ['INT', {}] } } },
  SaveImage: {
    input: {
      required: { images: ['IMAGE', {}] },
      optional: { filename_prefix: ['STRING', {}] },
    },
  },
};

beforeEach(async () => {
  healthy = true;
  historyCalls = 0;
  promptRequest = null;
  tempDir = await mkdtemp(path.join(tmpdir(), 'sv-comfy-'));
  server = createServer((req, res) => {
    if (req.url === '/object_info') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(miniObjectInfo));
      return;
    }
    if (req.url === '/upload/image') {
      req.resume();
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ name: 'folded_hands.png', subfolder: '', type: 'input' }));
      return;
    }
    if (req.url === '/prompt') {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        promptRequest = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
          string,
          unknown
        >;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ prompt_id: 'p_test', number: 1, node_errors: {} }));
      });
      return;
    }
    if (req.url?.startsWith('/history/p_test')) {
      historyCalls += 1;
      res.setHeader('Content-Type', 'application/json');
      if (historyCalls < 2) {
        res.end('{}');
        return;
      }
      const outputs: Record<
        string,
        { images: { filename: string; subfolder: string; type: string }[] }
      > = {};
      for (const mood of generationMoods) {
        outputs[outputNodeByMood[mood]!] = {
          images: [
            {
              filename: `${mood}.png`,
              subfolder: 'StreetView/maya_chen/everyday',
              type: 'output',
            },
          ],
        };
      }
      res.end(
        JSON.stringify({
          p_test: {
            status: { status_str: 'success', completed: true },
            outputs,
          },
        }),
      );
      return;
    }
    if (req.url?.startsWith('/view')) {
      const query = new URL(req.url, baseUrl).searchParams;
      const filename = query.get('filename') ?? '';
      res.setHeader('Content-Type', 'image/png');
      res.end(`image:${filename}`);
      return;
    }
    if (req.url?.startsWith('/system_stats')) {
      if (!healthy) {
        res.statusCode = 503;
        res.end('unavailable');
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ system: { comfyui_version: '0.9.9' } }));
      return;
    }
    if (req.url === '/ComfyUI_windows_portable.zip') {
      const buffer = Buffer.from(archiveBytes);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(buffer.length));
      res.end(buffer);
      return;
    }
    if (req.url === '/model.safetensors') {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(modelBytes.length));
      res.end(modelBytes);
      return;
    }
    res.statusCode = 404;
    res.end('missing');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(tempDir, { recursive: true, force: true });
});

function configFor(): ComfyUiConfigFile {
  return {
    baseUrl: 'http://127.0.0.1:1',
    portable: {
      url: `${baseUrl}/ComfyUI_windows_portable.zip`,
      installDir: 'Data/ComfyUI',
      launchers: ['run_cpu.bat'],
    },
    models: [
      {
        id: 'test-model',
        label: 'Test Model',
        directory: 'checkpoints',
        filename: 'test.safetensors',
        url: `${baseUrl}/model.safetensors`,
      },
      {
        id: 'manual-model',
        label: 'Manual Model',
        directory: 'loras',
        filename: 'manual.safetensors',
        sourceUrl: 'https://example.test/manual-model',
        note: 'Manual download only.',
      },
    ],
    customNodes: [
      {
        id: 'test-node',
        label: 'Test Node',
        folder: 'TestNode',
        repo: 'https://example.test/test-node.git',
        sourceUrl: 'https://example.test/test-node',
      },
    ],
  };
}

describe('ComfyUiService local setup', () => {
  it('probes ComfyUI, installs portable ComfyUI, downloads models, installs custom nodes and launches it', async () => {
    const spawned: { launcher: string; cwd: string }[] = [];
    const revealed: string[] = [];
    const installedCustomNodes: string[] = [];
    const service = new ComfyUiService({
      rootDir: tempDir,
      config: configFor(),
      fetchImpl: nodeFetch as typeof fetch,
      spawnLauncher: (launcher, cwd) => {
        spawned.push({ launcher, cwd });
      },
      installCustomNode: async (_node, targetDir) => {
        installedCustomNodes.push(targetDir);
        await mkdir(targetDir, { recursive: true });
        await writeFile(path.join(targetDir, '__init__.py'), '# test node');
      },
      revealFolder: (dir) => revealed.push(dir),
      probeTimeoutMs: 500,
    });

    const initial = await service.status(baseUrl);
    expect(initial).toMatchObject({
      connected: true,
      connectionError: null,
      serverVersion: '0.9.9',
      installed: false,
      installDir: 'Data/ComfyUI',
      launcher: null,
    });
    expect(initial.models).toHaveLength(2);
    expect(initial.models[0]).toMatchObject({
      id: 'test-model',
      downloadable: true,
      installed: false,
    });
    expect(initial.models[1]).toMatchObject({
      id: 'manual-model',
      downloadable: false,
      sourceUrl: 'https://example.test/manual-model',
      note: 'Manual download only.',
      installed: false,
    });
    expect(initial.customNodes).toHaveLength(1);
    expect(initial.customNodes[0]).toMatchObject({
      id: 'test-node',
      sourceUrl: 'https://example.test/test-node',
      installed: false,
    });

    await service.startInstall();
    const installedTask = await waitForTask(service, (status) => status.installTask);
    expect(installedTask.message).toContain('installed');
    const afterInstall = await service.status(baseUrl);
    expect(afterInstall.installed).toBe(true);
    expect(afterInstall.launcher).toBe('Data/ComfyUI/ComfyUI_windows_portable/run_cpu.bat');
    expect(
      await readFile(
        path.join(tempDir, 'Data', 'ComfyUI', 'ComfyUI_windows_portable', 'run_cpu.bat'),
        'utf8',
      ),
    ).toBe('@echo off');

    // Installing again is a no-op that keeps the installed state.
    const again = await service.startInstall();
    expect(again.installed).toBe(true);

    await service.startModelDownloads();
    const modelsTask = await waitForTask(service, (status) => status.modelsTask);
    expect(modelsTask.message).toContain('downloaded');
    const afterModels = await service.status(baseUrl);
    expect(afterModels.models[0]).toMatchObject({
      id: 'test-model',
      installed: true,
      sizeBytes: modelBytes.length,
    });
    expect(
      await readFile(
        path.join(
          tempDir,
          'Data',
          'ComfyUI',
          'ComfyUI_windows_portable',
          'ComfyUI',
          'models',
          'checkpoints',
          'test.safetensors',
        ),
      ),
    ).toEqual(modelBytes);
    // Manual models are not attempted by automatic downloads.
    expect(afterModels.models[1]).toMatchObject({ id: 'manual-model', installed: false });

    await service.startCustomNodeInstall();
    const customNodesTask = await waitForTask(service, (status) => status.customNodesTask);
    expect(customNodesTask.message).toContain('Custom node packs installed');
    const afterNodes = await service.status(baseUrl);
    expect(afterNodes.customNodes[0]).toMatchObject({ id: 'test-node', installed: true });
    expect(installedCustomNodes).toEqual([
      path.join(
        tempDir,
        'Data',
        'ComfyUI',
        'ComfyUI_windows_portable',
        'ComfyUI',
        'custom_nodes',
        'TestNode',
      ),
    ]);

    // Open folder creates the target directory and reveals it.
    const openedModelFolder = await service.openFolder({ kind: 'model', id: 'manual-model' });
    expect(openedModelFolder).toEqual({
      ok: true,
      path: 'Data/ComfyUI/ComfyUI_windows_portable/ComfyUI/models/loras',
    });
    const openedNodeFolder = await service.openFolder({ kind: 'customNode', id: 'test-node' });
    expect(openedNodeFolder.path).toBe(
      'Data/ComfyUI/ComfyUI_windows_portable/ComfyUI/custom_nodes/TestNode',
    );
    expect(revealed).toEqual([
      path.join(
        tempDir,
        'Data',
        'ComfyUI',
        'ComfyUI_windows_portable',
        'ComfyUI',
        'models',
        'loras',
      ),
      path.join(
        tempDir,
        'Data',
        'ComfyUI',
        'ComfyUI_windows_portable',
        'ComfyUI',
        'custom_nodes',
        'TestNode',
      ),
    ]);

    // Pose presets save metadata + skeleton image, can be edited and removed.
    const poseBytes = Buffer.from('pose-png-bytes');
    const savedPoses = await service.savePose({
      name: 'Folded hands',
      tag: 'own_hands_together',
      image: {
        name: 'folded.png',
        mime: 'image/png',
        dataUrl: `data:image/png;base64,${poseBytes.toString('base64')}`,
      },
    });
    expect(savedPoses).toHaveLength(1);
    expect(savedPoses[0]).toMatchObject({
      id: 'folded_hands',
      name: 'Folded hands',
      tag: 'own_hands_together',
      imageFile: 'folded_hands.png',
      imageMime: 'image/png',
    });
    expect(await service.readPoseImage('folded_hands')).toEqual({
      mime: 'image/png',
      bytes: poseBytes,
    });
    await expect(service.savePose({ name: 'No image', tag: 'arms_at_sides' })).rejects.toThrow(
      /skeleton image is required/,
    );
    const editedPoses = await service.savePose({
      id: 'folded_hands',
      name: 'Folded hands',
      tag: 'own_hands_together, standing',
    });
    expect(editedPoses[0]).toMatchObject({
      id: 'folded_hands',
      tag: 'own_hands_together, standing',
      imageFile: 'folded_hands.png',
    });
    expect(await service.readPoseImage('folded_hands')).toEqual({
      mime: 'image/png',
      bytes: poseBytes,
    });
    const poseFolder = await service.openFolder({ kind: 'poses' });
    expect(poseFolder.path).toBe('Data/ComfyUI/poses');
    expect(await service.deletePose('folded_hands')).toEqual([]);
    await expect(service.readPoseImage('folded_hands')).rejects.toThrow(/not found/i);

    // With ComfyUI offline, Launch spawns the installed launcher.
    healthy = false;
    const offline = await service.status(baseUrl);
    expect(offline.connected).toBe(false);
    expect(offline.connectionError).toBeTruthy();
    await service.launch();
    expect(spawned).toEqual([
      {
        launcher: path.join(tempDir, 'Data', 'ComfyUI', 'ComfyUI_windows_portable', 'run_cpu.bat'),
        cwd: path.join(tempDir, 'Data', 'ComfyUI', 'ComfyUI_windows_portable'),
      },
    ]);
  });

  it('feeds tags, pose tag/image and seed into the workflow and buffers all seven sprite outputs', async () => {
    const workflowPath = path.join(tempDir, 'mini-workflow.json');
    await writeFile(workflowPath, JSON.stringify(miniWorkflow));
    const service = new ComfyUiService({
      rootDir: tempDir,
      config: configFor(),
      fetchImpl: nodeFetch as typeof fetch,
      workflowPath,
      generationPollMs: 5,
      probeTimeoutMs: 500,
    });
    await service.savePose({
      name: 'Folded hands',
      tag: 'own_hands_together',
      image: {
        name: 'folded.png',
        mime: 'image/png',
        dataUrl: `data:image/png;base64,${Buffer.from('pose-bytes').toString('base64')}`,
      },
    });

    const started = await service.startSpriteGeneration({
      baseUrl,
      characterId: 'maya_chen',
      appearanceTags: 'light_pink_hair, light_blue_eyes',
      outfitId: 'everyday',
      outfitName: 'Everyday',
      outfitTags: 'black_nun_uniform, white_wimple',
      poseId: 'folded_hands',
      seed: 12345,
    });
    expect(started).toMatchObject({ phase: 'running', seed: 12345 });

    let job = service.getGenerationJob(started.id);
    for (let attempt = 0; attempt < 200 && job?.phase === 'running'; attempt += 1) {
      await delay(5);
      job = service.getGenerationJob(started.id);
    }
    expect(job?.phase).toBe('done');
    expect(job?.error).toBeNull();
    expect([...(job?.outputs ?? [])].sort()).toEqual([...generationMoods].sort());

    const prompt = promptRequest?.prompt as Record<string, { inputs: Record<string, unknown> }>;
    expect(prompt['4']!.inputs.value).toBe('light_pink_hair, light_blue_eyes');
    expect(prompt['5']!.inputs.value).toBe('maya_chen/everyday');
    expect(prompt['6']!.inputs.value).toBe('black_nun_uniform, white_wimple');
    expect(prompt['9']!.inputs.value).toBe('own_hands_together');
    expect(prompt['10']!.inputs.image).toBe('folded_hands.png');
    expect(prompt['11']!.inputs.seed).toBe(12345);

    for (const mood of generationMoods) {
      const output = service.readGenerationOutput(started.id, mood);
      expect(output.mime).toBe('image/png');
      expect(output.bytes.toString('utf8')).toBe(`image:${mood}.png`);
    }

    await expect(
      service.startSpriteGeneration({
        baseUrl,
        characterId: 'maya_chen',
        appearanceTags: '',
        outfitId: 'everyday',
        outfitName: 'Everyday',
        outfitTags: 'tags',
        poseId: 'folded_hands',
      }),
    ).rejects.toThrow(/Appearance tags are required/);
  });

  it('rejects launching/downloading models before ComfyUI is installed', async () => {
    const service = new ComfyUiService({
      rootDir: tempDir,
      config: configFor(),
      fetchImpl: nodeFetch as typeof fetch,
      probeTimeoutMs: 500,
    });
    await expect(service.launch()).rejects.toThrow(/Install ComfyUI/);
    await expect(service.startModelDownloads()).rejects.toThrow(/Install ComfyUI/);
    await expect(service.startCustomNodeInstall()).rejects.toThrow(/Install ComfyUI/);
    await expect(service.openFolder({ kind: 'customNode', id: 'missing' })).rejects.toThrow(
      /Unknown custom node/,
    );
  });

  it('serves status and method-guarded actions through the request handler', async () => {
    const service = new ComfyUiService({
      rootDir: tempDir,
      config: configFor(),
      fetchImpl: nodeFetch as typeof fetch,
      probeTimeoutMs: 500,
    });
    const apiServer = createServer((req, res) => {
      void handleComfyUiRequest(req, res, service);
    });
    await new Promise<void>((resolve) => apiServer.listen(0, '127.0.0.1', () => resolve()));
    const address = apiServer.address();
    if (!address || typeof address === 'string') throw new Error('no port');
    const apiBase = `http://127.0.0.1:${address.port}`;
    try {
      const statusRes = await nodeFetch(
        `${apiBase}/__sv/comfyui/status?baseUrl=${encodeURIComponent(baseUrl)}`,
      );
      expect(statusRes.status).toBe(200);
      const body = (await statusRes.json()) as { connected: boolean; baseUrl: string };
      expect(body.connected).toBe(true);
      expect(body.baseUrl).toBe(baseUrl);

      const wrongMethod = await nodeFetch(`${apiBase}/__sv/comfyui/install`);
      expect(wrongMethod.status).toBe(405);

      const missing = await nodeFetch(`${apiBase}/__sv/comfyui/nope`);
      expect(missing.status).toBe(404);

      const modelsRes = await nodeFetch(`${apiBase}/__sv/comfyui/models/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [] }),
      });
      expect(modelsRes.status).toBe(409);
      expect(await modelsRes.text()).toContain('Install ComfyUI');

      const poseBytes = Buffer.from('pose-endpoint-bytes');
      const savePoseRes = await nodeFetch(`${apiBase}/__sv/comfyui/poses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Hand on hip',
          tag: 'hand_on_own_hip, arm_at_side',
          image: {
            name: 'hip.png',
            mime: 'image/png',
            dataUrl: `data:image/png;base64,${poseBytes.toString('base64')}`,
          },
        }),
      });
      expect(savePoseRes.status).toBe(200);
      const savedPoseBody = (await savePoseRes.json()) as {
        poses: { id: string; name: string; tag: string }[];
      };
      expect(savedPoseBody.poses).toHaveLength(1);
      expect(savedPoseBody.poses[0]).toMatchObject({
        id: 'hand_on_hip',
        name: 'Hand on hip',
        tag: 'hand_on_own_hip, arm_at_side',
      });

      const listPoseRes = await nodeFetch(`${apiBase}/__sv/comfyui/poses`);
      expect(listPoseRes.status).toBe(200);
      expect(((await listPoseRes.json()) as { poses: unknown[] }).poses).toHaveLength(1);

      const poseImageRes = await nodeFetch(`${apiBase}/__sv/comfyui/poses/hand_on_hip/image`);
      expect(poseImageRes.status).toBe(200);
      expect(await poseImageRes.text()).toBe('pose-endpoint-bytes');

      const deletePoseRes = await nodeFetch(`${apiBase}/__sv/comfyui/poses/hand_on_hip`, {
        method: 'DELETE',
      });
      expect(deletePoseRes.status).toBe(200);
      expect(((await deletePoseRes.json()) as { poses: unknown[] }).poses).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    }
  });

  it('auto-starts ComfyUI silently on generate, waits until ready, and stops it after idle timeout', async () => {
    healthy = false;
    const launcherDir = path.join(tempDir, 'Data', 'ComfyUI', 'ComfyUI_windows_portable');
    await mkdir(path.join(launcherDir, 'ComfyUI'), { recursive: true });
    await writeFile(path.join(launcherDir, 'run_cpu.bat'), '@echo off');
    await writeFile(path.join(launcherDir, 'ComfyUI', 'main.py'), 'print("comfy")');

    const workflowPath = path.join(tempDir, 'workflow.json');
    await writeFile(workflowPath, JSON.stringify(miniWorkflow));

    let spawnedCount = 0;
    let killedCount = 0;
    const service = new ComfyUiService({
      rootDir: tempDir,
      config: { baseUrl },
      fetchImpl: nodeFetch,
      workflowPath,
      generationPollMs: 10,
      startupPollMs: 20,
      startupTimeoutMs: 2000,
      idleTimeoutMs: 120,
      spawnLauncher: () => {
        spawnedCount += 1;
        setTimeout(() => {
          healthy = true;
        }, 30);
        return {
          kill: () => {
            killedCount += 1;
          },
        };
      },
    });

    await service.savePose({
      name: 'Folded hands',
      tag: 'own_hands_together',
      image: {
        name: 'pose.png',
        mime: 'image/png',
        dataUrl: `data:image/png;base64,${Buffer.from('pose').toString('base64')}`,
      },
    });

    const job = await service.startSpriteGeneration({
      characterId: 'maya',
      appearanceTags: 'dark_hair',
      outfitId: 'default',
      outfitName: 'Default',
      outfitTags: 'red_dress',
      poseId: 'folded_hands',
      seed: 12,
    });
    expect(spawnedCount).toBe(1);
    expect(job.phase).toBe('running');

    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (service.getGenerationJob(job.id)?.phase === 'done') break;
      await delay(20);
    }
    expect(service.getGenerationJob(job.id)?.phase).toBe('done');
    expect(killedCount).toBe(0);

    await delay(220);
    expect(killedCount).toBe(1);
  });

  it('validates the shipped place background workflow JSON and patches inputs cleanly', async () => {
    const workflowPath = path.resolve(
      process.cwd(),
      'config',
      'comfyui',
      'StreetViewPlaceBackgrounds.workflow.json',
    );
    const wf = JSON.parse(await readFile(workflowPath, 'utf8')) as {
      nodes: { id: number; type: string; inputs: { name: string; link: number | null }[]; outputs: { links: number[] }[] }[];
      links: [number, number, number, number, number, string][];
    };
    const nodeIds = new Set(wf.nodes.map((node) => node.id));
    for (const id of [1, 2, 3, 11, 12, 30, 66, 76, 86]) {
      expect(nodeIds.has(id)).toBe(true);
    }
    const linkIds = new Set(wf.links.map((link) => link[0]));
    for (const [linkId, fromId, fromSlot, toId] of wf.links) {
      expect(nodeIds.has(fromId)).toBe(true);
      expect(nodeIds.has(toId)).toBe(true);
      const fromNode = wf.nodes.find((node) => node.id === fromId)!;
      expect(fromNode.outputs[fromSlot]?.links).toContain(linkId);
    }
    for (const node of wf.nodes) {
      for (const inp of node.inputs) {
        if (inp.link !== null) expect(linkIds.has(inp.link)).toBe(true);
      }
    }

    const placeOutputNodes: Record<string, string> = {
      morning: '76',
      afternoon: '66',
      evening: '86',
    };
    const miniPlaceWorkflow = {
      nodes: [
        { id: 1, type: 'PrimitiveString', widgets_values_named: { value: '' } },
        { id: 2, type: 'PrimitiveStringMultiline', widgets_values_named: { value: '' } },
        { id: 3, type: 'SeedNode', widgets_values_named: { seed: 0 } },
        {
          id: 11,
          type: 'LoraLoader',
          widgets_values_named: {
            lora_name: 'haiz_ai_illu.safetensors',
            strength_model: 0.35,
            strength_clip: 0.35,
          },
        },
        ...Object.values(placeOutputNodes).map((id) => ({
          id: Number(id),
          type: 'SaveImage',
          widgets_values_named: { filename_prefix: 'StreetView/Places' },
        })),
      ],
      links: [],
    };
    const miniPlaceObjectInfo = {
      ...miniObjectInfo,
      LoraLoader: {
        input: {
          required: {
            lora_name: ['COMBO', {}],
            strength_model: ['FLOAT', {}],
            strength_clip: ['FLOAT', {}],
          },
        },
      },
    };
    const placeWorkflowFile = path.join(tempDir, 'place.workflow.json');
    await writeFile(placeWorkflowFile, JSON.stringify(miniPlaceWorkflow));

    let capturedPrompt: Record<string, { inputs: Record<string, unknown> }> | null = null;
    const placeServer = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/system_stats') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ system: { comfyui_version: '0.3.0' } }));
        return;
      }
      if (url.pathname === '/object_info') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(miniPlaceObjectInfo));
        return;
      }
      if (url.pathname === '/prompt' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            prompt: Record<string, { inputs: Record<string, unknown> }>;
          };
          capturedPrompt = parsed.prompt;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ prompt_id: 'place_job_1', node_errors: {} }));
        });
        return;
      }
      if (url.pathname === '/history/place_job_1') {
        res.setHeader('Content-Type', 'application/json');
        const outputs: Record<string, { images: { filename: string; subfolder: string; type: string }[] }> = {};
        for (const [slot, nodeId] of Object.entries(placeOutputNodes)) {
          outputs[nodeId] = {
            images: [{ filename: `${slot}.png`, subfolder: 'StreetView/Places/corner_cafe', type: 'output' }],
          };
        }
        res.end(JSON.stringify({ place_job_1: { status: { completed: true }, outputs } }));
        return;
      }
      if (url.pathname === '/view') {
        res.setHeader('Content-Type', 'image/png');
        res.end(Buffer.from(`bg:${url.searchParams.get('filename')}`));
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => placeServer.listen(0, '127.0.0.1', resolve));
    const addr = placeServer.address() as { port: number };
    const placeBaseUrl = `http://127.0.0.1:${addr.port}`;
    try {
      const service = new ComfyUiService({
        rootDir: tempDir,
        placeWorkflowPath: placeWorkflowFile,
        generationPollMs: 5,
        fetchImpl: nodeFetch,
        config: { baseUrl: placeBaseUrl, models: [], customNodes: [] },
      });
      const started = await service.startPlaceBackgroundGeneration({
        placeId: 'corner_cafe',
        environmentTags: 'cozy corner cafe, wooden tables',
        loraStrength: 0.4,
        seed: 777,
      });
      expect(capturedPrompt).not.toBeNull();
      expect(capturedPrompt!['1']!.inputs.value).toBe('corner_cafe');
      expect(capturedPrompt!['2']!.inputs.value).toBe('cozy corner cafe, wooden tables');
      expect(capturedPrompt!['3']!.inputs.seed).toBe(777);
      expect(capturedPrompt!['11']!.inputs.strength_model).toBe(0.4);
      expect(capturedPrompt!['11']!.inputs.strength_clip).toBe(0.4);

      for (let attempt = 0; attempt < 50; attempt += 1) {
        if (service.getGenerationJob(started.id)?.phase === 'done') break;
        await delay(10);
      }
      const done = service.getGenerationJob(started.id);
      expect(done?.phase).toBe('done');
      expect(done?.outputs.sort()).toEqual(['afternoon', 'evening', 'morning']);
      expect(service.readGenerationOutput(started.id, 'evening').bytes.toString()).toBe(
        'bg:evening.png',
      );
    } finally {
      await new Promise<void>((resolve) => placeServer.close(() => resolve()));
    }
  });
});
