# Force Studio v2

A local music studio for **ComfyUI** and **audio.cpp**, with three engines you can switch per song:

| Engine | Model files | What it is for |
| --- | --- | --- |
| **YuE2-3B** | `yue2_3b_bf16.safetensors` | writes melody and chords (an editable ABC plan), then sings the lyrics |
| **ACE-Step 1.5** | `acestep_v1.5_turbo` (4.5 GB) or `acestep_v1.5_xl_turbo_bf16` (9.3 GB), `qwen_0.6b`/`qwen_1.7b`/`qwen_4b` encoders, `ace_1.5_vae` | fast full songs from a style description and lyrics |
| **ACE-Music V1 Flash** | `ace-music-v1-flash-q8_0.gguf` (6.77 GB) or `ace-music-v1-flash-f16.gguf` (10.30 GB) | full song from a caption and optional lyrics, through [audio.cpp](https://github.com/0xShug0/audio.cpp) |

The diffusion model is chosen in the composer; the planner encoder is paired automatically (1.7B for the
standard turbo model, 4B for XL). Two ComfyUI workflows drive YuE2:

| Workflow | ComfyUI template | What it does here |
| --- | --- | --- |
| **YuE2 · Text to Music** | `audio_yue2_text2music.json` | Writes the melody and chords (the ABC plan), then sings the lyrics |
| **YuE2 · Music Cover** | `audio_yue2_music_cover.json` | Transcribes an uploaded song with SheetSage2, then sings it again with YuE2 |

Both files live in `workflows/` and are installed (opened) in ComfyUI at every start, next to your own
workflows.

## Screenshots

![Create music](docs/screenshots/studio.png)


## Appearances and skins

**Provider settings → Appearances** holds 29 bundled backgrounds, a dim slider and seven colour skins. Everything
is stored in the browser, so the studio opens the way you left it.

![Appearances panel: backgrounds, dim slider and skins](docs/screenshots/appearances.png)

The same studio with the **Acid** skin and the **Switchbacks** background at 52 % dim:

![Acid skin with a background applied](docs/screenshots/appearance-skin.jpg)

| Skin | Accent colours |
| --- | --- |
| Cyberpunk | magenta + cyan |
| Blade | azure + cyan |
| Acid | green + mint |
| Blood | red + orange |
| Solar | amber + magenta |
| Vapor | pink + sky |
| Mono | desaturated graphite |

The skins are generated from `public/style.css` at build time (`scripts/make-skins.mjs`), so every build carries
all seven in sync with the interface.
## Where the model lives

The model that the next songs will load is chosen at the top of the composer:

![The MODEL bar showing the selected checkpoint](docs/screenshots/model-bar.png)

The files themselves live in ComfyUI's model folders, which is why the studio points at a ComfyUI rather than
at a model folder of its own:

| Engine | File | ComfyUI folder |
| --- | --- | --- |
| YuE2-3B | `yue2_3b_bf16.safetensors` | `models/checkpoints` |
| YuE2 cover | `sheetsage2_bf16.safetensors` | `models/audio_encoders` |
| ACE-Step 1.5 | `acestep_v1.5_turbo.safetensors` | `models/unet` |
| ACE-Step 1.5 XL | `acestep_v1.5_xl_turbo_bf16.safetensors` | `models/unet` |
| ACE-Step encoders | `qwen_0.6b_ace15`, `qwen_1.7b_ace15` (and `qwen_4b_ace15` for XL) | `models/text_encoders` |
| ACE-Step VAE | `ace_1.5_vae.safetensors` | `models/vae` |
| ACE-Music V1 Flash | `ace-music-v1-flash-q8_0.gguf` / `ace-music-v1-flash-f16.gguf` | `%LOCALAPPDATA%\ForceStudioV2\data\models\ace-music` |

Tell the studio where ComfyUI is once, in **Provider settings → This PC · ComfyUI**: the API URL and the folder
that holds `models`. *Check model files* then reports what is present or missing.

![Provider settings: ComfyUI address, folder and workflows](docs/screenshots/model-location.png)

## ACE-Music V1 Flash (GGUF)

ACE-Music runs on this PC through **audio.cpp** (`audiocpp_cli.exe`), outside ComfyUI. Pick it in **Music model**
and choose the package in the **MODEL** bar above the composer:

| Package | Size | GPU memory | Notes |
| --- | ---: | --- | --- |
| **Q8_0** (default) | 6.77 GB | about 6.5 GB with the memory saver | recommended; best lyric coverage |
| **F16** | 10.30 GB | about 12 GB | full precision; needs a larger card |

The weights come from [audio-cpp/ACE-Music-V1-Flash-GGUF](https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF)
(ACE Music V1 Flash Community License — keep the ACE Music attribution).

Where things go:

- `audiocpp_cli.exe` and its DLLs: `%LOCALAPPDATA%\ForceStudioV2\data\audio-cpp\` (the
  [audio.cpp v0.9.8-mr3-acemusic Windows build](https://github.com/0xShug0/audio.cpp/releases/tag/v0.9.8-mr3-acemusic))
- `ace-music-v1-flash-q8_0.gguf` and/or `ace-music-v1-flash-f16.gguf`:
  `%LOCALAPPDATA%\ForceStudioV2\data\models\ace-music\`
- A CUDA 12 runtime (`cudart64_12.dll`, `cublas64_12.dll`) is needed by the Windows build; the studio reuses the
  one that a ComfyUI/torch installation on the same PC already has, or the studio's own folder.

What it supports: a caption (**Describe your sound**), optional **lyrics**, **instrumental** or vocal, duration and
seed. Remix and reference audio are not available with this engine; the title and duration work as usual. The
studio runs **one ACE-Music song at a time** (each process loads the whole model), so extra variants wait in line.
The memory saver is on by default.

GPU notes: each audio.cpp folder carries its own DLLs — `ggml-cuda.dll` means CUDA, `ggml-vulkan.dll` means
Vulkan. Both can sit side by side (`data\audio-cpp` for CUDA, `data\audio-cpp-vulkan` for Vulkan): the studio
uses the Vulkan build for Q8_0 and the CUDA build for F16 when both exist, remembers the build that last worked
for each package, and after a GPU error retries the song with the other build, then with F16. The v0.9.8 CLI
reads the memory saver as the unprefixed `mem_saver=true` (the `ace_music.` form is ignored there). On the 8 GB
RTX 4070 Laptop this was tested on, Q8_0 on Vulkan made a 10-second song in about 50 seconds (the CUDA build's
Q8 kernel crashed there) and F16 on CUDA took about 49 seconds with the memory saver on. On a Vulkan build with a
laptop iGPU the studio picks the discrete GPU automatically.

## Force Music

![Force Music in the sidebar](docs/screenshots/force-music.png)

The **Force Music** button in the sidebar opens the artist's SoundCloud
([hussamalshehri8888](https://soundcloud.com/hussamalshehri8888)) in a new tab.

## Also in the studio

- **Appearances** — 29 bundled backgrounds blended under the skin, a dim slider, and seven colour skins
  (Cyberpunk, Blade, Acid, Blood, Solar, Vapor, Mono) generated from one stylesheet at build time.
- **Force Music** button opens the artist's SoundCloud.
- Library, favorites, archive, remix/cover, prompt assistant and the editor tools that ship with the
  Sonora Studio interface.


## Opening the app

1. `ForceStudioV2.exe` unpacks itself once per build in `%LOCALAPPDATA%\ForceStudioV2\app` and starts the
   studio server (local only, `127.0.0.1:3210`).
2. It looks for ComfyUI — ComfyUI Desktop, the portable build, or a `ComfyUI` folder with a `.venv` — and
   **starts it in the background** if it is not already running.
3. When ComfyUI answers, it **opens the two YuE2 workflows in ComfyUI's workflow list**.
4. The studio window opens on **Create**, on the last Music model used.

Keep the EXE in a folder of its own (for example `%LOCALAPPDATA%\ForceStudioV2\`) and make a Desktop shortcut
to it: the shortcut starts the studio when it is closed and opens the browser when it is already running. The
launcher waits for the studio port (not for a slow HTTP check), so the browser opens as soon as the server
listens. Its start-up log is `%LOCALAPPDATA%\ForceStudioV2\boot.log`.

Songs and settings live in `%LOCALAPPDATA%\ForceStudioV2\data` and survive updates. `ForceStudioV2.exe --stop`
closes the studio: the ComfyUI it started (with its Python processes) is stopped, the two YuE2 workflows it
installed are taken out of ComfyUI's workflow list, and a running ACE-Music song is cancelled. A ComfyUI that was
already running before the studio is left open. On the first run of this name, the library of the previous folder
(`SonoraYuE2Studio`) is copied over automatically.

## Requirements

- **Windows 10/11 64-bit** or **Linux x64**, and an NVIDIA graphics card (about 8 GB of memory for the
  int8 3B model).
- **ComfyUI** with the YuE2 nodes: `YuE2 Generate ABC`, `YuE2 Generate Music`, `Empty YuE2 Latent Audio`,
  `SheetSage2 Audio to ABC`.
- **Models** in ComfyUI:
  - `yue2_3b_int8_convrot.safetensors` in `models/checkpoints`
  - `sheetsage2_bf16.safetensors` in `models/audio_encoders` (Music Cover)
- **ACE-Music V1 Flash** (optional, its own engine): `audiocpp_cli.exe` from
  [audio.cpp](https://github.com/0xShug0/audio.cpp/releases/tag/v0.9.8-mr3-acemusic) in
  `%LOCALAPPDATA%\ForceStudioV2\data\audio-cpp`, and `ace-music-v1-flash-q8_0.gguf` and/or
  `ace-music-v1-flash-f16.gguf` in `%LOCALAPPDATA%\ForceStudioV2\data\models\ace-music`. The Windows CUDA build
  finds the CUDA 12 runtime in a nearby ComfyUI/torch installation.
- **FFmpeg** on `PATH`.

If ComfyUI is already running, the app reuses it and only installs the workflows. To point the app at a
specific install, add a `config.json` next to the app:

```json
{
  "port": 3210,
  "comfyUrl": "http://127.0.0.1:8188",
  "yue2": {
    "engine": "comfy",
    "comfy": {
      "autoStart": true,
      "start": { "command": "C:\\path\\to\\ComfyUI\\ComfyUI.exe", "args": [] },
      "checkpoint": "yue2_3b_int8_convrot.safetensors",
      "audioEncoder": "sheetsage2_bf16.safetensors",
      "steps": 32
    }
  }
}
```

## Building

Both builds use tools that ship with Windows — the C# compiler and Node.js. No npm packages.

```powershell
# Portable folder: app files + verified Node.js runtime + ForceStudioV2.exe
node scripts/make-portable.mjs

# Single file EXE: the same folder packed into one ForceStudioV2.exe (~36 MB)
node scripts/make-single-exe.mjs

# Linux x64: folder + verified Node.js + `force-studio` launcher, packed as a .tar.gz
node scripts/make-linux.mjs
```

The EXE is unsigned, so Windows asks for confirmation the first time (*More info → Run anyway*).

## Linux

The Linux build is the same studio, packaged with a launcher instead of an EXE:

```bash
tar -xzf Force-Studio-v2-2.0.0-linux-x64.tar.gz
cd Force-Studio-v2-2.0.0-linux-x64
chmod +x force-studio
./force-studio              # starts the studio and opens your browser
FORCE_STUDIO_NO_OPEN=1 ./force-studio   # server only
./force-studio stop         # stops it
./force-studio log          # tail of the log
```

- Songs and settings live in `~/.local/share/ForceStudioV2/data` (override with `FORCE_STUDIO_DATA_DIR`);
  the log is `force-studio.log` there.
- Node.js 22 is bundled in `runtime/node/`; you do not need it on the system.
- **ComfyUI discovery** checks `~/ComfyUI`, `~/comfyui`, `~/Documents/ComfyUI`, `~/.local/share/ComfyUI`,
  `/opt/ComfyUI`, `/usr/local/ComfyUI` and a `ComfyUI/` folder next to the app, using `.venv/bin/python3`,
  `venv/bin/python3` or a system `python3`. If yours lives elsewhere, set it in `config.json`
  (`yue2.comfy.start.command` = the python, `args` = `["-s","main.py"]`, `cwd` = the ComfyUI folder).
- **Desktop icon**: run `./install-desktop-icon.sh`; it writes a `.desktop` entry pointing at this folder
  into `~/.local/share/applications/`.
- **FFmpeg** is not bundled: `sudo apt install ffmpeg` (Debian/Ubuntu) or your distribution's package.

`node scripts/make-linux.mjs` works from Windows too (Windows' `tar` handles the `.xz` Node archive), so the
tarball can be produced on either system.

## How the engine works

`comfy-yue2.mjs` implements the same interface as the studio's other YuE2 backends (`call`, `submitAction`,
`status`, `cancel`, `collect`), so the queue, progress, library and covers are unchanged. For each song it
builds a ComfyUI API graph equivalent to the official template:

```
CheckpointLoaderSimple → [YuE2GenerateABC] → YuE2GenerateMusic → KSampler → VAEDecodeAudio
                                                                        → SaveAudio     (FLAC)
                                                                        → SaveAudioMP3  (MP3)
```

- **Plan** maps to `yueCot`: *Melody and chords* → ABC `mode: full`, *Melody only* → `melody`, *No plan* →
  empty ABC (the model sings directly).
- An edited plan or a cover transcription is passed to the graph verbatim.
- **Remix** on any library song (including uploads) becomes a cover: the melody of the chosen excerpt is
  transcribed with SheetSage2 and sung again with the new style and words. Changing a single section (Edit) is
  not possible with YuE2 and says so.
- Progress comes from ComfyUI's websocket, so the studio shows *Composing the song · 62%* and
  *Generating audio · 40%*.
- Audio is copied into the library only after its size and SHA-256 match the receipt.

`comfy-launcher.mjs` starts ComfyUI and installs the workflows through ComfyUI's `/userdata` API, falling back
to the `user/default/workflows` folder.

## Project layout

| Path | What it is |
| --- | --- |
| `server.mjs` | The studio server: library, queue, editor, stems, Audio Lab, API |
| `comfy-yue2.mjs` | The YuE2 engine on ComfyUI (graphs, jobs, downloads) |
| `comfy-launcher.mjs` | Finds/starts ComfyUI and installs the two workflows |
| `public/` | The interface (same as Sonora's, rebranded) |
| `workflows/` | The two official YuE2 ComfyUI templates |
| `packaging/launcher/Boot.cs` | The single-file EXE bootstrapper |
| `scripts/make-portable.mjs`, `scripts/make-single-exe.mjs` | The two builds |

Environment: `FORCE_STUDIO_DATA_DIR` (data folder), `FORCE_STUDIO_CONFIG` (config file). The local API
requires the `X-Force-Studio: 1` header on mutations.

## Credits and licence

The interface and the studio backend come from [Sonora Studio](https://github.com/barbarabax/sonora-studio)
(MIT, see `LICENSE`). YuE2, SheetSage2 and the ComfyUI templates belong to their authors and keep their own
licences; this app only runs them locally. The two workflow files are the official templates from
[Comfy-Org/workflow_templates](https://github.com/Comfy-Org/workflow_templates).

---

*Built with love, for the love of music — and a few thousand GPU hours.*

**And I love you all. Enjoy.**
