/**
 * Street View — local ComfyUI setup bridge.
 *
 * Served at /__sv/comfyui by the Vite dev/preview server so the browser app can
 * inspect a local ComfyUI instance, download/extract the portable ComfyUI
 * install into Data/ComfyUI, launch it, and download the configured required
 * models without running into browser CORS limitations.
 */
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import type { Plugin } from 'vite';
import type {
  ComfyCustomNodeConfig,
  ComfyCustomNodeStatus,
  ComfyFolderTarget,
  ComfyGenerationJobSummary,
  ComfyModelConfig,
  ComfyModelStatus,
  ComfyPlaceBackgroundGenerationInput,
  ComfyPosePreset,
  ComfyPoseSaveInput,
  ComfySpriteGenerationInput,
  ComfyTaskPhase,
  ComfyTaskState,
  ComfyUiStatus,
} from './src/imagegen/comfyuiTypes';

export const COMFYUI_API_BASE = '/__sv/comfyui';

const DEFAULT_BASE_URL = 'http://127.0.0.1:8188';
const DEFAULT_INSTALL_DIR = 'Data/ComfyUI';
const DEFAULT_LAUNCHERS = ['run_nvidia_gpu.bat', 'run_cpu.bat'];
const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_STARTUP_TIMEOUT_MS = 90 * 1000;
const DEFAULT_STARTUP_POLL_MS = 1000;
const DEFAULT_PORTABLE_URL =
  'https://github.com/Comfy-Org/ComfyUI/releases/latest/download/ComfyUI_windows_portable_nvidia.7z';
const ACTIVE_PHASES: readonly ComfyTaskPhase[] = ['queued', 'downloading', 'extracting'];
const MAX_BODY_BYTES = 12 * 1024 * 1024;
const SAFE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9%._ -]{0,160}$/;
const POSE_ID_RE = /^[a-z][a-z0-9_]{0,47}$/;
const POSE_NAME_MAX = 80;
const POSE_TAG_MAX = 400;
const POSE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const POSE_IMAGE_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
};
const WORKFLOW_INPUTS = {
  appearance: '4',
  outfitName: '5',
  outfitTags: '6',
  poseTags: '9',
  poseImage: '10',
  seed: '11',
} as const;
const WORKFLOW_OUTPUTS = {
  neutral: '80',
  warm: '88',
  sad: '96',
  angry: '104',
  surprised: '112',
  guarded: '120',
  aroused: '128',
} as const;
const BASE_FRAME_NODE = '70';
type SpriteMood = keyof typeof WORKFLOW_OUTPUTS;
const PLACE_WORKFLOW_INPUTS = {
  placeId: '1',
  environmentTags: '2',
  seed: '3',
  lora: '11',
} as const;
const PLACE_WORKFLOW_OUTPUTS = {
  morning: '76',
  afternoon: '66',
  evening: '86',
} as const;
const DEFAULT_PLACE_LORA_STRENGTH = 0.2;
type PlaceSlot = keyof typeof PLACE_WORKFLOW_OUTPUTS;

export interface ComfyUiPortableConfig {
  url: string;
  installDir: string;
  launchers?: string[];
  filename?: string;
}

export interface ComfyUiConfigFile {
  baseUrl: string;
  portable: ComfyUiPortableConfig;
  models: ComfyModelConfig[];
  customNodes: ComfyCustomNodeConfig[];
}

export interface ManagedLauncherHandle {
  kill(): void;
  onExit?: (listener: () => void) => void;
}

export interface ComfyUiServiceOptions {
  /** App root folder (contains config/ and Data/). */
  rootDir: string;
  /** Optional override for config/comfyui.json. */
  configPath?: string;
  /** In-memory config override (used by tests). */
  config?: Partial<ComfyUiConfigFile>;
  fetchImpl?: typeof fetch;
  extractArchive?: (archivePath: string, destination: string, archiveName: string) => Promise<void>;
  spawnLauncher?: (launcherPath: string, cwd: string) => ManagedLauncherHandle | void;
  installCustomNode?: (
    node: ComfyCustomNodeConfig,
    targetDir: string,
    pythonExe: string | null,
  ) => Promise<void>;
  revealFolder?: (dir: string) => void;
  posesDir?: string;
  workflowPath?: string;
  placeWorkflowPath?: string;
  generationPollMs?: number;
  probeTimeoutMs?: number;
  /** How long an auto-started ComfyUI stays running after the last job (default 5 min). */
  idleTimeoutMs?: number;
  /** Max time to wait for ComfyUI to come online after auto-starting it (default 90s). */
  startupTimeoutMs?: number;
  /** Poll interval while waiting for ComfyUI to finish booting (default 1s). */
  startupPollMs?: number;
}

export type ComfyUiPluginOptions = Omit<ComfyUiServiceOptions, 'rootDir'> & { rootDir?: string };

export class ComfyUiHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ComfyUiHttpError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeBaseUrl(raw: unknown, fallback: string): string {
  const value = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  if (!value || !/^https?:\/\//i.test(value)) return fallback;
  return value;
}

function safeSegment(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..' || trimmed.includes('..')) return null;
  if (!SAFE_SEGMENT_RE.test(trimmed)) return null;
  return trimmed;
}

function safeModelDirectory(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('/') || trimmed.endsWith('/') || trimmed.includes('\\')) {
    return null;
  }
  if (trimmed.includes('..')) return null;
  const segments = trimmed.split('/');
  if (segments.length === 0 || segments.some((segment) => !safeSegment(segment))) return null;
  return segments.join('/');
}

function httpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function noteText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 300) : undefined;
}

function normalizeModels(raw: unknown): ComfyModelConfig[] {
  if (!Array.isArray(raw)) return [];
  const models: ComfyModelConfig[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim() : id;
    const directory = safeModelDirectory(item.directory);
    const filename = safeSegment(item.filename);
    const url = httpUrl(item.url);
    const sourceUrl = httpUrl(item.sourceUrl);
    if (!id || seen.has(id) || !directory || !filename || (!url && !sourceUrl)) continue;
    seen.add(id);
    const note = noteText(item.note);
    models.push({
      id,
      label,
      directory,
      filename,
      ...(url ? { url } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(note ? { note } : {}),
    });
  }
  return models;
}

function normalizeCustomNodes(raw: unknown): ComfyCustomNodeConfig[] {
  if (!Array.isArray(raw)) return [];
  const nodes: ComfyCustomNodeConfig[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim() : id;
    const folder = safeSegment(item.folder);
    const repo = httpUrl(item.repo);
    const sourceUrl = httpUrl(item.sourceUrl) ?? repo;
    if (!id || seen.has(id) || !folder || (!repo && !sourceUrl)) continue;
    seen.add(id);
    const note = noteText(item.note);
    nodes.push({
      id,
      label,
      folder,
      ...(repo ? { repo } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
      ...(note ? { note } : {}),
    });
  }
  return nodes;
}

export function normalizeComfyUiConfig(raw: unknown): ComfyUiConfigFile {
  const src = isRecord(raw) ? raw : {};
  const portableRaw = isRecord(src.portable) ? src.portable : {};
  const launchers = Array.isArray(portableRaw.launchers)
    ? portableRaw.launchers.filter(
        (name): name is string => typeof name === 'string' && name.trim().length > 0,
      )
    : DEFAULT_LAUNCHERS;
  const filename =
    typeof portableRaw.filename === 'string' && portableRaw.filename.trim()
      ? portableRaw.filename.trim()
      : undefined;
  return {
    baseUrl: normalizeBaseUrl(src.baseUrl, DEFAULT_BASE_URL),
    portable: {
      url:
        typeof portableRaw.url === 'string' && /^https?:\/\//i.test(portableRaw.url.trim())
          ? portableRaw.url.trim()
          : DEFAULT_PORTABLE_URL,
      installDir:
        typeof portableRaw.installDir === 'string' && portableRaw.installDir.trim()
          ? portableRaw.installDir.trim()
          : DEFAULT_INSTALL_DIR,
      launchers: launchers.length > 0 ? launchers : DEFAULT_LAUNCHERS,
      ...(filename ? { filename } : {}),
    },
    models: normalizeModels(src.models),
    customNodes: normalizeCustomNodes(src.customNodes),
  };
}

function loadConfigFile(configPath: string): unknown {
  try {
    return JSON.parse(readFileSync(configPath, 'utf8')) as unknown;
  } catch {
    return {};
  }
}

function createTask(phase: ComfyTaskPhase = 'idle', message = ''): ComfyTaskState {
  return {
    phase,
    message,
    bytesDone: 0,
    bytesTotal: null,
    error: null,
    updatedAt: Date.now(),
  };
}

function updateTask(task: ComfyTaskState, patch: Partial<ComfyTaskState>): void {
  Object.assign(task, patch, { updatedAt: Date.now() });
}

function copyTask(task: ComfyTaskState | null): ComfyTaskState | null {
  return task ? { ...task } : null;
}

function isActiveTask(task: ComfyTaskState | null): boolean {
  return Boolean(task && ACTIVE_PHASES.includes(task.phase));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fileNameFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    const base = path.posix.basename(pathname);
    return base || 'ComfyUI_windows_portable.7z';
  } catch {
    return 'ComfyUI_windows_portable.7z';
  }
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function findFileInTree(
  dir: string,
  names: readonly string[],
  maxDepth: number,
): Promise<string | null> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  for (const entry of entries) {
    if (entry.isFile() && wanted.has(entry.name.toLowerCase())) return path.join(dir, entry.name);
  }
  if (maxDepth <= 0) return null;
  const childDirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => !name.startsWith('.'))
    .sort();
  for (const child of childDirs) {
    const found = await findFileInTree(path.join(dir, child), names, maxDepth - 1);
    if (found) return found;
  }
  return null;
}

