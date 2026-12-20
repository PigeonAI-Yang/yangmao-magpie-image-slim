[![Yangmao · Codex Image Slim](assets/cover.png)](https://ymtuan.live/)

# Yangmao · Codex Image Slim

**Maintained by [Yangmao · ymtuan.live](https://ymtuan.live/).** [简体中文](README.md) · [Issues](https://github.com/PigeonAI-Yang/yangmao-magpie-image-slim/issues)

[![Latest release](https://img.shields.io/github/v/release/PigeonAI-Yang/yangmao-magpie-image-slim?style=flat-square)](https://github.com/PigeonAI-Yang/yangmao-magpie-image-slim/releases/latest)

Codex can resend old images every time you continue a chat. This Magpie plugin keeps the current images at full resolution when possible, sends previews for images from the previous five turns, and replaces older images with text. A real Yangmao session went from **116.9 MB to 16.9 MB** of JSON at the gateway. The session continued and reopened a full-resolution image by its local reference.

## Release notes

**v0.2.0 · Devin image history integrated**

- `yangmao-magpie-devin-image-history` is now part of this plugin: one plugin provides Codex / DeepSeek Harness image slimming and Devin access with local image history.
- After installing, follow “Devin image history” below to make this plugin serve Devin and copy the old plugin’s `image-history.json` settings to `devin/image-history.json`.

**[v0.1.4](https://github.com/PigeonAI-Yang/yangmao-magpie-image-slim/releases/tag/v0.1.4) · GPT family coverage**

- Codex requests for `gpt-` and `chatgpt-` models now match with or without a provider prefix. Existing `codex/*` routes remain supported.
- On the native Codex route, image slimming targets **30 MB** to leave room for Magpie’s plugin communication. Current originals still take priority; older images can become previews or local references.
- In a live image-generation chat, one request went from **199.97 MB to 8.88 MB**. Magpie kept **four current originals**, and the request completed.

If your saved plugin settings still specify `"models": ["codex/*"]`, update that rule using the instructions below.

## Install

First verified on Windows with Codex and Magpie 0.1.3960. Connect Codex to Magpie before installing. Image previews require Python 3.11 and Pillow.

```powershell
python -m pip install Pillow
magpie plugin add github:PigeonAI-Yang/yangmao-magpie-image-slim
```

You can also look for **Yangmao · Image Slim** in Magpie’s **Plugins → Discover → Unofficial**. If you use the standalone Windows executable, you can run the same subcommands with its full path.

Open the plugin's options and save `"gatewayTimeoutMs": 15000` in the JSON to give large batches time to process. The default scope covers `codex/*` routes and GPT or ChatGPT model names requested by Codex, with or without a provider prefix. If you previously saved `"models": ["codex/*"]`, change it to `"models": ["codex/*", "gpt-*", "chatgpt-*"]` to include native names such as `gpt-6.2-sol`.

## Use

Continue your existing Codex chat. The default JSON budget is **70 MB** and the preview threshold is **12 MiB**. In plugin settings, use `request_budget_bytes` to change the budget, `preview_turns` to set the history window, and `python_path` to select a specific interpreter. Set `gatewayTimeoutMs` to `15000` for large batches.

Codex cross-chat dispatches start a new turn. The plugin prioritizes originals for direct attachments, the most recent reference images read by a tool, and the latest generated batch. Earlier images follow the history rules.

For DeepSeek Harness image requests through Magpie, the plugin also supports Chat Completions and Responses. It prioritizes current attachments and the latest batch of tool images, and keeps previews from the previous five turns where possible. Set `dsh_budget_bytes` to change its separate 8 MB budget. Enable the local cache to reopen originals by path.

Historical inline audio becomes a text reference. Existing transcripts and other tool output remain available. GPT‑6.2 Sol can reject raw audio, so the plugin replaces current-turn audio on that route too. Other matching routes still receive current-turn audio. Set `"keep_audio": true` when your model supports audio and you need full audio replay. The optional local cache and recovery flow also support common audio formats such as WAV and MP3.

Original-image recovery is optional. Set `archive_path` to a local cache directory. To recover files after eviction, also set `codex_history_path` to the local Codex data directory. The fallback looks for a matching SHA-256 in that chat’s local record. The record needs to still contain the embedded image. If the cache would exceed 1 GiB, it removes its oldest originals toward a 512 MiB target.

Turn the plugin off with `magpie plugin off yangmao-magpie-image-slim`.

## Devin image history

The plugin also serves Devin (sign-in, model list, usage, and chat forwarding) and keeps old images from long Devin chats in a local cache: the current batch and the newest two images stay in the request. When the cache fills, it first removes old cached copies that are more than seven days old and not referenced by the current request. If space is still short, older images that fit in the Devin request continue to be sent; when the request would exceed the 10 MiB wire limit, uncached old images become text notices while current images stay full resolution.

If the older `yangmao-magpie-devin-image-history` plugin is installed, remove it and choose this plugin to serve Devin:

```powershell
magpie plugin rm yangmao-magpie-devin-image-history
magpie plugin use github:PigeonAI-Yang/yangmao-magpie-image-slim devin
```

With a local install, pass the plugin name shown after installing; you can also choose this plugin for Devin in Magpie’s plugin settings.

In the installed plugin folder (for example `C:/Users/<user>/.config/magpie/plugins/node_modules/yangmao-magpie-image-slim`), set `enabled` to `true` and `cache_dir` to an absolute path both Magpie and the chat client can read in `devin/image-history.json`, for example `D:/MagpieCache/devin-image-history`. The default limit is 1 GiB. The cache path appears in image references sent to the model; enable it only when the chat client and Magpie share this computer and the same cache path. If the old plugin already has a configured `image-history.json`, copy it to `devin/image-history.json` in the new plugin.

## Credits

This project builds on Euan Guo’s [magpie-middleware-image-slim](https://github.com/euanguo/magpie-middleware-image-slim). The original copyright and [MIT license](LICENSE) are included. Yangmao maintains this edition.

The Devin integration and image history are based on [magpie-community’s Devin plugin](https://github.com/magpie-community/plugins/tree/main/packages/devin), with the original attribution and [MIT license](devin/LICENSE) preserved.

## Yangmao open source

[Project directory and source links](https://github.com/PigeonAI-Yang/yangmao-skill/blob/main/OPEN-SOURCE.md) · [Yangmao website](https://ymtuan.live/)

- Creator tools and skills: [Free AI allowances](https://github.com/PigeonAI-Yang/yangmao-skill) · [X article writing](https://github.com/PigeonAI-Yang/x-article-creator) · [Video publisher](https://github.com/PigeonAI-Yang/yangmao-publisher)
- Magpie plugins: **Image Slim (Codex / DeepSeek Harness / Devin)** · [Devin image cache source repository](https://github.com/PigeonAI-Yang/yangmao-magpie-devin-image-history)
