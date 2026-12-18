// description: ACE-Music V1 Flash through audio.cpp (audiocpp_cli, GGUF Q8_0 / F16), behind the same job calls as the other engines.
// exports: createAceMusic | ACE_MUSIC_MODELS
// used_by: server.mjs
// related: lib.mjs — ACE-Step through ComfyUI; yue2-cpp.mjs — YuE2 through yue2.cpp; ai-audio.mjs — ffmpeg helpers
// rules:   Everything stays on this computer. The CLI is started per song (it loads the GGUF itself), the WAV it writes is
//          converted to FLAC + MP3 with ffmpeg and copied into the library only when both files exist. A job the engine no
//          longer knows is LOST, never resubmitted.
// agent:   lead | 2026-12-18 | ACE-Music V1 Flash (GGUF) support.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLI_NAME = process.platform === 'win32' ? 'audiocpp_cli.exe' : 'audiocpp_cli';
const maxDuration = 600;

/** The two packages asked for: Q8 (default) and F16. Bytes and names match the Hugging Face repository. */
export const ACE_MUSIC_MODELS = [
  {
    id: 'q8_0',
    label: 'Q8_0',
    file: 'ace-music-v1-flash-q8_0.gguf',
    bytes: 6772988896,
    hint: 'Recommended · 6.77 GB · about 6.5 GB of VRAM with the memory saver',
  },
  {
    id: 'f16',
    label: 'F16',
    file: 'ace-music-v1-flash-f16.gguf',
    bytes: 10301631456,
    hint: 'Full precision · 10.30 GB · about 12 GB of VRAM',
  },
];

function walk(dir, depth, wanted, found) {
  if (!dir || depth < 0 || found.length >= 4) return;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === wanted) found.push(full);
    else if (entry.isDirectory() && !['.git', 'node_modules'].includes(entry.name)) walk(full, depth - 1, wanted, found);
  }
}