async function findModelsDir(dir: string, maxDepth = 4): Promise<string | null> {
  if (
    path.basename(dir).toLowerCase() === 'models' &&
    path.basename(path.dirname(dir)).toLowerCase() === 'comfyui'
  ) {
    return dir;
  }
  if (maxDepth <= 0) return null;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const found = await findModelsDir(path.join(dir, entry.name), maxDepth - 1);
    if (found) return found;
  }
  return null;
}

async function extractZip(archivePath: string, destination: string): Promise<void> {
  const bytes = new Uint8Array(await readFile(archivePath));
  const files = unzipSync(bytes);
  const root = path.resolve(destination);
  for (const [entryName, data] of Object.entries(files)) {
    const normalized = entryName.replace(/\\/g, '/');
    if (!normalized || normalized.endsWith('/')) continue;
    const target = path.resolve(root, normalized);
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
      throw new Error('Archive contains an unsafe path.');
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }
}

function runCommand(
  command: string,
  args: string[],
  cwd?: string,
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stderr }));
  });
}

async function runCommandChecked(command: string, args: string[], cwd?: string): Promise<void> {
  const result = await runCommand(command, args, cwd);
  if (result.code !== 0) {
    throw new Error(
      `${command} failed (exit ${result.code})${result.stderr.trim() ? `: ${result.stderr.trim()}` : ''}`,
    );
  }
}

async function defaultInstallCustomNode(
  node: ComfyCustomNodeConfig,
  targetDir: string,
  pythonExe: string | null,
): Promise<void> {
  if (!node.repo) throw new Error(`No repository configured for ${node.label}.`);
  await rm(targetDir, { recursive: true, force: true });
  await mkdir(path.dirname(targetDir), { recursive: true });
  await runCommandChecked('git', ['clone', '--depth', '1', node.repo, targetDir]);
  const requirements = path.join(targetDir, 'requirements.txt');
  if ((await pathExists(requirements)) && pythonExe && (await pathExists(pythonExe))) {
    await runCommandChecked(pythonExe, ['-m', 'pip', 'install', '-r', requirements], targetDir);
  }
}

function poseFileName(id: string, extension: string): string {
  return `${id}.${extension}`;
}

function parsePoseImageData(dataUrl: string): { bytes: Buffer; ext: string; mime: string } {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    dataUrl.trim(),
  );
  if (!match) throw new ComfyUiHttpError(400, 'Choose a PNG, JPEG, or WebP skeleton image.');
  const mime = match[1]!.toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1]!.toLowerCase();
  const ext = POSE_IMAGE_EXT[mime];
  if (!ext) throw new ComfyUiHttpError(400, 'Choose a PNG, JPEG, or WebP skeleton image.');
  const bytes = Buffer.from(match[2]!.replace(/\s+/g, ''), 'base64');
  if (bytes.length === 0) throw new ComfyUiHttpError(400, 'The skeleton image is empty.');
  if (bytes.length > POSE_IMAGE_MAX_BYTES) {
    throw new ComfyUiHttpError(400, 'The skeleton image must be 8 MB or smaller.');
  }
  return { bytes, ext, mime };
}

function poseSlug(name: string, taken: ReadonlySet<string>): string {
  let base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!base) base = 'pose';
  if (!/^[a-z]/.test(base)) base = `pose_${base}`;
  base = base.replace(/_+/g, '_').slice(0, 48);
  if (!base || !POSE_ID_RE.test(base)) base = 'pose';
  let id = base;
  let n = 2;
  while (taken.has(id)) {
    const suffix = `_${n++}`;
    id = `${base.slice(0, 48 - suffix.length)}${suffix}`;
  }
  return id;
}

function openFolderInFileManager(dir: string): void {
  const command =
    process.platform === 'win32'
      ? 'explorer.exe'
      : process.platform === 'darwin'
        ? 'open'
        : 'xdg-open';
  try {
    const child = spawn(command, [dir], { detached: true, stdio: 'ignore' });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    /* file manager unavailable */
  }
}

async function extract7z(archivePath: string, destination: string): Promise<void> {
  const candidates: { command: string; args: string[] }[] = [
    { command: '7z', args: ['x', archivePath, `-o${destination}`, '-y'] },
    { command: '7za', args: ['x', archivePath, `-o${destination}`, '-y'] },
    { command: '7zr', args: ['x', archivePath, `-o${destination}`, '-y'] },
  ];
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
    candidates.push({
      command: path.join(programFiles, '7-Zip', '7z.exe'),
      args: ['x', archivePath, `-o${destination}`, '-y'],
    });
    candidates.push({
      command: path.join(programFilesX86, '7-Zip', '7z.exe'),
      args: ['x', archivePath, `-o${destination}`, '-y'],
    });
  }
  candidates.push({ command: 'tar', args: ['-xf', archivePath, '-C', destination] });

  const errors: string[] = [];
  for (const candidate of candidates) {
    try {
      const result = await runCommand(candidate.command, candidate.args);
      if (result.code === 0) return;
      errors.push(`${candidate.command}: ${result.stderr.trim() || `exit ${result.code}`}`);
    } catch (error) {
      errors.push(`${candidate.command}: ${errorMessage(error)}`);
    }
  }
  throw new Error(
    `Could not extract the .7z archive. Install 7-Zip or add 7z to PATH. ${errors[0] ?? ''}`.trim(),
  );
}

async function defaultExtractArchive(
  archivePath: string,
  destination: string,
  archiveName: string,
): Promise<void> {
  await mkdir(destination, { recursive: true });
  if (archiveName.toLowerCase().endsWith('.zip')) {
    await extractZip(archivePath, destination);
    return;
  }
  await extract7z(archivePath, destination);
}

function killProcessTree(pid: number | undefined, fallbackKill: () => void): void {
  if (process.platform === 'win32' && typeof pid === 'number' && pid > 0) {
    try {
      const killer = spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.on('error', () => {
        try {
          fallbackKill();
        } catch {
          /* ignore */
        }
      });
      killer.unref();
      return;
    } catch {
      /* fall through */
    }
  }
  try {
    fallbackKill();
  } catch {
    /* ignore */
  }
}

