<p align="center">
  <a href="https://ymtuan.live/"><img src="assets/cover.png" width="100%" alt="Yangmao · Image Slim: keep previews of old images and recover the originals"></a>
</p>

<h1 align="center">Yangmao · Image Slim</h1>

<p align="center"><strong>Keep long Codex, DeepSeek Harness, and Devin chats fast when old images pile up.</strong></p>

<p align="center">
  <a href="https://ymtuan.live/"><img src="https://img.shields.io/badge/Website-ymtuan.live-FFD43B?style=flat-square" alt="Yangmao website"></a>
  <a href="https://space.bilibili.com/3747586991197374"><img src="https://img.shields.io/badge/Bilibili-羊毛团Dibo-00A1D6?style=flat-square" alt="Bilibili: 羊毛团Dibo"></a>
  <a href="https://x.com/ymtuanlive"><img src="https://img.shields.io/badge/X-@ymtuanlive-000000?style=flat-square" alt="X: @ymtuanlive"></a>
  <a href="https://github.com/PigeonAI-Yang/yangmao-magpie-image-slim/releases/latest"><img src="https://img.shields.io/github/v/release/PigeonAI-Yang/yangmao-magpie-image-slim?style=flat-square" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-1D1C1A?style=flat-square" alt="MIT license"></a>
  <a href="README.md"><img src="https://img.shields.io/badge/简体中文-README-1D1C1A?style=flat-square" alt="简体中文"></a>
</p>

<p align="center">Built and maintained by <a href="https://ymtuan.live/">Yangmao</a> · <a href="https://github.com/PigeonAI-Yang/yangmao-magpie-image-slim/issues">Report an issue</a></p>

## What it does

In a long chat, every screenshot, reference image, and generated picture stays in the conversation. Each time you say "continue", those old images are often uploaded again. The request keeps growing, and eventually the chat gets slow, times out, or stops sending.

**Yangmao · Image Slim** is a Magpie plugin that tidies images before the request goes out:

- Images you are using in this turn keep their original quality when possible.
- Large images from the last few turns become small previews.
- Older images become a short text note. With the local cache enabled, you can still recover the originals from the path in that note.

You do not have to delete chat history or start a new conversation.

## Supported tools

| Tool | What happens |
| --- | --- |
| **Codex** | Current-turn reference images and tool images keep their originals when possible. Large images from the last 5 turns become previews, and older images become text notes. Cross-chat dispatches count as a new turn. |
| **DeepSeek Harness** | Chat Completions and Responses image requests sent through Magpie are slimmed too, with a separate 8 MB budget by default. |
| **Devin** | This plugin also serves Devin (sign-in, model list, usage, and chat forwarding) and stores old images in a local cache. The current batch and the newest 2 images stay in the request. |

## Install

Connect Codex to Magpie first, then run this in PowerShell:

```powershell
python -m pip install Pillow
magpie plugin add github:PigeonAI-Yang/yangmao-magpie-image-slim
```

- Previews are generated locally with **Python 3.11 and Pillow**.
- If the standalone Windows Magpie did not add `magpie` to PATH, run the same subcommand with the full path to the Magpie executable.
- You can also look for **Yangmao · Image Slim** in Magpie's **Plugins → Discover → Unofficial**.

After installing, open the plugin options and set `gatewayTimeoutMs` to `15000` to give large batches more time. The default model rules are `codex/*`, `gpt-*`, and `chatgpt-*`. If an old config only has `codex/*`, change it to `["codex/*", "gpt-*", "chatgpt-*"]`.

## How to use

Keep chatting as usual. The default request budget is **70 MB**, and images are processed when a request reaches **12 MiB**. Native Codex routes and cross-chat dispatches target **30 MB**.

