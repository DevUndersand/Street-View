import { useCallback, useEffect, useRef, useState } from 'react';
import { platform } from '@/platform';
import type {
  ComfyFolderTarget,
  ComfyTaskPhase,
  ComfyTaskState,
  ComfyUiStatus,
} from '@/imagegen/comfyuiTypes';
import { ComfyPoseSettings } from './ComfyPoseSettings';
import styles from './ComfyUiSettingsPanel.module.css';

interface ComfyUiSettingsPanelProps {
  baseUrl: string;
  onBaseUrlChange: (baseUrl: string) => void;
}

const ACTIVE_PHASES: readonly ComfyTaskPhase[] = ['queued', 'downloading', 'extracting'];
const LAUNCH_POLL_LIMIT = 25;

function isActiveTask(task: ComfyTaskState | null | undefined): boolean {
  return Boolean(task && ACTIVE_PHASES.includes(task.phase));
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

function TaskProgress({ task }: { task: ComfyTaskState }) {
  const downloading = task.phase === 'downloading';
  const extracting = task.phase === 'extracting';
  const percent =
    downloading && task.bytesTotal !== null && task.bytesTotal > 0
      ? Math.min(100, Math.round((task.bytesDone / task.bytesTotal) * 100))
      : null;
  const showMeter = downloading || extracting;
  return (
    <div className={styles.task} data-phase={task.phase}>
      <div className={styles.taskHead}>
        <span>{task.message}</span>
        {downloading && task.bytesDone > 0 && (
          <span className={styles.taskBytes}>
            {formatBytes(task.bytesDone)}
            {task.bytesTotal !== null ? ` / ${formatBytes(task.bytesTotal)}` : ''}
            {percent !== null ? ` · ${percent}%` : ''}
          </span>
        )}
      </div>
      {showMeter && (
        <div
          className={styles.meter}
          role="progressbar"
          aria-valuemin={extracting ? undefined : 0}
          aria-valuemax={extracting ? undefined : 100}
          aria-valuenow={percent ?? undefined}
          aria-label={extracting ? 'Extracting portable ComfyUI' : undefined}
        >
          <span
            className={extracting ? styles.meterIndeterminate : undefined}
            style={downloading && percent !== null ? { width: `${percent}%` } : undefined}
          />
        </div>
      )}
      {task.error && (
        <p className={styles.taskError} role="alert">
          {task.error}
        </p>
      )}
    </div>
  );
}

/**
 * Settings → ComfyUI: connect to a local ComfyUI server, install the portable
 * build into Data/ComfyUI, launch it, and set up the configured required
 * resources (auto-download models, install custom node packs, plus manual
 * download links and folder shortcuts for resources that cannot be automated).
 */
export function ComfyUiSettingsPanel({ baseUrl, onBaseUrlChange }: ComfyUiSettingsPanelProps) {
  const [status, setStatus] = useState<ComfyUiStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<'test' | 'install' | 'launch' | 'resources' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [launchPolls, setLaunchPolls] = useState(0);
  const baseUrlRef = useRef(baseUrl);
  baseUrlRef.current = baseUrl;

  const refresh = useCallback(async (): Promise<ComfyUiStatus | null> => {
    try {
      const next = await platform.comfyui.status(baseUrlRef.current);
      setStatus(next);
      setError(null);
      return next;
    } catch (caught) {
      setError(errorText(caught));
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const next = await platform.comfyui.status(baseUrlRef.current);
        if (!cancelled) {
          setStatus(next);
          setError(null);
        }
      } catch (caught) {
        if (!cancelled) setError(errorText(caught));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const installActive = isActiveTask(status?.installTask);
  const modelsActive = isActiveTask(status?.modelsTask);
  const customNodesActive = isActiveTask(status?.customNodesTask);
  const resourcesActive = modelsActive || customNodesActive;
  const launching = launchPolls > 0 && !status?.connected;

  useEffect(() => {
    if (!status) return;
    if (status.connected && launchPolls > 0) setLaunchPolls(0);
  }, [status, launchPolls]);

  useEffect(() => {
    const shouldPoll =
      Boolean(status) && (installActive || modelsActive || customNodesActive || launching);
    if (!shouldPoll) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        await refresh();
        if (launching) setLaunchPolls((current) => Math.max(0, current - 1));
      })();
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [status, installActive, modelsActive, customNodesActive, launching, refresh]);

  const runAction = async (
    kind: 'test' | 'install' | 'launch' | 'resources',
    run: () => Promise<ComfyUiStatus | null>,
  ): Promise<void> => {
    if (action !== null) return;
    setAction(kind);
    setError(null);
    setNote(null);
    try {
      const next = await run();
      if (next) setStatus(next);
      if (kind === 'test') {
        setNote(next?.connected ? 'Connected to ComfyUI.' : null);
      } else if (kind === 'install') {
        setNote(
          next?.installed
            ? 'ComfyUI is already installed.'
            : 'Downloading portable ComfyUI. This can take a while.',
        );
      } else if (kind === 'launch') {
        setLaunchPolls(LAUNCH_POLL_LIMIT);
        setNote(
          next?.connected ? 'ComfyUI is already running.' : 'Launching ComfyUI and waiting for it…',
        );
      } else {
        setNote('Downloading models and installing custom nodes…');
      }
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setAction(null);
    }
  };

  const setupResources = async (): Promise<ComfyUiStatus | null> => {
    const results = await Promise.allSettled([
      platform.comfyui.downloadModels(),
      platform.comfyui.installCustomNodes(),
    ]);
    const latest = await refresh();
    const failed = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    if (failed) throw failed.reason;
    return latest;
  };

  const openFolder = async (target: ComfyFolderTarget): Promise<void> => {
    setError(null);
    try {
      await platform.comfyui.openFolder(target);
    } catch (caught) {
      setError(errorText(caught));
    }
  };

  const busy = action !== null;
  const models = status?.models ?? [];
  const customNodes = status?.customNodes ?? [];
  const installedModels = models.filter((model) => model.installed).length;
  const installedNodes = customNodes.filter((node) => node.installed).length;
  const totalResources = models.length + customNodes.length;
  const installedResources = installedModels + installedNodes;
  const hasPendingAuto =
    models.some((model) => model.downloadable && !model.installed) ||
    customNodes.some((node) => Boolean(node.repo) && !node.installed);

  return (
    <div className={styles.wrap}>
      <p className={styles.intro}>
        Connect Street View to a local ComfyUI instance. Street View can download the portable
        Windows build into <code>Data/ComfyUI</code>, launch it, and set up the required models and
        custom nodes listed in <code>app/config/comfyui.json</code>.
      </p>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className={styles.note} role="status">
          {note}
        </p>
      )}

      <section className={styles.card}>
        <div className={styles.cardHead}>
          <div>
            <h3 className={styles.cardTitle}>Connection</h3>
            <p className={styles.hint}>Default local ComfyUI address: http://127.0.0.1:8188</p>
          </div>
          <span
            className={`${styles.pill} ${status?.connected ? styles.pillOk : styles.pillOff}`}
            role="status"
          >
            {status?.connected ? 'Connected' : 'Not connected'}
          </span>
        </div>
        <label className={styles.field} htmlFor="comfyui-base-url">
          <span className={styles.fieldLabel}>ComfyUI URL</span>
          <input
            id="comfyui-base-url"
            className={styles.input}
            type="text"
            value={baseUrl}
            spellCheck={false}
            autoComplete="off"
            placeholder="http://127.0.0.1:8188"
            onChange={(event) => onBaseUrlChange(event.target.value)}
          />
        </label>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnOutline}
            disabled={busy || loading}
            onClick={() =>
              void runAction('test', () => platform.comfyui.status(baseUrlRef.current))
            }
          >
            <span className={styles.unskew}>
              {action === 'test' ? 'Testing…' : 'Test connection'}
            </span>
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            disabled={busy || loading}
            onClick={() => void refresh()}
          >
            <span className={styles.unskew}>{loading ? 'Checking…' : 'Refresh'}</span>
          </button>
          {status?.connected && status.serverVersion && (
            <span className={styles.version}>ComfyUI {status.serverVersion}</span>
          )}
        </div>
        {status && !status.connected && status.connectionError && (
          <p className={styles.muted}>Last check: {status.connectionError}</p>
        )}
      </section>

      <section className={styles.card}>
        <div className={styles.cardHead}>
          <div>
            <h3 className={styles.cardTitle}>Installation</h3>
            <p className={styles.hint}>
              Install folder: <code>{status?.installDir || 'Data/ComfyUI'}</code>
            </p>
          </div>
          <span className={`${styles.pill} ${status?.installed ? styles.pillOk : styles.pillOff}`}>
            {status?.installed ? 'Installed' : 'Not installed'}
          </span>
        </div>
        {status?.launcher && (
          <p className={styles.hint}>
            Launcher: <code>{status.launcher}</code>
          </p>
        )}
        {status?.installTask && <TaskProgress task={status.installTask} />}
        <div className={styles.actions}>
          {!status?.installed ? (
            <button
              type="button"
              className={styles.btnPrimary}
              disabled={busy || installActive || loading}
              onClick={() => void runAction('install', () => platform.comfyui.install())}
            >
              <span className={styles.unskew}>
                {installActive || action === 'install'
                  ? 'Installing ComfyUI…'
                  : 'Download & install ComfyUI'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              className={styles.btnOutline}
              disabled={busy || launching || installActive || status?.connected || loading}
              onClick={() => void runAction('launch', () => platform.comfyui.launch())}
            >
              <span className={styles.unskew}>
                {launching || action === 'launch'
                  ? 'Launching…'
                  : status?.connected
                    ? 'ComfyUI running'
                    : 'Launch ComfyUI'}
              </span>
            </button>
          )}
        </div>
      </section>

      <section className={styles.card}>
        <div className={styles.cardHead}>
          <div>
            <h3 className={styles.cardTitle}>Required resources</h3>
            <p className={styles.hint}>
              One click downloads the models with direct links and installs the custom node packs.
              Resources that need a manual download show a download page link and an Open folder
              button.
            </p>
          </div>
          <span className={styles.count}>
            {installedResources}/{totalResources} installed
          </span>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={busy || resourcesActive || !status?.installed || loading || !hasPendingAuto}
            onClick={() => void runAction('resources', setupResources)}
          >
            <span className={styles.unskew}>
              {resourcesActive || action === 'resources'
                ? 'Setting up resources…'
                : 'Download & set up resources'}
            </span>
          </button>
          {!status?.installed && (
            <span className={styles.muted}>Install ComfyUI first to download resources.</span>
          )}
          {status?.installed && totalResources > 0 && !hasPendingAuto && (
            <span className={styles.muted}>Automatic resources are installed.</span>
          )}
        </div>
        {status?.modelsTask && <TaskProgress task={status.modelsTask} />}
        {status?.customNodesTask && <TaskProgress task={status.customNodesTask} />}

        {models.length > 0 && (
          <>
            <h4 className={styles.subTitle}>Models</h4>
            <ul className={styles.modelList} aria-label="Required models">
              {models.map((model) => {
                const modelActive = isActiveTask(model.task);
                const statusLabel = model.installed
                  ? 'Installed'
                  : modelActive
                    ? model.task?.phase === 'downloading'
                      ? 'Downloading'
                      : 'Queued'
                    : model.task?.phase === 'error'
                      ? 'Failed'
                      : model.downloadable
                        ? 'Missing'
                        : 'Manual';
                return (
                  <li key={model.id} className={styles.modelRow}>
                    <div className={styles.modelInfo}>
                      <span className={styles.modelLabel}>{model.label}</span>
                      <span className={styles.modelPath}>
                        {model.directory}/{model.filename}
                      </span>
                      {model.note && <span className={styles.modelNote}>{model.note}</span>}
                    </div>
                    <div className={styles.modelSide}>
                      <span
                        className={`${styles.pill} ${
                          model.installed
                            ? styles.pillOk
                            : model.downloadable
                              ? styles.pillOff
                              : styles.pillManual
                        }`}
                      >
                        {statusLabel}
                      </span>
                      {model.sourceUrl && !model.installed && (
                        <a
                          className={styles.linkBtn}
                          href={model.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Download page for ${model.label}`}
                        >
                          Download page
                        </a>
                      )}
                      <button
                        type="button"
                        className={styles.smallBtn}
                        aria-label={`Open folder for ${model.label}`}
                        onClick={() => void openFolder({ kind: 'model', id: model.id })}
                      >
                        Open folder
                      </button>
                    </div>
                    {model.task && (modelActive || model.task.error) && (
                      <TaskProgress task={model.task} />
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {customNodes.length > 0 && (
          <>
            <h4 className={styles.subTitle}>Custom nodes</h4>
            <ul className={styles.modelList} aria-label="Custom nodes">
              {customNodes.map((node) => {
                const nodeActive = isActiveTask(node.task);
                const statusLabel = node.installed
                  ? 'Installed'
                  : nodeActive
                    ? node.task?.phase === 'downloading'
                      ? 'Installing'
                      : 'Queued'
                    : node.task?.phase === 'error'
                      ? 'Failed'
                      : 'Missing';
                return (
                  <li key={node.id} className={styles.modelRow}>
                    <div className={styles.modelInfo}>
                      <span className={styles.modelLabel}>{node.label}</span>
                      <span className={styles.modelPath}>custom_nodes/{node.folder}</span>
                      {node.note && <span className={styles.modelNote}>{node.note}</span>}
                    </div>
                    <div className={styles.modelSide}>
                      <span
                        className={`${styles.pill} ${
                          node.installed ? styles.pillOk : styles.pillOff
                        }`}
                      >
                        {statusLabel}
                      </span>
                      {node.sourceUrl && (
                        <a
                          className={styles.linkBtn}
                          href={node.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Source page for ${node.label}`}
                        >
                          Source
                        </a>
                      )}
                      <button
                        type="button"
                        className={styles.smallBtn}
                        aria-label={`Open folder for ${node.label}`}
                        onClick={() => void openFolder({ kind: 'customNode', id: node.id })}
                      >
                        Open folder
                      </button>
                    </div>
                    {node.task && (nodeActive || node.task.error) && (
                      <TaskProgress task={node.task} />
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      <ComfyPoseSettings />
    </div>
  );
}