function findPortableRoot(startDir: string): string | null {
  let dir = startDir;
  for (let depth = 0; depth < 3; depth += 1) {
    if (
      existsSync(path.join(dir, 'python_embeded', 'python.exe')) &&
      existsSync(path.join(dir, 'ComfyUI', 'main.py'))
    ) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function defaultSpawnLauncher(launcherPath: string, cwd: string): ManagedLauncherHandle {
  // Prefer launching portable ComfyUI's python.exe directly so Windows never pops up
  // a cmd.exe console window or stalls on the .bat file's trailing `pause`.
  const portableRoot = findPortableRoot(cwd);
  let child;
  if (portableRoot) {
    const pythonExe = path.join(portableRoot, 'python_embeded', 'python.exe');
    const isCpu = path.basename(launcherPath).toLowerCase().includes('cpu');
    const args = ['-s', path.join('ComfyUI', 'main.py')];
    if (isCpu) args.push('--cpu');
    args.push('--windows-standalone-build', '--disable-auto-launch');
    child = spawn(pythonExe, args, {
      cwd: portableRoot,
      stdio: 'ignore',
      windowsHide: true,
    });
  } else if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(launcherPath)) {
    child = spawn('cmd.exe', ['/d', '/c', launcherPath], {
      cwd,
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    child = spawn(launcherPath, [], {
      cwd,
      stdio: 'ignore',
      windowsHide: true,
    });
  }
  child.on('error', () => undefined);
  child.unref();
  return {
    kill: () => killProcessTree(child.pid, () => child.kill()),
    onExit: (listener) => {
      child.once('exit', listener);
      child.once('error', listener);
    },
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      size += buffer.length;
      if (size > MAX_BODY_BYTES) {
        reject(new ComfyUiHttpError(413, 'Payload too large.'));
        req.destroy();
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function safeOutputPart(value: string, fallback: string): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

interface GenerationOutputBuffer {
  filename: string;
  mime: string;
  bytes: Buffer;
}

interface GenerationJobState {
  id: string;
  phase: 'running' | 'done' | 'error';
  message: string;
  error: string | null;
  outputs: Record<string, GenerationOutputBuffer>;
  seed: number;
  createdAt: number;
}

/** Stateful local ComfyUI setup + connection service. */
export class ComfyUiService {
  private readonly rootDir: string;
  private readonly config: ComfyUiConfigFile;
  private readonly installDir: string;
  private readonly displayInstallDir: string;
  private readonly posesDir: string;
  private readonly fetchImpl: typeof fetch;
  private readonly extractArchive: typeof defaultExtractArchive;
  private readonly spawnLauncher: (
    launcherPath: string,
    cwd: string,
  ) => ManagedLauncherHandle | void;
  private readonly installCustomNode: (
    node: ComfyCustomNodeConfig,
    targetDir: string,
    pythonExe: string | null,
  ) => Promise<void>;
  private readonly revealFolder: (dir: string) => void;
  private readonly workflowPath: string;
  private readonly placeWorkflowPath: string;
  private readonly generationPollMs: number;
  private readonly probeTimeoutMs: number;
  private readonly idleTimeoutMs: number;
  private readonly startupTimeoutMs: number;
  private readonly startupPollMs: number;

  private managedProcess: ManagedLauncherHandle | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private launchPromise: Promise<void> | null = null;

  private installTask: ComfyTaskState | null = null;
  private installRunning = false;
  private modelsTask: ComfyTaskState | null = null;
  private modelsRunning = false;
  private readonly modelTasks = new Map<string, ComfyTaskState>();
  private customNodesTask: ComfyTaskState | null = null;
  private customNodesRunning = false;
  private readonly customNodeTasks = new Map<string, ComfyTaskState>();
  private readonly generationJobs = new Map<string, GenerationJobState>();
  private generationCounter = 0;

  constructor(options: ComfyUiServiceOptions) {
    this.rootDir = options.rootDir;
    const base = normalizeComfyUiConfig(
      options.config
        ? {}
        : loadConfigFile(
            options.configPath ?? path.join(options.rootDir, 'config', 'comfyui.json'),
          ),
    );
    const mergedRaw = options.config
      ? {
          baseUrl: options.config.baseUrl ?? base.baseUrl,
          portable: { ...base.portable, ...(options.config.portable ?? {}) },
          models: options.config.models ?? base.models,
          customNodes: options.config.customNodes ?? base.customNodes,
        }
      : base;
    this.config = normalizeComfyUiConfig(mergedRaw);
    const configuredInstallDir = path.isAbsolute(this.config.portable.installDir)
      ? this.config.portable.installDir
      : path.resolve(options.rootDir, this.config.portable.installDir);
    this.installDir = configuredInstallDir;
    this.displayInstallDir = path
      .relative(options.rootDir, configuredInstallDir)
      .replace(/\\/g, '/');
    this.posesDir = options.posesDir
      ? path.resolve(options.rootDir, options.posesDir)
      : path.join(configuredInstallDir, 'poses');
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.extractArchive = options.extractArchive ?? defaultExtractArchive;
    this.spawnLauncher = options.spawnLauncher ?? defaultSpawnLauncher;
    this.installCustomNode = options.installCustomNode ?? defaultInstallCustomNode;
    this.revealFolder = options.revealFolder ?? openFolderInFileManager;
    this.workflowPath =
      options.workflowPath ??
      path.resolve(
        options.rootDir,
        'config',
        'comfyui',
        'StreetViewCharacterSprites.workflow.json',
      );
    this.placeWorkflowPath =
      options.placeWorkflowPath ??
      path.resolve(
        options.rootDir,
        'config',
        'comfyui',
        'StreetViewPlaceBackgrounds.workflow.json',
      );
    this.generationPollMs = options.generationPollMs ?? 1000;
    this.probeTimeoutMs = options.probeTimeoutMs ?? 1500;
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    this.startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
    this.startupPollMs = options.startupPollMs ?? DEFAULT_STARTUP_POLL_MS;
  }

  private async findInstalled(): Promise<{ launcher: string; portableRoot: string } | null> {
    if (!(await pathExists(this.installDir))) return null;
    const launchers = this.config.portable.launchers ?? DEFAULT_LAUNCHERS;
    const found = await findFileInTree(this.installDir, launchers, 3);
    if (found) return { launcher: found, portableRoot: path.dirname(found) };
    const comicRootMain = await findFileInTree(this.installDir, ['main.py'], 3);
    if (comicRootMain)
      return { launcher: comicRootMain, portableRoot: path.dirname(comicRootMain) };
    return null;
  }

  private async probe(
    baseUrl: string,
  ): Promise<{ connected: boolean; error: string | null; version: string | null }> {
    try {
      const res = await fetchWithTimeout(
        this.fetchImpl,
        `${baseUrl}/system_stats`,
        this.probeTimeoutMs,
      );
      if (!res.ok) {
        return {
          connected: false,
          error: `ComfyUI responded with HTTP ${res.status}.`,
          version: null,
        };
      }
      let version: string | null = null;
      try {
        const data = (await res.json()) as unknown;
        if (isRecord(data) && isRecord(data.system)) {
          const candidate = data.system.comfyui_version ?? data.system.version;
          if (typeof candidate === 'string' && candidate.trim()) version = candidate.trim();
        }
      } catch {
        /* reachable but non-JSON system_stats */
      }
      return { connected: true, error: null, version };
    } catch (error) {
      const message =
        error instanceof Error && error.name === 'AbortError'
          ? `Timed out connecting to ${baseUrl}.`
          : errorMessage(error);
      return { connected: false, error: message, version: null };
    }
  }

  private async findComfyDir(): Promise<{
    portableRoot: string;
    comfyDir: string;
    modelsDir: string;
    customNodesDir: string;
    pythonExe: string | null;
  } | null> {
    const installed = await this.findInstalled();
    const fallbackComfyDir = path.join(this.installDir, 'ComfyUI_windows_portable', 'ComfyUI');
    let comfyDir: string | null = null;
    if (installed) {
      const candidate = path.join(installed.portableRoot, 'ComfyUI');
      if (await pathExists(path.join(candidate, 'main.py'))) {
        comfyDir = candidate;
      } else if (await pathExists(path.join(installed.portableRoot, 'main.py'))) {
        comfyDir = installed.portableRoot;
      }
    }
    if (!comfyDir && (await pathExists(fallbackComfyDir))) comfyDir = fallbackComfyDir;
    if (!comfyDir) return null;
    const portableRoot = installed?.portableRoot ?? path.dirname(comfyDir);
    const modelsDir = (await findModelsDir(comfyDir)) ?? path.join(comfyDir, 'models');
    const customNodesDir = path.join(comfyDir, 'custom_nodes');
    const pythonCandidates = [
      path.join(portableRoot, 'python_embeded', 'python.exe'),
      path.join(portableRoot, 'python_embeded', 'python'),
      path.join(portableRoot, 'venv', 'Scripts', 'python.exe'),
    ];
    let pythonExe: string | null = null;
    for (const candidate of pythonCandidates) {
      if (await pathExists(candidate)) {
        pythonExe = candidate;
        break;
      }
    }
    return { portableRoot, comfyDir, modelsDir, customNodesDir, pythonExe };
  }

  private async modelStatuses(modelsDir: string | null): Promise<ComfyModelStatus[]> {
    const statuses: ComfyModelStatus[] = [];
    for (const model of this.config.models) {
      let installed = false;
      let sizeBytes: number | null = null;
      if (modelsDir) {
        try {
          const info = await stat(path.join(modelsDir, model.directory, model.filename));
          if (info.isFile() && info.size > 0) {
            installed = true;
            sizeBytes = info.size;
          }
        } catch {
          /* missing model */
        }
      }
      statuses.push({
        ...model,
        downloadable: Boolean(model.url),
        sourceUrl: model.sourceUrl ?? null,
        note: model.note ?? null,
        installed,
        sizeBytes,
        task: copyTask(this.modelTasks.get(model.id) ?? null),
      });
    }
    return statuses;
  }

  private async customNodeStatuses(
    customNodesDir: string | null,
  ): Promise<ComfyCustomNodeStatus[]> {
    const statuses: ComfyCustomNodeStatus[] = [];
    for (const node of this.config.customNodes) {
      let installed = false;
      if (customNodesDir) {
        installed = await pathExists(path.join(customNodesDir, node.folder, '__init__.py'));
      }
      if (this.customNodeTasks.get(node.id)?.phase === 'error') installed = false;
      statuses.push({
        ...node,
        repo: node.repo ?? null,
        sourceUrl: node.sourceUrl ?? node.repo ?? null,
        note: node.note ?? null,
        installed,
        task: copyTask(this.customNodeTasks.get(node.id) ?? null),
      });
    }
    return statuses;
  }

  async status(requestedBaseUrl?: string): Promise<ComfyUiStatus> {
    const baseUrl = normalizeBaseUrl(requestedBaseUrl, this.config.baseUrl);
    const [probe, installed] = await Promise.all([this.probe(baseUrl), this.findInstalled()]);
    // Extraction can create the launcher before the archive is fully unpacked;
    // keep reporting "not installed" until the install job finishes.
    const installBusy = isActiveTask(this.installTask);
    const ready = Boolean(installed) && !installBusy;
    const comfy = ready ? await this.findComfyDir() : null;
    const modelsDir = comfy ? await findModelsDir(comfy.comfyDir) : null;
    const customNodesDir = comfy ? comfy.customNodesDir : null;
    return {
      baseUrl,
      connected: probe.connected,
      connectionError: probe.error,
      serverVersion: probe.version,
      installed: ready,
      installDir: this.displayInstallDir || '.',
      launcher:
        ready && installed
          ? path.relative(this.rootDir, installed.launcher).replace(/\\/g, '/')
          : null,
      installTask: copyTask(this.installTask),
      models: await this.modelStatuses(modelsDir),
      modelsTask: copyTask(this.modelsTask),
      customNodes: await this.customNodeStatuses(customNodesDir),
      customNodesTask: copyTask(this.customNodesTask),
      updatedAt: Date.now(),
    };
  }

  private async downloadFile(
    url: string,
    targetPath: string,
    onProgress: (done: number, total: number | null) => void,
  ): Promise<void> {
    const response = await this.fetchImpl(url);
    if (!response.ok) {
      throw new Error(`Download failed with HTTP ${response.status} (${url}).`);
    }
    const lengthHeader = response.headers.get('content-length');
    const parsedLength = lengthHeader ? Number(lengthHeader) : Number.NaN;
    const total = Number.isFinite(parsedLength) && parsedLength > 0 ? parsedLength : null;
    await mkdir(path.dirname(targetPath), { recursive: true });
    const tempPath = `${targetPath}.part`;
    let done = 0;
    try {
      const handle = await open(tempPath, 'w');
      try {
        if (!response.body) {
          const buffer = Buffer.from(await response.arrayBuffer());
          await handle.write(buffer);
          done = buffer.length;
          onProgress(done, total ?? done);
        } else {
          for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
            const buffer = Buffer.from(chunk);
            await handle.write(buffer);
            done += buffer.length;
            onProgress(done, total);
          }
        }
      } finally {
        await handle.close();
      }
      await rename(tempPath, targetPath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async startInstall(): Promise<ComfyUiStatus> {
    if (this.installRunning || isActiveTask(this.installTask)) return this.status();
    if (await this.findInstalled()) {
      this.installTask = {
        ...createTask('done', 'ComfyUI is already installed.'),
      };
      return this.status();
    }
    this.installRunning = true;
    const task = createTask('queued', 'Preparing portable ComfyUI download…');
    this.installTask = task;
    void this.runInstall(task).finally(() => {
      this.installRunning = false;
    });
    return this.status();
  }

  private async runInstall(task: ComfyTaskState): Promise<void> {
    const portable = this.config.portable;
    const archiveName = portable.filename ?? fileNameFromUrl(portable.url);
    const downloadDir = path.join(this.installDir, '.download');
    const archivePath = path.join(downloadDir, archiveName);
    try {
      await mkdir(downloadDir, { recursive: true });
      updateTask(task, {
        phase: 'downloading',
        message: `Downloading ${archiveName}…`,
        error: null,
      });
      await this.downloadFile(portable.url, archivePath, (done, total) => {
        updateTask(task, { bytesDone: done, bytesTotal: total });
      });
      updateTask(task, {
        phase: 'extracting',
        message: 'Extracting portable ComfyUI…',
        bytesDone: task.bytesDone,
        bytesTotal: task.bytesTotal,
      });
      await this.extractArchive(archivePath, this.installDir, archiveName);
      const installed = await this.findInstalled();
      if (!installed) throw new Error('The archive did not contain a ComfyUI launcher.');
      updateTask(task, {
        phase: 'done',
        message: 'Portable ComfyUI installed.',
        error: null,
      });
    } catch (error) {
      updateTask(task, {
        phase: 'error',
        message: 'ComfyUI installation failed.',
        error: errorMessage(error),
      });
    } finally {
      await rm(downloadDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private hasRunningGeneration(): boolean {
    for (const job of this.generationJobs.values()) {
      if (job.phase === 'running') return true;
    }
    return false;
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private resetIdleTimer(): void {
    this.clearIdleTimer();
    if (!this.managedProcess) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.hasRunningGeneration()) {
        this.resetIdleTimer();
        return;
      }
      this.stopManagedProcess();
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  stopManagedProcess(): void {
    this.clearIdleTimer();
    const proc = this.managedProcess;
    this.managedProcess = null;
    if (!proc) return;
    try {
      proc.kill();
    } catch {
      /* ignore */
    }
  }

  private spawnManaged(launcherPath: string): void {
    if (this.managedProcess) {
      this.resetIdleTimer();
      return;
    }
    const handle = this.spawnLauncher(launcherPath, path.dirname(launcherPath));
    if (handle) {
      this.managedProcess = handle;
      handle.onExit?.(() => {
        if (this.managedProcess === handle) {
          this.managedProcess = null;
          this.clearIdleTimer();
        }
      });
      this.resetIdleTimer();
    }
  }

  private async ensureConnected(baseUrl: string): Promise<void> {
    const initial = await this.probe(baseUrl);
    if (initial.connected) {
      this.resetIdleTimer();
      return;
    }
    const installed = await this.findInstalled();
    if (!installed) {
      throw new ComfyUiHttpError(
        409,
        'ComfyUI is not running and is not installed. Install it from Settings → ComfyUI first.',
      );
    }
    if (!this.launchPromise) {
      this.launchPromise = (async () => {
        this.spawnManaged(installed.launcher);
        const started = Date.now();
        while (Date.now() - started < this.startupTimeoutMs) {
          await delay(this.startupPollMs);
          const probe = await this.probe(baseUrl);
          if (probe.connected) {
            this.resetIdleTimer();
            return;
          }
        }
        throw new Error(
          'ComfyUI did not finish starting in time. Check Settings → ComfyUI or your GPU drivers.',
        );
      })().finally(() => {
        this.launchPromise = null;
      });
    }
    await this.launchPromise;
  }

  async launch(): Promise<ComfyUiStatus> {
    const installed = await this.findInstalled();
    if (!installed) {
      throw new ComfyUiHttpError(409, 'Install ComfyUI before launching it.');
    }
    const current = await this.status();
    if (current.connected) {
      this.resetIdleTimer();
      return current;
    }
    this.spawnManaged(installed.launcher);
    return this.status();
  }

  async startCustomNodeInstall(ids?: string[]): Promise<ComfyUiStatus> {
    if (this.customNodesRunning || isActiveTask(this.customNodesTask)) return this.status();
    const comfy = await this.findComfyDir();
    if (!comfy || !(await this.findInstalled())) {
      throw new ComfyUiHttpError(409, 'Install ComfyUI before installing custom nodes.');
    }
    const wanted = ids && ids.length > 0 ? new Set(ids) : null;
    const selected = this.config.customNodes.filter(
      (node) => Boolean(node.repo) && (!wanted || wanted.has(node.id)),
    );
    if (selected.length === 0) {
      this.customNodesTask = createTask(
        'done',
        'No automatic custom node installs are configured.',
      );
      return this.status();
    }
    this.customNodesRunning = true;
    for (const node of selected) {
      this.customNodeTasks.set(node.id, createTask('queued', 'Queued.'));
    }
    const aggregate = createTask(
      'queued',
      `Preparing ${selected.length} custom node pack${selected.length === 1 ? '' : 's'}…`,
    );
    this.customNodesTask = aggregate;
    void this.runCustomNodeInstalls(selected, comfy, aggregate).finally(() => {
      this.customNodesRunning = false;
    });
    return this.status();
  }

  private async runCustomNodeInstalls(
    selected: readonly ComfyCustomNodeConfig[],
    comfy: NonNullable<Awaited<ReturnType<ComfyUiService['findComfyDir']>>>,
    aggregate: ComfyTaskState,
  ): Promise<void> {
    let completed = 0;
    try {
      for (const node of selected) {
        const task = this.customNodeTasks.get(node.id);
        if (!task) continue;
        const targetDir = path.join(comfy.customNodesDir, node.folder);
        try {
          if (await pathExists(path.join(targetDir, '__init__.py'))) {
            updateTask(task, { phase: 'done', message: 'Already installed.', error: null });
            completed += 1;
            continue;
          }
          updateTask(task, {
            phase: 'downloading',
            message: `Installing ${node.label}…`,
            error: null,
          });
          updateTask(aggregate, {
            phase: 'downloading',
            message: `Installing ${node.label}…`,
            bytesDone: completed,
            bytesTotal: selected.length,
          });
          await this.installCustomNode(node, targetDir, comfy.pythonExe);
          updateTask(task, { phase: 'done', message: 'Installed.', error: null });
          completed += 1;
          updateTask(aggregate, { bytesDone: completed });
        } catch (error) {
          updateTask(task, {
            phase: 'error',
            message: 'Custom node install failed.',
            error: errorMessage(error),
          });
          throw error;
        }
      }
      updateTask(aggregate, {
        phase: 'done',
        message: 'Custom node packs installed.',
        bytesDone: completed,
        bytesTotal: selected.length,
        error: null,
      });
    } catch (error) {
      updateTask(aggregate, {
        phase: 'error',
        message: 'Custom node installation failed.',
        error: errorMessage(error),
      });
      for (const node of selected) {
        const task = this.customNodeTasks.get(node.id);
        if (task && task.phase === 'queued') {
          updateTask(task, {
            phase: 'error',
            message: 'Stopped.',
            error: 'Stopped after another custom node install failed.',
          });
        }
      }
    }
  }

  private posesPath(): string {
    return path.join(this.posesDir, 'poses.json');
  }

  private normalizePoseRecords(raw: unknown): ComfyPosePreset[] {
    if (!Array.isArray(raw)) return [];
    const poses: ComfyPosePreset[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      if (!isRecord(item)) continue;
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      const name = typeof item.name === 'string' ? item.name.trim().slice(0, POSE_NAME_MAX) : '';
      const tag = typeof item.tag === 'string' ? item.tag.trim().slice(0, POSE_TAG_MAX) : '';
      const imageFile = typeof item.imageFile === 'string' ? item.imageFile.trim() : '';
      const imageMime =
        typeof item.imageMime === 'string' && item.imageMime.startsWith('image/')
          ? item.imageMime
          : 'image/png';
      if (
        !POSE_ID_RE.test(id) ||
        seen.has(id) ||
        !name ||
        !tag ||
        !imageFile ||
        !safeSegment(imageFile)
      ) {
        continue;
      }
      seen.add(id);
      poses.push({
        id,
        name,
        tag,
        imageFile,
        imageMime,
        addedAt:
          typeof item.addedAt === 'number' && Number.isFinite(item.addedAt) ? item.addedAt : 0,
      });
    }
    return poses;
  }

  async listPoses(): Promise<ComfyPosePreset[]> {
    try {
      const raw = JSON.parse(await readFile(this.posesPath(), 'utf8')) as unknown;
      return this.normalizePoseRecords(raw);
    } catch {
      return [];
    }
  }

  private async writePoses(poses: readonly ComfyPosePreset[]): Promise<void> {
    await mkdir(this.posesDir, { recursive: true });
    await writeFile(this.posesPath(), `${JSON.stringify(poses, null, 2)}\n`, 'utf8');
  }

  async savePose(input: ComfyPoseSaveInput): Promise<ComfyPosePreset[]> {
    const name = typeof input.name === 'string' ? input.name.trim().slice(0, POSE_NAME_MAX) : '';
    const tag = typeof input.tag === 'string' ? input.tag.trim().slice(0, POSE_TAG_MAX) : '';
    if (!name) throw new ComfyUiHttpError(400, 'Pose name is required.');
    if (!tag) throw new ComfyUiHttpError(400, 'Pose tag is required.');
    const poses = await this.listPoses();
    const existingIndex = input.id ? poses.findIndex((pose) => pose.id === input.id) : -1;
    if (input.id && existingIndex === -1) throw new ComfyUiHttpError(404, 'Pose preset not found.');
    const existing = existingIndex >= 0 ? poses[existingIndex] : null;

    let imageFile = existing?.imageFile ?? '';
    let imageMime = existing?.imageMime ?? '';
    if (input.image) {
      const parsed = parsePoseImageData(input.image.dataUrl);
      imageFile = poseFileName(
        existing?.id ?? poseSlug(name, new Set(poses.map((p) => p.id))),
        parsed.ext,
      );
      imageMime = parsed.mime;
      await mkdir(this.posesDir, { recursive: true });
      await writeFile(path.join(this.posesDir, imageFile), parsed.bytes);
    }
    if (!imageFile) throw new ComfyUiHttpError(400, 'A skeleton image is required for a new pose.');

    const id = existing?.id ?? poseSlug(name, new Set(poses.map((pose) => pose.id)));
    const nextPose: ComfyPosePreset = {
      id,
      name,
      tag,
      imageFile,
      imageMime,
      addedAt: existing?.addedAt || Date.now(),
    };
    const next =
      existingIndex >= 0
        ? poses.map((pose, index) => (index === existingIndex ? nextPose : pose))
        : [...poses, nextPose];
    await this.writePoses(next);
    if (existing && existing.imageFile !== imageFile) {
      await rm(path.join(this.posesDir, existing.imageFile), { force: true }).catch(
        () => undefined,
      );
    }
    return next;
  }

  async deletePose(id: string): Promise<ComfyPosePreset[]> {
    const poses = await this.listPoses();
    const target = poses.find((pose) => pose.id === id);
    if (!target) throw new ComfyUiHttpError(404, 'Pose preset not found.');
    const next = poses.filter((pose) => pose.id !== id);
    await this.writePoses(next);
    await rm(path.join(this.posesDir, target.imageFile), { force: true }).catch(() => undefined);
    return next;
  }

  async readPoseImage(id: string): Promise<{ mime: string; bytes: Buffer }> {
    const poses = await this.listPoses();
    const pose = poses.find((item) => item.id === id);
    if (!pose) throw new ComfyUiHttpError(404, 'Pose preset not found.');
    try {
      const bytes = await readFile(path.join(this.posesDir, pose.imageFile));
      return { mime: pose.imageMime, bytes };
    } catch {
      throw new ComfyUiHttpError(404, 'The pose skeleton image is missing.');
    }
  }

  private async convertWorkflowToApi(
    objectInfo: Record<string, unknown>,
    workflowPath: string = this.workflowPath,
  ): Promise<Record<string, { class_type: string; inputs: Record<string, unknown> }>> {
    let workflow: unknown;
    try {
      workflow = JSON.parse(await readFile(workflowPath, 'utf8')) as unknown;
    } catch (error) {
      throw new Error(`Could not read the ComfyUI workflow: ${errorMessage(error)}`);
    }
    if (!isRecord(workflow) || !Array.isArray(workflow.nodes) || !Array.isArray(workflow.links)) {
      throw new Error('The ComfyUI workflow file is not a readable UI workflow.');
    }
    const linkById = new Map<number, unknown[]>();
    for (const link of workflow.links) {
      if (Array.isArray(link) && typeof link[0] === 'number') linkById.set(link[0], link);
    }
    const api: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {};
    for (const rawNode of workflow.nodes) {
      if (!isRecord(rawNode) || typeof rawNode.type !== 'string') continue;
      if (rawNode.type === 'MarkdownNote') continue;
      const info = objectInfo[rawNode.type];
      if (!isRecord(info)) {
        throw new Error(`ComfyUI is missing the node type "${rawNode.type}".`);
      }
      const schema = isRecord(info.input) ? info.input : {};
      const inputNames = new Set<string>([
        ...Object.keys(isRecord(schema.required) ? schema.required : {}),
        ...Object.keys(isRecord(schema.optional) ? schema.optional : {}),
      ]);
      const inputs: Record<string, unknown> = {};
      if (isRecord(rawNode.widgets_values_named)) {
        for (const [key, value] of Object.entries(rawNode.widgets_values_named)) {
          if (inputNames.has(key)) inputs[key] = value;
        }
      }
      if (Array.isArray(rawNode.inputs)) {
        for (const rawInput of rawNode.inputs) {
          if (!isRecord(rawInput) || typeof rawInput.name !== 'string') continue;
          if (typeof rawInput.link !== 'number') continue;
          const link = linkById.get(rawInput.link);
          if (!link || typeof link[1] !== 'number' || typeof link[2] !== 'number') continue;
          inputs[rawInput.name] = [String(link[1]), link[2]];
        }
      }
      api[String(rawNode.id)] = { class_type: rawNode.type, inputs };
    }
    return api;
  }

  private async uploadPoseImage(baseUrl: string, pose: ComfyPosePreset): Promise<string> {
    let bytes: Buffer;
    try {
      bytes = await readFile(path.join(this.posesDir, pose.imageFile));
    } catch {
      throw new ComfyUiHttpError(404, 'The pose skeleton image is missing.');
    }
    const filename = pose.imageFile.replace(/[^A-Za-z0-9._-]/g, '_') || 'skeleton.png';
    const boundary = `----StreetViewComfy${Date.now()}${Math.random().toString(16).slice(2)}`;
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${filename}"\r\nContent-Type: ${pose.imageMime}\r\n\r\n`,
    );
    const tail = Buffer.from(
      `\r\n--${boundary}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n--${boundary}--\r\n`,
    );
    const body = Buffer.concat([head, bytes, tail]);
    const res = await this.fetchImpl(`${baseUrl}/upload/image`, {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': String(body.length),
      },
      body: body as unknown as BodyInit,
    });
    if (!res.ok) {
      throw new Error(`Could not upload the pose skeleton image (HTTP ${res.status}).`);
    }
    let data: unknown;
    try {
      data = (await res.json()) as unknown;
    } catch {
      throw new Error('ComfyUI returned an unreadable upload response.');
    }
    if (!isRecord(data) || typeof data.name !== 'string' || !data.name) {
      throw new Error('ComfyUI did not return the uploaded pose image name.');
    }
    const subfolder =
      typeof data.subfolder === 'string' && data.subfolder.trim()
        ? `${data.subfolder.trim()}/`
        : '';
    return `${subfolder}${data.name}`;
  }

  async startSpriteGeneration(
    input: ComfySpriteGenerationInput,
  ): Promise<ComfyGenerationJobSummary> {
    const baseUrl = normalizeBaseUrl(input.baseUrl, this.config.baseUrl);
    const characterId = safeOutputPart(input.characterId ?? '', '');
    const appearanceTags =
      typeof input.appearanceTags === 'string' ? input.appearanceTags.trim() : '';
    const outfitTags = typeof input.outfitTags === 'string' ? input.outfitTags.trim() : '';
    const outfitId = safeOutputPart(input.outfitId ?? '', 'outfit');
    const poseId = typeof input.poseId === 'string' ? input.poseId : '';
    if (!characterId) throw new ComfyUiHttpError(400, 'A character id is required.');
    if (!appearanceTags) throw new ComfyUiHttpError(400, 'Appearance tags are required.');
    if (!outfitTags) throw new ComfyUiHttpError(400, 'Outfit tags are required.');
    if (!poseId) throw new ComfyUiHttpError(400, 'Choose a pose preset.');
    const pose = (await this.listPoses()).find((item) => item.id === poseId);
    if (!pose) throw new ComfyUiHttpError(404, 'Pose preset not found.');
    const seed =
      typeof input.seed === 'number' && Number.isInteger(input.seed) && input.seed >= 0
        ? Math.trunc(input.seed)
        : randomInt(1, 2_147_483_647);

    await this.ensureConnected(baseUrl);

    let infoRes: Response;
    try {
      infoRes = await fetchWithTimeout(this.fetchImpl, `${baseUrl}/object_info`, 30000);
    } catch (error) {
      throw new Error(`Could not connect to ComfyUI at ${baseUrl}: ${errorMessage(error)}`);
    }
    if (!infoRes.ok) {
      throw new Error(`Could not read ComfyUI node info (HTTP ${infoRes.status}).`);
    }
    let objectInfo: unknown;
    try {
      objectInfo = await infoRes.json();
    } catch {
      throw new Error('ComfyUI returned unreadable node info.');
    }
    if (!isRecord(objectInfo)) throw new Error('ComfyUI returned unreadable node info.');
    const apiPrompt = await this.convertWorkflowToApi(objectInfo);
    const uploadedPoseName = await this.uploadPoseImage(baseUrl, pose);

    const setInput = (nodeId: string, key: string, value: unknown): void => {
      const node = apiPrompt[nodeId];
      if (!node) throw new Error(`The ComfyUI workflow is missing node ${nodeId}.`);
      node.inputs[key] = value;
    };
    setInput(WORKFLOW_INPUTS.appearance, 'value', appearanceTags);
    setInput(WORKFLOW_INPUTS.outfitName, 'value', `${characterId}/${outfitId}`);
    setInput(WORKFLOW_INPUTS.outfitTags, 'value', outfitTags);
    setInput(WORKFLOW_INPUTS.poseTags, 'value', pose.tag);
    setInput(WORKFLOW_INPUTS.poseImage, 'image', uploadedPoseName);
    setInput(WORKFLOW_INPUTS.seed, 'seed', seed);

    const promptRes = await this.fetchImpl(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: apiPrompt, client_id: 'street-view' }),
    });
    let promptBody: unknown = null;
    try {
      promptBody = (await promptRes.json()) as unknown;
    } catch {
      promptBody = null;
    }
    if (!promptRes.ok) {
      const detail =
        isRecord(promptBody) && typeof promptBody.error === 'string'
          ? promptBody.error
          : `ComfyUI rejected the prompt (HTTP ${promptRes.status}).`;
      throw new Error(detail);
    }
    if (
      !isRecord(promptBody) ||
      typeof promptBody.prompt_id !== 'string' ||
      !promptBody.prompt_id
    ) {
      throw new Error('ComfyUI did not return a prompt id.');
    }
    if (isRecord(promptBody.node_errors) && Object.keys(promptBody.node_errors).length > 0) {
      throw new Error('ComfyUI reported node validation errors for the sprite workflow.');
    }
    this.generationCounter += 1;
    const job: GenerationJobState = {
      id: `gen_${this.generationCounter}_${Date.now().toString(36)}`,
      phase: 'running',
      message: 'ComfyUI is generating sprites…',
      error: null,
      outputs: {},
      seed,
      createdAt: Date.now(),
    };
    // Keep a bounded history of jobs; ComfyUI queues concurrent prompts itself.
    this.generationJobs.set(job.id, job);
    if (this.generationJobs.size > 20) {
      const oldest = this.generationJobs.keys().next().value;
      if (oldest && oldest !== job.id) this.generationJobs.delete(oldest);
    }
    this.resetIdleTimer();
    void this.runGenerationJob(job, baseUrl, promptBody.prompt_id, characterId, outfitId);
    return this.generationJobSummary(job);
  }

  async startPlaceBackgroundGeneration(
    input: ComfyPlaceBackgroundGenerationInput,
  ): Promise<ComfyGenerationJobSummary> {
    const baseUrl = normalizeBaseUrl(input.baseUrl, this.config.baseUrl);
    const placeId = safeOutputPart(input.placeId ?? '', 'place');
    const environmentTags =
      typeof input.environmentTags === 'string' ? input.environmentTags.trim() : '';
    if (!environmentTags) {
      throw new ComfyUiHttpError(400, 'Environment tags are required.');
    }
    const rawStrength =
      typeof input.loraStrength === 'number' && Number.isFinite(input.loraStrength)
        ? input.loraStrength
        : DEFAULT_PLACE_LORA_STRENGTH;
    const loraStrength = Math.max(0, Math.min(1, rawStrength));
    const seed =
      typeof input.seed === 'number' && Number.isInteger(input.seed) && input.seed >= 0
        ? Math.trunc(input.seed)
        : randomInt(1, 2_147_483_647);

    await this.ensureConnected(baseUrl);

    let infoRes: Response;
    try {
      infoRes = await fetchWithTimeout(this.fetchImpl, `${baseUrl}/object_info`, 30000);
    } catch (error) {
      throw new Error(`Could not connect to ComfyUI at ${baseUrl}: ${errorMessage(error)}`);
    }
    if (!infoRes.ok) {
      throw new Error(`Could not read ComfyUI node info (HTTP ${infoRes.status}).`);
    }
    let objectInfo: unknown;
    try {
      objectInfo = await infoRes.json();
    } catch {
      throw new Error('ComfyUI returned unreadable node info.');
    }
    if (!isRecord(objectInfo)) throw new Error('ComfyUI returned unreadable node info.');
    const apiPrompt = await this.convertWorkflowToApi(objectInfo, this.placeWorkflowPath);

    const setInput = (nodeId: string, key: string, value: unknown): void => {
      const node = apiPrompt[nodeId];
      if (!node) throw new Error(`The ComfyUI place workflow is missing node ${nodeId}.`);
      node.inputs[key] = value;
    };
    setInput(PLACE_WORKFLOW_INPUTS.placeId, 'value', placeId);
    setInput(PLACE_WORKFLOW_INPUTS.environmentTags, 'value', environmentTags);
    setInput(PLACE_WORKFLOW_INPUTS.seed, 'seed', seed);
    setInput(PLACE_WORKFLOW_INPUTS.lora, 'strength_model', loraStrength);
    setInput(PLACE_WORKFLOW_INPUTS.lora, 'strength_clip', loraStrength);

    const promptRes = await this.fetchImpl(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: apiPrompt, client_id: 'street-view' }),
    });
    let promptBody: unknown = null;
    try {
      promptBody = (await promptRes.json()) as unknown;
    } catch {
      promptBody = null;
    }
    if (!promptRes.ok) {
      const detail =
        isRecord(promptBody) && typeof promptBody.error === 'string'
          ? promptBody.error
          : `ComfyUI rejected the place prompt (HTTP ${promptRes.status}).`;
      throw new Error(detail);
    }
    if (
      !isRecord(promptBody) ||
      typeof promptBody.prompt_id !== 'string' ||
      !promptBody.prompt_id
    ) {
      throw new Error('ComfyUI did not return a prompt id.');
    }
    if (isRecord(promptBody.node_errors) && Object.keys(promptBody.node_errors).length > 0) {
      throw new Error(
        'ComfyUI reported node validation errors for the place background workflow.',
      );
    }
    this.generationCounter += 1;
    const job: GenerationJobState = {
      id: `gen_${this.generationCounter}_${Date.now().toString(36)}`,
      phase: 'running',
      message: 'ComfyUI is generating place backgrounds…',
      error: null,
      outputs: {},
      seed,
      createdAt: Date.now(),
    };
    this.generationJobs.set(job.id, job);
    if (this.generationJobs.size > 20) {
      const oldest = this.generationJobs.keys().next().value;
      if (oldest && oldest !== job.id) this.generationJobs.delete(oldest);
    }
    this.resetIdleTimer();
    void this.runPlaceGenerationJob(job, baseUrl, promptBody.prompt_id);
    return this.generationJobSummary(job);
  }

  private async runPlaceGenerationJob(
    job: GenerationJobState,
    baseUrl: string,
    promptId: string,
  ): Promise<void> {
    try {
      const started = Date.now();
      const timeoutMs = 20 * 60 * 1000;
      while (Date.now() - started < timeoutMs) {
        await delay(this.generationPollMs);
        const res = await fetchWithTimeout(
          this.fetchImpl,
          `${baseUrl}/history/${encodeURIComponent(promptId)}`,
          30000,
        );
        if (!res.ok) {
          throw new Error(`ComfyUI history request failed (HTTP ${res.status}).`);
        }
        const data = (await res.json()) as unknown;
        if (!isRecord(data)) continue;
        const entry = data[promptId];
        if (!isRecord(entry)) continue;
        const status = isRecord(entry.status) ? entry.status : {};
        if (status.status_str === 'error') {
          throw new Error(
            'ComfyUI reported an execution error while generating place backgrounds.',
          );
        }
        const outputs = isRecord(entry.outputs) ? entry.outputs : {};
        const slotKeys = Object.keys(PLACE_WORKFLOW_OUTPUTS) as PlaceSlot[];
        const complete = slotKeys.every((key) => {
          const nodeOutput = outputs[PLACE_WORKFLOW_OUTPUTS[key]];
          return (
            isRecord(nodeOutput) && Array.isArray(nodeOutput.images) && nodeOutput.images.length > 0
          );
        });
        if (complete) {
          for (const key of slotKeys) {
            job.outputs[key] = await this.fetchGenerationImage(
              baseUrl,
              outputs[PLACE_WORKFLOW_OUTPUTS[key]],
            );
          }
          job.phase = 'done';
          job.message = 'Place backgrounds generated.';
          job.error = null;
          return;
        }
        if (status.completed === true) {
          throw new Error(
            'ComfyUI finished without returning all three place background outputs.',
          );
        }
      }
      throw new Error('ComfyUI place background generation timed out.');
    } catch (error) {
      job.phase = 'error';
      job.message = 'Place background generation failed.';
      job.error = errorMessage(error);
    } finally {
      this.resetIdleTimer();
    }
  }

  private generationJobSummary(job: GenerationJobState): ComfyGenerationJobSummary {
    return {
      id: job.id,
      phase: job.phase,
      message: job.message,
      error: job.error,
      outputs: Object.keys(job.outputs),
      seed: job.seed,
    };
  }

  getGenerationJob(jobId: string): ComfyGenerationJobSummary | null {
    const job = this.generationJobs.get(jobId);
    return job ? this.generationJobSummary(job) : null;
  }

  readGenerationOutput(jobId: string, key: string): { mime: string; bytes: Buffer } {
    const job = this.generationJobs.get(jobId);
    if (!job) throw new ComfyUiHttpError(404, 'Generation job not found.');
    const output = job.outputs[key];
    if (!output) throw new ComfyUiHttpError(404, 'Generated sprite output not found.');
    return { mime: output.mime, bytes: output.bytes };
  }

  private async fetchGenerationImage(
    baseUrl: string,
    nodeOutput: unknown,
  ): Promise<GenerationOutputBuffer> {
    const images =
      isRecord(nodeOutput) && Array.isArray(nodeOutput.images) ? nodeOutput.images : [];
    const image = images.find(isRecord);
    if (!image) throw new Error('ComfyUI output did not include an image file.');
    const filename = typeof image.filename === 'string' ? image.filename : '';
    const subfolder = typeof image.subfolder === 'string' ? image.subfolder : '';
    const type = typeof image.type === 'string' ? image.type : 'output';
    if (!filename) throw new Error('ComfyUI output image had no filename.');
    const query = new URLSearchParams({ filename, subfolder, type }).toString();
    const res = await fetchWithTimeout(this.fetchImpl, `${baseUrl}/view?${query}`, 60000);
    if (!res.ok) {
      throw new Error(`Could not download generated image ${filename} (HTTP ${res.status}).`);
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0) throw new Error(`Generated image ${filename} was empty.`);
    const mime = res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/png';
    return { filename, mime, bytes };
  }

  private async saveBaseFrame(
    characterId: string,
    outfitId: string,
    output: GenerationOutputBuffer,
  ): Promise<void> {
    const dir = path.join(this.installDir, 'bases', characterId);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${outfitId}.png`), output.bytes);
  }

  async readBaseFrame(
    rawCharacterId: string,
    rawOutfitId: string,
  ): Promise<{ mime: string; bytes: Buffer } | null> {
    const characterId = safeOutputPart(rawCharacterId, '');
    const outfitId = safeOutputPart(rawOutfitId, '');
    if (!characterId || !outfitId) return null;

    // 1. Saved base frame captured on generation.
    const savedPath = path.join(this.installDir, 'bases', characterId, `${outfitId}.png`);
    if (await pathExists(savedPath)) {
      return { mime: 'image/png', bytes: await readFile(savedPath) };
    }

    // 2. Fallback: look in ComfyUI/output/StreetView/<characterId>/<outfitId>/ for base_*.png
    const comfy = await this.findComfyDir();
    if (!comfy) return null;
    const outDir = path.join(comfy.comfyDir, 'output', 'StreetView', characterId, outfitId);
    let entries: string[];
    try {
      entries = await readdir(outDir);
    } catch {
      return null;
    }
    const bases = entries
      .filter((name) => /^base.*\.png$/i.test(name))
      .sort()
      .reverse();
    if (bases.length === 0) return null;
    const filePath = path.join(outDir, bases[0]!);
    return { mime: 'image/png', bytes: await readFile(filePath) };
  }

  private async runGenerationJob(
    job: GenerationJobState,
    baseUrl: string,
    promptId: string,
    characterId?: string,
    outfitId?: string,
  ): Promise<void> {
    try {
      const started = Date.now();
      const timeoutMs = 20 * 60 * 1000;
      while (Date.now() - started < timeoutMs) {
        await delay(this.generationPollMs);
        const res = await fetchWithTimeout(
          this.fetchImpl,
          `${baseUrl}/history/${encodeURIComponent(promptId)}`,
          30000,
        );
        if (!res.ok) {
          throw new Error(`ComfyUI history request failed (HTTP ${res.status}).`);
        }
        const data = (await res.json()) as unknown;
        if (!isRecord(data)) continue;
        const entry = data[promptId];
        if (!isRecord(entry)) continue;
        const status = isRecord(entry.status) ? entry.status : {};
        if (status.status_str === 'error') {
          throw new Error('ComfyUI reported an execution error while generating sprites.');
        }
        const outputs = isRecord(entry.outputs) ? entry.outputs : {};
        const moodKeys = Object.keys(WORKFLOW_OUTPUTS) as SpriteMood[];
        const complete = moodKeys.every((key) => {
          const nodeOutput = outputs[WORKFLOW_OUTPUTS[key]];
          return (
            isRecord(nodeOutput) && Array.isArray(nodeOutput.images) && nodeOutput.images.length > 0
          );
        });
        if (complete) {
          for (const key of moodKeys) {
            job.outputs[key] = await this.fetchGenerationImage(
              baseUrl,
              outputs[WORKFLOW_OUTPUTS[key]],
            );
          }
          // Best-effort: save the un-masked base frame (node 70) so the Sprite Studio
          // Mask Touch-Up Restore brush can un-erase anything BiRefNet over-removed.
          if (characterId && outfitId && isRecord(outputs[BASE_FRAME_NODE])) {
            try {
              const baseOutput = await this.fetchGenerationImage(baseUrl, outputs[BASE_FRAME_NODE]);
              await this.saveBaseFrame(characterId, outfitId, baseOutput);
            } catch {
              /* optional — don't fail sprite generation if base frame isn't available */
            }
          }
          job.phase = 'done';
          job.message = 'Sprites generated.';
          job.error = null;
          return;
        }
        if (status.completed === true) {
          throw new Error('ComfyUI finished without returning all seven sprite outputs.');
        }
      }
      throw new Error('ComfyUI sprite generation timed out.');
    } catch (error) {
      job.phase = 'error';
      job.message = 'Sprite generation failed.';
      job.error = errorMessage(error);
    } finally {
      this.resetIdleTimer();
    }
  }

  async openFolder(target: ComfyFolderTarget): Promise<{ ok: true; path: string }> {
    const comfy = await this.findComfyDir();
    const fallbackComfyDir = path.join(this.installDir, 'ComfyUI_windows_portable', 'ComfyUI');
    const comfyDir = comfy?.comfyDir ?? fallbackComfyDir;
    const modelsDir = comfy?.modelsDir ?? path.join(comfyDir, 'models');
    const customNodesDir = comfy?.customNodesDir ?? path.join(comfyDir, 'custom_nodes');
    let dir: string;
    if (target.kind === 'poses') {
      dir = this.posesDir;
    } else if (target.kind === 'models') {
      dir = modelsDir;
    } else if (target.kind === 'customNodes') {
      dir = customNodesDir;
    } else if (target.kind === 'model') {
      const model = this.config.models.find((item) => item.id === target.id);
      if (!model) throw new ComfyUiHttpError(404, 'Unknown model resource.');
      dir = path.join(modelsDir, model.directory);
    } else {
      const node = this.config.customNodes.find((item) => item.id === target.id);
      if (!node) throw new ComfyUiHttpError(404, 'Unknown custom node resource.');
      dir = path.join(customNodesDir, node.folder);
    }
    await mkdir(dir, { recursive: true });
    this.revealFolder(dir);
    return { ok: true, path: path.relative(this.rootDir, dir).replace(/\\/g, '/') };
  }

  async startModelDownloads(ids?: string[]): Promise<ComfyUiStatus> {
    if (this.modelsRunning || isActiveTask(this.modelsTask)) return this.status();
    const installed = await this.findInstalled();
    if (!installed) {
      throw new ComfyUiHttpError(409, 'Install ComfyUI before downloading models.');
    }
    const comfy = await this.findComfyDir();
    if (!comfy) {
      throw new ComfyUiHttpError(409, 'Could not locate ComfyUI in the installation.');
    }
    const modelsDir = await findModelsDir(comfy.comfyDir);
    if (!modelsDir) {
      throw new ComfyUiHttpError(409, 'Could not locate ComfyUI/models in the installation.');
    }
    const wanted = ids && ids.length > 0 ? new Set(ids) : null;
    const candidates = this.config.models.filter(
      (model) => Boolean(model.url) && (!wanted || wanted.has(model.id)),
    );
    if (candidates.length === 0) {
      this.modelsTask = createTask('done', 'No automatic model downloads are configured.');
      return this.status();
    }
    this.modelsRunning = true;
    for (const model of candidates) {
      this.modelTasks.set(model.id, createTask('queued', 'Queued.'));
    }
    const aggregate = createTask(
      'queued',
      `Preparing ${candidates.length} model download${candidates.length === 1 ? '' : 's'}…`,
    );
    this.modelsTask = aggregate;
    void this.runModelDownloads(candidates, modelsDir, aggregate).finally(() => {
      this.modelsRunning = false;
    });
    return this.status();
  }

  private async runModelDownloads(
    selected: readonly ComfyModelConfig[],
    modelsDir: string,
    aggregate: ComfyTaskState,
  ): Promise<void> {
    let completedBytes = 0;
    let knownTotal: number | null = 0;
    try {
      for (const model of selected) {
        const task = this.modelTasks.get(model.id);
        if (!task || !model.url) continue;
        const targetPath = path.join(modelsDir, model.directory, model.filename);
        try {
          const existing = await stat(targetPath).catch(() => null);
          if (existing?.isFile() && existing.size > 0) {
            task.bytesDone = existing.size;
            task.bytesTotal = existing.size;
            updateTask(task, { phase: 'done', message: 'Already installed.', error: null });
            completedBytes += existing.size;
            if (knownTotal !== null) knownTotal += existing.size;
            continue;
          }
          updateTask(task, {
            phase: 'downloading',
            message: `Downloading ${model.filename}…`,
            bytesDone: 0,
            bytesTotal: null,
            error: null,
          });
          updateTask(aggregate, {
            phase: 'downloading',
            message: `Downloading ${model.label}…`,
            bytesDone: completedBytes,
          });
          await this.downloadFile(model.url, targetPath, (done, total) => {
            updateTask(task, { bytesDone: done, bytesTotal: total });
            updateTask(aggregate, {
              bytesDone: completedBytes + done,
              bytesTotal: total !== null && knownTotal !== null ? knownTotal + total : null,
            });
            if (total === null) knownTotal = null;
          });
          updateTask(task, { phase: 'done', message: 'Installed.', error: null });
          completedBytes += task.bytesDone;
          if (task.bytesTotal !== null && knownTotal !== null) knownTotal += task.bytesTotal;
          else knownTotal = null;
        } catch (error) {
          updateTask(task, {
            phase: 'error',
            message: 'Model download failed.',
            error: errorMessage(error),
          });
          throw error;
        }
      }
      updateTask(aggregate, {
        phase: 'done',
        message: 'Required models downloaded.',
        error: null,
      });
    } catch (error) {
      updateTask(aggregate, {
        phase: 'error',
        message: 'Model download failed.',
        error: errorMessage(error),
      });
      for (const model of selected) {
        const task = this.modelTasks.get(model.id);
        if (task && task.phase === 'queued') {
          updateTask(task, {
            phase: 'error',
            message: 'Stopped.',
            error: 'Stopped after another model download failed.',
          });
        }
      }
    }
  }
}

export async function handleComfyUiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  service: ComfyUiService,
): Promise<void> {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname !== COMFYUI_API_BASE && !url.pathname.startsWith(`${COMFYUI_API_BASE}/`)) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }
  const rest = url.pathname.slice(COMFYUI_API_BASE.length).replace(/^\/+/, '');
  const parts = rest.split('/').filter(Boolean);

  try {
    if (parts.length === 1 && parts[0] === 'status') {
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      sendJson(res, 200, await service.status(url.searchParams.get('baseUrl') ?? undefined));
      return;
    }
    if (parts.length === 1 && parts[0] === 'install') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      sendJson(res, 200, await service.startInstall());
      return;
    }
    if (parts.length === 1 && parts[0] === 'launch') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      sendJson(res, 200, await service.launch());
      return;
    }
    if (parts.length === 2 && parts[0] === 'models' && parts[1] === 'download') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      const body = await readBody(req);
      let ids: string[] | undefined;
      if (body.length > 0) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(body.toString('utf8')) as unknown;
        } catch {
          throw new ComfyUiHttpError(400, 'Invalid JSON body.');
        }
        if (isRecord(parsed) && Array.isArray(parsed.ids)) {
          ids = parsed.ids.filter((id): id is string => typeof id === 'string');
        }
      }
      sendJson(res, 200, await service.startModelDownloads(ids));
      return;
    }
    if (parts.length === 2 && parts[0] === 'custom-nodes' && parts[1] === 'install') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      const body = await readBody(req);
      let ids: string[] | undefined;
      if (body.length > 0) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(body.toString('utf8')) as unknown;
        } catch {
          throw new ComfyUiHttpError(400, 'Invalid JSON body.');
        }
        if (isRecord(parsed) && Array.isArray(parsed.ids)) {
          ids = parsed.ids.filter((id): id is string => typeof id === 'string');
        }
      }
      sendJson(res, 200, await service.startCustomNodeInstall(ids));
      return;
    }
    if (parts.length === 1 && parts[0] === 'generate-place') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      const body = await readBody(req);
      let parsed: unknown;
      try {
        parsed = JSON.parse(body.toString('utf8')) as unknown;
      } catch {
        throw new ComfyUiHttpError(400, 'Invalid JSON body.');
      }
      if (!isRecord(parsed)) throw new ComfyUiHttpError(400, 'A generation payload is required.');
      const textField = (key: string): string =>
        typeof parsed[key] === 'string' ? (parsed[key] as string) : '';
      const job = await service.startPlaceBackgroundGeneration({
        ...(typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
          ? { baseUrl: parsed.baseUrl.trim() }
          : {}),
        placeId: textField('placeId'),
        environmentTags: textField('environmentTags'),
        ...(typeof parsed.loraStrength === 'number' && Number.isFinite(parsed.loraStrength)
          ? { loraStrength: parsed.loraStrength }
          : {}),
        ...(typeof parsed.seed === 'number' && Number.isFinite(parsed.seed)
          ? { seed: parsed.seed }
          : {}),
      });
      sendJson(res, 200, { job });
      return;
    }
    if (parts[0] === 'generate') {
      if (parts.length === 1 && method === 'POST') {
        const body = await readBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(body.toString('utf8')) as unknown;
        } catch {
          throw new ComfyUiHttpError(400, 'Invalid JSON body.');
        }
        if (!isRecord(parsed)) throw new ComfyUiHttpError(400, 'A generation payload is required.');
        const textField = (key: string): string =>
          typeof parsed[key] === 'string' ? (parsed[key] as string) : '';
        const job = await service.startSpriteGeneration({
          ...(typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
            ? { baseUrl: parsed.baseUrl.trim() }
            : {}),
          characterId: textField('characterId'),
          appearanceTags: textField('appearanceTags'),
          outfitId: textField('outfitId'),
          outfitName: textField('outfitName'),
          outfitTags: textField('outfitTags'),
          poseId: textField('poseId'),
          ...(typeof parsed.seed === 'number' && Number.isFinite(parsed.seed)
            ? { seed: parsed.seed }
            : {}),
        });
        sendJson(res, 200, { job });
        return;
      }
      if (parts.length === 2 && method === 'GET') {
        const job = service.getGenerationJob(parts[1] ?? '');
        if (!job) throw new ComfyUiHttpError(404, 'Generation job not found.');
        sendJson(res, 200, { job });
        return;
      }
      if (parts.length === 4 && parts[2] === 'output' && method === 'GET') {
        const output = service.readGenerationOutput(parts[1] ?? '', parts[3] ?? '');
        res.statusCode = 200;
        res.setHeader('Content-Type', output.mime);
        res.setHeader('Cache-Control', 'no-store');
        res.end(output.bytes);
        return;
      }
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    if (parts[0] === 'poses') {
      if (parts.length === 1 && method === 'GET') {
        sendJson(res, 200, { poses: await service.listPoses() });
        return;
      }
      if (parts.length === 1 && method === 'POST') {
        const body = await readBody(req);
        let parsed: unknown;
        try {
          parsed = JSON.parse(body.toString('utf8')) as unknown;
        } catch {
          throw new ComfyUiHttpError(400, 'Invalid JSON body.');
        }
        if (!isRecord(parsed)) throw new ComfyUiHttpError(400, 'A pose payload is required.');
        const name = typeof parsed.name === 'string' ? parsed.name : '';
        const tag = typeof parsed.tag === 'string' ? parsed.tag : '';
        let image: ComfyPoseSaveInput['image'];
        if (isRecord(parsed.image)) {
          if (typeof parsed.image.dataUrl !== 'string' || typeof parsed.image.mime !== 'string') {
            throw new ComfyUiHttpError(400, 'Invalid skeleton image payload.');
          }
          image = {
            name: typeof parsed.image.name === 'string' ? parsed.image.name : 'skeleton.png',
            mime: parsed.image.mime,
            dataUrl: parsed.image.dataUrl,
          };
        }
        const poses = await service.savePose({
          ...(typeof parsed.id === 'string' ? { id: parsed.id } : {}),
          name,
          tag,
          ...(image ? { image } : {}),
        });
        sendJson(res, 200, { poses });
        return;
      }
      if (parts.length === 2 && method === 'DELETE') {
        const id = parts[1] ?? '';
        if (!POSE_ID_RE.test(id)) throw new ComfyUiHttpError(400, 'Invalid pose id.');
        sendJson(res, 200, { poses: await service.deletePose(id) });
        return;
      }
      if (parts.length === 3 && parts[2] === 'image' && method === 'GET') {
        const id = parts[1] ?? '';
        if (!POSE_ID_RE.test(id)) throw new ComfyUiHttpError(400, 'Invalid pose id.');
        const image = await service.readPoseImage(id);
        res.statusCode = 200;
        res.setHeader('Content-Type', image.mime);
        res.setHeader('Cache-Control', 'no-store');
        res.end(image.bytes);
        return;
      }
      sendJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    if (parts.length === 1 && parts[0] === 'base-frame') {
      if (method !== 'GET') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      const characterId = url.searchParams.get('characterId') ?? '';
      const outfitId = url.searchParams.get('outfitId') ?? '';
      const frame = await service.readBaseFrame(characterId, outfitId);
      if (!frame) {
        sendJson(res, 404, { error: 'No un-masked base frame found for this outfit.' });
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', frame.mime);
      res.setHeader('Cache-Control', 'no-store');
      res.end(frame.bytes);
      return;
    }
    if (parts.length === 1 && parts[0] === 'open-folder') {
      if (method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      const body = await readBody(req);
      let parsed: unknown;
      try {
        parsed = JSON.parse(body.toString('utf8')) as unknown;
      } catch {
        throw new ComfyUiHttpError(400, 'Invalid JSON body.');
      }
      if (!isRecord(parsed) || typeof parsed.kind !== 'string') {
        throw new ComfyUiHttpError(400, 'A folder target is required.');
      }
      const kind = parsed.kind;
      if (kind === 'models' || kind === 'customNodes' || kind === 'poses') {
        sendJson(res, 200, await service.openFolder({ kind }));
        return;
      }
      if ((kind === 'model' || kind === 'customNode') && typeof parsed.id === 'string') {
        sendJson(
          res,
          200,
          await service.openFolder(
            kind === 'model' ? { kind, id: parsed.id } : { kind, id: parsed.id },
          ),
        );
        return;
      }
      throw new ComfyUiHttpError(400, 'Invalid folder target.');
    }
    sendJson(res, 404, { error: 'Not found' });
  } catch (error) {
    if (error instanceof ComfyUiHttpError) {
      sendJson(res, error.status, { error: error.message });
      return;
    }
    sendJson(res, 500, { error: errorMessage(error) });
  }
}

export function comfyUiPlugin(options: ComfyUiPluginOptions = {}): Plugin {
  const rootDir = options.rootDir ?? fileURLToPath(new URL('.', import.meta.url));
  const service = new ComfyUiService({ ...options, rootDir });

  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    if (!req.url || !req.url.startsWith(COMFYUI_API_BASE)) {
      next();
      return;
    }
    void handleComfyUiRequest(req, res, service).catch((error: unknown) => {
      if (!res.headersSent) {
        sendJson(res, 500, { error: errorMessage(error) });
      } else {
        res.end();
      }
    });
  };

  return {
    name: 'street-view-comfyui',
    configureServer(server) {
      server.middlewares.use(middleware);
      server.config.logger.info(`  ➜  ComfyUI setup service: ${COMFYUI_API_BASE}`);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