Common options (set them in Magpie's plugin options):

| Option | Default | What it does |
| --- | --- | --- |
| `request_budget_bytes` | `70000000` | Request JSON budget in bytes |
| `trigger_bytes` | `12582912` | Start processing images when a request is larger than this |
| `preview_turns` | `5` | Keep previews for old images from the last few turns |
| `python_path` | `python` | Full path to Python if it is not found |
| `gatewayTimeoutMs` | `15000` | Time limit for processing a large batch of images |

### Recover original images (optional)

Add these two folders to the plugin options:

```json
{
  "gatewayTimeoutMs": 15000,
  "archive_path": "D:/your-local-cache/magpie-image-originals",
  "codex_history_path": "C:/Users/your-name/.codex"
}
```

With only `archive_path`, originals are cached locally and can be reopened by path. Adding `codex_history_path` lets the plugin find a missing original by SHA-256 in the local record of the same Codex chat. When the cache exceeds 1 GiB, it removes the oldest copies toward a 512 MiB target.

### Inline audio

Historical inline audio becomes a text reference; existing transcripts and text remain. GPT-6.2 Sol may reject raw audio even from the current turn, so that route also replaces current-turn audio with a reference. Other matching routes still receive current-turn audio. Set `"keep_audio": true` in the plugin options if your model accepts audio and you need full audio replay.

## Devin image history

The former `yangmao-magpie-devin-image-history` plugin is now part of this plugin. One plugin handles image slimming for Codex / DeepSeek Harness and serves Devin:

- The current batch and the newest 2 images are sent as usual.
- Older images go into a local cache, with a short path note left in the request.
- When the cache fills, old cached files from more than 7 days ago that this request does not use are removed first. If space is still short, older images that fit in the request keep being sent.
- When a request would exceed Devin's 10 MiB wire limit, uncached old images become text notes; current images stay full resolution.

If you already installed the separate Devin plugin, switch in three steps:

1. Remove the old plugin and make this plugin serve Devin:

```powershell
magpie plugin rm yangmao-magpie-devin-image-history
magpie plugin use github:PigeonAI-Yang/yangmao-magpie-image-slim devin
```

With a local-path install, pass the plugin name shown after installing. You can also choose this plugin for Devin in Magpie's plugin settings.

2. In the installed plugin folder, edit `devin/image-history.json` (on Windows usually `C:/Users/<user>/.config/magpie/plugins/node_modules/yangmao-magpie-image-slim/devin/image-history.json`): set `enabled` to `true` and `cache_dir` to an absolute path both Magpie and the chat client can read, for example:

```json
{
  "enabled": true,
  "local_file_access": true,
  "models": ["swe-2"],
  "keep_last": 2,
  "cache_dir": "D:/MagpieCache/devin-image-history",
  "cache_max_bytes": 1073741824,
  "cache_gc_min_age_days": 7,
  "cache_gc_target_ratio": 0.8
}
```

The default cache limit is 1 GiB. The cache path appears in image references sent to the model; enable it only when the chat client and Magpie share this computer.

3. Make sure your existing Devin account still works.

If the old plugin already has a configured `image-history.json`, copy it to `devin/image-history.json`.

## FAQ

**Are images still sent to the model after processing?** Yes. The plugin only replaces old images with previews or text references on this computer. The processed request still goes to the provider you chose in Magpie.

**What if image processing fails?** Magpie's request budget check tries to replace historical images with text so the request can continue.

**How do I turn the plugin off?** Run `magpie plugin off yangmao-magpie-image-slim`.

## Release notes

**[v0.2.0](https://github.com/PigeonAI-Yang/yangmao-magpie-image-slim/releases/tag/v0.2.0) · Devin image history integrated**

- `yangmao-magpie-devin-image-history` is now part of this plugin: one plugin provides Codex / DeepSeek Harness image slimming and Devin access with local image history.
- After installing, follow "Devin image history" to make this plugin serve Devin and copy the old plugin's `image-history.json` settings to `devin/image-history.json`.

**[v0.1.4](https://github.com/PigeonAI-Yang/yangmao-magpie-image-slim/releases/tag/v0.1.4) · GPT family coverage**

- Codex requests for `gpt-` and `chatgpt-` models now match with or without a provider prefix. Existing `codex/*` routes remain supported.
- On the native Codex route, image slimming targets **30 MB** to leave room for Magpie's plugin communication. Current originals still take priority; older images can become previews or local references.
- In a live image-generation chat, one request went from **199.97 MB to 8.88 MB**. Magpie kept **four current originals**, and the request completed.

## Follow Yangmao

If this plugin helped you, come say hi:

- **Website**: [ymtuan.live](https://ymtuan.live/) — AI saving tips, relay comparisons, subscription deals, and useful tools
- **Bilibili**: [羊毛团Dibo](https://space.bilibili.com/3747586991197374) — Yangmao Daily and tutorial videos
- **X**: [@ymtuanlive](https://x.com/ymtuanlive) — daily AI news, saving tips, and deal alerts

More open-source projects from Yangmao: [OPEN-SOURCE.md](https://github.com/PigeonAI-Yang/yangmao-skill/blob/main/OPEN-SOURCE.md)

- Free AI allowance skill: https://github.com/PigeonAI-Yang/yangmao-skill
- X long-form writing skill: https://github.com/PigeonAI-Yang/x-article-creator
- Publishing assistant: https://github.com/PigeonAI-Yang/yangmao-publisher

## Credits

Maintained by **Yangmao**. Please use [Issues](https://github.com/PigeonAI-Yang/yangmao-magpie-image-slim/issues) for bug reports, with screenshots or privacy-free examples instead of full chat logs.

- Based on Euan Guo's [magpie-middleware-image-slim](https://github.com/euanguo/magpie-middleware-image-slim). The original copyright and [MIT license](LICENSE) are preserved.
- The Devin integration and image history are based on [magpie-community's Devin plugin](https://github.com/magpie-community/plugins/tree/main/packages/devin), with the original attribution and [MIT license](devin/LICENSE) preserved.

[简体中文](README.md)