function findCli(settings, dataDir) {
  const explicit = typeof settings.bin === 'string' ? settings.bin.trim() : '';
  if (explicit && fs.existsSync(explicit)) return explicit;
  const roots = [path.join(dataDir, 'audio-cpp'), path.join(dataDir, 'audio.cpp'), dataDir, process.cwd()];
  for (const root of roots) {
    const found = [];
    walk(root, 4, CLI_NAME, found);
    if (found.length) return found[0];
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.join(dir, CLI_NAME);
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

/** Every CLI found under the data folder (a CUDA build and a Vulkan build can sit side by side). */
function findCliBuilds(dataDir) {
  const roots = [path.join(dataDir, 'audio-cpp'), path.join(dataDir, 'audio.cpp'), dataDir, process.cwd()];
  const seen = new Set();
  const builds = [];
  for (const root of roots) {
    if (!root) continue;
    const found = [];
    walk(root, 4, CLI_NAME, found);
    for (const bin of found) {
      const key = path.resolve(bin).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      builds.push({ bin, backend: detectBackend(bin) });
      if (builds.length >= 4) return builds;
    }
  }
  return builds;
}

/**
 * The backend that the CLI folder actually carries (ggml-cuda.dll or ggml-vulkan.dll). A folder with neither
 * falls back to CPU.
 */
function detectBackend(bin) {
  try {
    const names = fs.readdirSync(path.dirname(bin)).map(name => name.toLowerCase());
    if (names.some(name => name.startsWith('ggml-cuda') || name.startsWith('libggml-cuda'))) return 'cuda';
    if (names.some(name => name.startsWith('ggml-vulkan') || name.startsWith('libggml-vulkan'))) return 'vulkan';
  } catch {
    /* unreadable folder */
  }
  return 'cpu';
}

/**
 * On a laptop the first Vulkan device is often the integrated GPU: pick the discrete one (type "gpu") so a song
 * does not run on the iGPU. Returns null when there is nothing to choose.
 */
function resolveDevice(bin, backend, dataDir) {
  if (backend !== 'vulkan') return null;
  try {
    const stdout = execFileSync(bin, ['--list-devices', '--json'], {
      cwd: path.dirname(bin),
      env: { ...process.env, PATH: [...cudaRuntimeDirs(dataDir), process.env.PATH || ''].join(path.delimiter) },
      timeout: 15000,
      encoding: 'utf8',
      windowsHide: true,
    });
    const start = stdout.indexOf('{');
    const parsed = JSON.parse(start >= 0 ? stdout.slice(start) : stdout);
    const devices = (parsed.devices || []).filter(device => device.backend === 'vulkan');
    const chosen = devices.find(device => device.type === 'gpu') || devices.find(device => device.type === 'igpu');
    return chosen && Number.isInteger(chosen.index) ? chosen.index : null;
  } catch {
    return null;
  }
}

/**
 * The Windows CUDA build of audio.cpp links the CUDA 12 runtime (cudart/cublas) but does not ship it.
 * A ComfyUI or torch installation on the same PC normally has it: those folders are put on PATH for the CLI.
 */
function cudaRuntimeDirs(dataDir) {
  const dirs = [];
  if (process.env.CUDA_PATH) dirs.push(path.join(process.env.CUDA_PATH, 'bin'));
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const cudaRoot = path.join(programFiles, 'NVIDIA GPU Computing Toolkit', 'CUDA');
  try {
    for (const name of fs.readdirSync(cudaRoot)) dirs.push(path.join(cudaRoot, name, 'bin'));
  } catch {
    /* no CUDA toolkit */
  }
  // torch wheels place the CUDA runtime next to their own DLLs.
  const torchCandidates = [
    path.join(dataDir, 'audio-cpp'),
    'C:\\Windows\\System32\\ACE-Step-1.5\\.venv\\Lib\\site-packages\\torch\\lib',
    path.join(process.env.LOCALAPPDATA || '', 'Comfy-Desktop', 'ComfyUI-Shared', '.venv', 'Lib', 'site-packages', 'torch', 'lib'),
    path.join(process.env.LOCALAPPDATA || '', 'Comfy-Desktop', 'ComfyUI-Installs'),
    path.join(process.env.USERPROFILE || '', 'Documents', 'ComfyUI', '.venv', 'Lib', 'site-packages', 'torch', 'lib'),
  ];
  const found = [];
  const scan = (dir, depth) => {
    if (!dir || depth < 0) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some(e => e.isFile() && e.name.toLowerCase() === 'cudart64_12.dll')) found.push(dir);
    if (found.length >= 3) return;
    for (const entry of entries) {
      if (entry.isDirectory() && !['node_modules', '.git'].includes(entry.name)) scan(path.join(dir, entry.name), depth - 1);
    }
  };
  for (const candidate of torchCandidates) scan(candidate, 5);
  return [...new Set([...dirs, ...found].filter(dir => {
    try {
      return fs.existsSync(path.join(dir, 'cudart64_12.dll'));
    } catch {
      return false;
    }
  }))];
}

/**
 * @param settings { bin?, modelsDir?, model?, backend?, threads?, memSaver?, mp3Bitrate? }
 * @param options  { dataDir, spawnImpl? }
 */
export function createAceMusic(settings = {}, { dataDir = '.', spawnImpl = spawn, log = () => {} } = {}) {
  const base = path.join(dataDir, 'ace-music');
  const modelsDir = typeof settings.modelsDir === 'string' && settings.modelsDir.trim()
    ? settings.modelsDir.trim()
    : path.join(dataDir, 'models', 'ace-music');
  let selected = ACE_MUSIC_MODELS.some(m => m.id === settings.model) ? settings.model : 'q8_0';
  const threads = Number.isInteger(settings.threads) && settings.threads > 0 ? settings.threads : Math.min(8, os.cpus().length || 4);
  const memSaver = ['off', 'balanced', 'aggressive'].includes(settings.memSaver) ? settings.memSaver : 'balanced';
  // 'auto' follows the DLLs in the CLI folder: the CUDA build on most cards, the Vulkan build when CUDA is unstable.
  const backendSetting = typeof settings.backend === 'string' && settings.backend ? settings.backend : 'auto';
  const mp3Bitrate = settings.mp3Bitrate || 192;
  /** Jobs started by this run: id -> { child, status, text, wav, startedAt, error } */
  const running = new Map();
  /** Jobs that already finished: id -> { status, output?, error? } (the last 32) */
  const finished = new Map();

  const ffmpeg = args =>
    new Promise((resolve, reject) => {
      const child = spawnImpl('ffmpeg', args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      child.stderr?.on('data', d => (err += d));
      child.on('error', reject);
      child.on('close', code => (code === 0 ? resolve() : reject(new Error('ffmpeg: ' + String(err).slice(-300)))));
    });

  function models() {
    return ACE_MUSIC_MODELS.map(model => {
      const file = path.join(modelsDir, model.file);
      let bytes = 0;
      try {
        bytes = fs.statSync(file).size;
      } catch {
        /* not downloaded yet */
      }
      return { ...model, path: file, present: bytes >= model.bytes, bytes };
    });
  }

  /** A partial download is not a model: a file counts as present only when its size matches. */
  function current() {
    const list = models();
    return list.find(m => m.id === selected) || list[0];
  }

  // Builds that worked, by package: after a retry succeeds the next song starts on that build directly.
  const preferredBins = new Map();

  /**
   * Which audio.cpp build to use for a package when several sit under the data folder. Q8 runs on the Vulkan
   * build where the CUDA build's Q8 kernel crashes (8 GB Ada laptops), F16 runs on the CUDA build because the
   * Vulkan build needs more memory than an 8 GB card has. A single build is always used as it is.
   */
  function binFor(modelId) {
    const remembered = preferredBins.get(modelId);
    if (remembered && fs.existsSync(remembered)) return remembered;
    const builds = findCliBuilds(dataDir);
    const wanted = modelId === 'q8_0' ? 'vulkan' : 'cuda';
    const pick = builds.find(build => build.backend === wanted) || builds.find(build => build.backend !== 'cpu');
    return pick ? pick.bin : findCli(settings, dataDir);
  }

  function health() {
    const bin = binFor(selected);
    const list = models();
    const model = current();
    const any = list.some(m => m.present);
    let message = '';
    if (!bin) message = `audio.cpp (${CLI_NAME}) was not found. Put it in ${path.join(dataDir, 'audio-cpp')} or set its path in the settings.`;
    else if (!any) message = `No ACE-Music GGUF in ${modelsDir}. Download Q8_0 or F16 from audio-cpp/ACE-Music-V1-Flash-GGUF.`;
    else if (!model.present) message = `${model.file} is not downloaded yet (${Math.round(model.bytes / (1024 * 1024 * 1024) * 10) / 10} GB expected).`;
    return {
      online: !!bin && any,
      ready: !!bin && model.present,
      backend: 'ace-music',
      message,
      model: model.id,
      models: list.map(({ path: file, ...rest }) => ({ ...rest, path: file })),
      bin,
    };
  }

  function jobFolder(id) {
    if (!UUID.test(String(id))) throw new Error('Invalid job identifier.');
    return path.join(base, String(id).toLowerCase());
  }

  function remember(id, result) {
    finished.set(id, result);
    while (finished.size > 32) finished.delete(finished.keys().next().value);
  }

  /** One song at a time: each CLI loads a 6.8-10.3 GB model, so variants wait in line instead of fighting for VRAM. */
  const queue = [];
  let activeId = null;
  function startNext() {
    if (activeId) return;
    const job = queue.shift();
    if (!job) return;
    activeId = job.id;
    try {
      startJob(job);
    } catch (error) {
      remember(job.id, { status: 'FAILED', error: error.message });
      running.delete(job.id);
      activeId = null;
      startNext();
    }
  }

  /** Queue one song. Returns at once: progress is read from the log and asked with status(). */
  function submit(job) {
    if (!job.aceModel) job.aceModel = selected;
    const bin = job.aceCli && fs.existsSync(job.aceCli) ? job.aceCli : binFor(job.aceModel);
    const model = models().find(m => m.id === job.aceModel && m.present) || current();
    if (!bin) throw new Error('audio.cpp (audiocpp_cli) was not found.');
    if (!model?.present) throw new Error('The ACE-Music model file is not downloaded yet.');
    if (!job.aceCli) job.aceCli = bin;
    const folder = jobFolder(job.id);
    fs.mkdirSync(folder, { recursive: true });
    running.set(job.id, { child: null, status: 'queued', text: 'Waiting in the queue', startedAt: Date.now(), error: null });
    queue.push(job);
    startNext();
    return { id: job.id, status: 'running' };
  }

  /** Start one song. Returns at once: progress is read from the log and asked with status(). */
  function startJob(job) {
    const id = job.id;
    const folder = jobFolder(id);
    fs.mkdirSync(folder, { recursive: true });
    const bin = job.aceCli && fs.existsSync(job.aceCli) ? job.aceCli : binFor(job.aceModel || selected);
    const chosenId = job.aceModel || selected;
    const model = models().find(m => m.id === chosenId && m.present) || current();
    if (!bin) throw new Error('audio.cpp (audiocpp_cli) was not found.');
    if (!model?.present) throw new Error('The ACE-Music model file is not downloaded yet.');
    const backend = backendSetting === 'auto' || job.aceCli ? detectBackend(bin) : backendSetting;
    const device = resolveDevice(bin, backend, dataDir);
    // The queued placeholder becomes the running job.
    const queued = running.get(id);
    if (queued) queued.text = 'Starting audio.cpp';
    const wav = path.join(folder, 'song.wav');
    const args = [
      '--task',
      'gen',
      '--family',
      'ace_music',
      '--model',
      model.path,
      '--backend',
      backend,
      '--threads',
      String(threads),
      '--text',
      String(job.input.tags || ''),
      '--request-option',
      `duration_sec=${Math.max(1, Math.min(maxDuration, Number(job.input.duration) || 30))}`,
      '--seed',
      String(job.input.seed >= 0 ? job.input.seed : randomInt(0, 4294967295)),
      '--out',
      wav,
      '--log',
    ];
    if (!job.input.instrumental && job.input.lyrics)
      args.push('--request-option', `lyrics=${job.input.lyrics}`);
    if (job.input.language && job.input.language !== 'auto' && job.input.language !== 'unknown' && !job.input.instrumental)
      args.push('--request-option', `language=${job.input.language}`);
    if (job.input.yueVariation !== undefined) args.push('--request-option', `loop_depth=${Math.min(3, Math.max(1, 1 + Math.round(job.input.yueVariation * 2)))}`);
    // The v0.9.8 CLI only honours the unprefixed key (the "ace_music." form is parsed but ignored there),
    // and takes a boolean; newer builds accept the same unprefixed true.
    if (memSaver !== 'off') args.push('--session-option', 'mem_saver=true');
    if (device !== null) args.push('--device', String(device));
    const entry = { child: null, status: 'running', text: 'Starting audio.cpp', wav, startedAt: Date.now(), error: null };
    const logFile = path.join(folder, 'cli.log');
    let logFd = null;
    try {
      logFd = fs.openSync(logFile, 'a');
      fs.writeSync(logFd, `# ${new Date().toISOString()}\n# ${bin} ${args.map(a => (/[^\w./:\\=-]/.test(a) ? JSON.stringify(a) : a)).join(' ')}\n`);
    } catch {
      /* the log is best effort */
    }
    const child = spawnImpl(bin, args, {
      cwd: path.dirname(bin),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PATH: [...cudaRuntimeDirs(dataDir), process.env.PATH || ''].join(path.delimiter),
      },
    });
    entry.child = child;
    running.set(id, entry);
    const onLine = raw => {
      const line = String(raw).trim();
      if (!line) return;
      try {
        if (logFd !== null) fs.writeSync(logFd, line + '\n');
      } catch {
        /* ignore */
      }
      const percent = /(\d{1,3}(?:\.\d+)?)\s*%/.exec(line);
      const stage = /\[(?:INFO|DEBUG)\]\s*(.+)$/.exec(line);
      entry.text = percent
        ? `${Math.floor(Number(percent[1]))}%`
        : (stage?.[1] || line).slice(0, 90);
    };
    let pending = '';
    const read = chunk => {
      pending += String(chunk);
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || '';
      for (const line of lines) onLine(line);
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.on?.('error', error => {
      entry.status = 'failed';
      entry.error = error.message;
    });
    child.on?.('close', code => {
      try {
        if (logFd !== null) fs.closeSync(logFd);
      } catch {
        /* ignore */
      }
      if (entry.status === 'cancelled') {
        remember(id, { status: 'CANCELLED' });
        running.delete(id);
      } else if (code === 0 && fs.existsSync(wav) && fs.statSync(wav).size > 2000) {
        preferredBins.set(model.id, bin);
        remember(id, { status: 'COMPLETED', output: { wav } });
        running.delete(id);
      } else {
        const tail = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').slice(-1500) : '';
        const missingRuntime = code === -1073741515 || code === 3221225781;
        const failure = `audio.cpp exited with code ${code}.${entry.error ? ' ' + entry.error : ''}${tail ? '\n' + tail : ''}`;
        // GPU trouble (kernel error, out of device memory) is retried: first with the other audio.cpp build
        // (CUDA ↔ Vulkan), then Q8 with F16. A CUDA build that crashes on Q8 and a Vulkan build that fits the
        // other way round are both common on 8 GB laptop cards.
        const gpuCrash = /CUDA error|illegal memory access|ErrorOutOfDeviceMemory|cannot reserve graph activation/i.test(
          failure
        );
        const otherBuild = gpuCrash && !job.aceSwitchTried
          ? findCliBuilds(dataDir).find(build => build.backend !== detectBackend(bin) && build.backend !== 'cpu')
          : null;
        const canRetryWithF16 =
          gpuCrash &&
          !otherBuild &&
          !job.aceRetried &&
          model.id === 'q8_0' &&
          models().some(m => m.id === 'f16' && m.present);
        if (otherBuild) {
          const retry = { ...job, aceCli: otherBuild.bin, aceSwitchTried: true };
          queue.unshift(retry);
          running.set(id, {
            child: null,
            status: 'queued',
            text: `${detectBackend(bin).toUpperCase()} hit a GPU error · retrying on ${otherBuild.backend.toUpperCase()}`,
            startedAt: Date.now(),
            error: null,
          });
          log(
            `ACE-Music: ${detectBackend(bin)} failed on this GPU (${failure.split('\n')[0]}); retrying on ${otherBuild.backend}.`
          );
        } else if (canRetryWithF16) {
          const cuda = findCliBuilds(dataDir).find(build => build.backend === 'cuda');
          const retry = { ...job, aceModel: 'f16', aceRetried: true, aceCli: cuda ? cuda.bin : job.aceCli || bin };
          queue.unshift(retry);
          running.set(id, {
            child: null,
            status: 'queued',
            text: 'Q8 hit a GPU error · retrying with F16',
            startedAt: Date.now(),
            error: null,
          });
          log(`ACE-Music: Q8 failed on this GPU (${failure.split('\n')[0]}); retrying with F16.`);
        } else {
          remember(id, {
            status: 'FAILED',
            error: missingRuntime
              ? 'audio.cpp could not start: the CUDA 12 runtime DLLs (cudart64_12, cublas64_12) were not found. Install the CUDA 12 runtime or keep a ComfyUI/torch installation on this PC.'
              : failure,
          });
          running.delete(id);
        }
      }
      activeId = null;
      startNext();
    });
    return { id, status: 'running', phase: entry.text };
  }

  function status(job) {
    const id = job.id;
    const done = finished.get(id);
    if (done) return done;
    const live = running.get(id);
    if (live) {
      if (job.cancelRequested) return { status: 'IN_PROGRESS', progress: 'cancelling' };
      return { status: 'IN_PROGRESS', progress: live.text };
    }
    return { status: 'LOST', error: 'The audio.cpp song stopped or was lost when the app restarted. It is not resent.' };
  }

  async function cancel(job) {
    const live = running.get(job.id);
    if (!live) return;
    live.status = 'cancelled';
    if (!live.child) {
      // Still queued: drop it without ever starting the CLI.
      const index = queue.findIndex(item => item.id === job.id);
      if (index >= 0) queue.splice(index, 1);
      remember(job.id, { status: 'CANCELLED' });
      running.delete(job.id);
      return;
    }
    try {
      if (process.platform === 'win32') {
        spawnImpl('taskkill', ['/pid', String(live.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      } else {
        live.child.kill('SIGTERM');
      }
    } catch {
      /* already gone */
    }
  }

  /** Stop every running song and empty the queue (used when the studio closes: no audio.cpp left in memory). */
  function close() {
    for (const job of queue.splice(0)) {
      remember(job.id, { status: 'CANCELLED' });
      running.delete(job.id);
    }
    for (const [id, live] of [...running]) {
      live.status = 'cancelled';
      if (live.child) {
        try {
          if (process.platform === 'win32')
            spawnImpl('taskkill', ['/pid', String(live.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          else live.child.kill('SIGTERM');
        } catch {
          /* already gone */
        }
      }
      remember(id, { status: 'CANCELLED' });
      running.delete(id);
    }
    activeId = null;
  }

  /** Convert the WAV to FLAC and MP3 and copy them into the library; the WAV stays in the job folder. */
  async function collect(job, output, libraryDir, onProgress) {
    const wav = output?.wav;
    if (!wav || !fs.existsSync(wav)) throw new Error('ACE-Music did not produce an audio file.');
    const folder = jobFolder(job.id);
    const flacFile = path.join(folder, 'track.flac');
    const mp3File = path.join(folder, 'track.mp3');
    await ffmpeg(['-y', '-v', 'error', '-i', wav, flacFile]);
    await ffmpeg(['-y', '-v', 'error', '-i', wav, '-b:a', `${mp3Bitrate}k`, mp3File]);
    const audioDir = path.join(libraryDir, 'audio');
    fs.mkdirSync(audioDir, { recursive: true });
    const assets = {};
    const total = 2;
    let copied = 0;
    for (const [format, source] of [['flac', flacFile], ['mp3', mp3File]]) {
      const name = `${job.id}.${format}`;
      const target = path.join(audioDir, name);
      fs.copyFileSync(source, target + '.part');
      fs.renameSync(target + '.part', target);
      assets[format] = name;
      copied += 1;
      onProgress?.(copied, total);
    }
    return assets;
  }

  function setModel(id) {
    if (!ACE_MUSIC_MODELS.some(m => m.id === id)) throw new Error('Invalid ACE-Music model.');
    selected = id;
  }

  return {
    get configured() {
      const bin = binFor(selected);
      return !!bin && models().some(m => m.present);
    },
    health,
    models,
    get model() {
      return selected;
    },
    setModel,
    submit,
    status,
    cancel,
    close,
    collect,
    /** A snapshot for /api/config. */
    snapshot() {
      const h = health();
      return { online: h.online, ready: h.ready, model: h.model, models: h.models, message: h.message, bin: h.bin };
    },
  };
}
