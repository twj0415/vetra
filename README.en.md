<p align="center"><img src="assets/readme/vt-wordmark.svg" width="640" alt="Vetra"></p>

<p align="center"><strong>A local-first platform for AI-assisted creation</strong></p>

<p align="center">
  <a href="QUICKSTART.en.md">Quick start</a> ·
  <a href="README.md">简体中文</a> · English
</p>

Develop ideas in conversation, then connect references and generated media on a canvas. You can create a canvas, import media, and save your work without an account or API key.

## Product overview

### Creation workspace

Switch between text, image, and video in Create. Choose a model and reference media, then add results saved to your asset library to a canvas.

![Vetra's video creation mode with a reference image and motion prompt for The Last Delivery](assets/readme/create.jpg)

### Infinite canvas

Connect text, image, and video nodes. Select a generation node to edit its prompt and settings, then reopen the saved canvas from Projects to continue.

![The Last Delivery in Vetra, with script and storyboard notes linked to three first frames and pending video nodes](assets/readme/canvas.jpg)

The short drama example *The Last Delivery* breaks a script into three shots, each with a first frame connected to a video node. Shot 2 uses the prompt “Hold on a close-up as a pale envelope slowly slides through the gap in the blue door.” Choose an image-to-video model, aspect ratio, and duration in the node panel. [View the node's prompt panel](assets/readme/canvas-prompt-panel.jpg)

### Tasks and assets

Track progress and open request logs from Tasks. Manage and reuse imported and generated media in Assets.

![Three first frames from The Last Delivery in Vetra's asset library](assets/readme/assets.jpg)

The screenshots show the Windows desktop app with three imported AI stills and video nodes pending generation.

### Assistant and extensions

Attach selected nodes or media to the canvas assistant. Create or import reusable skills from Skills. Connect your model provider through channels and protocol plugins. [Feature list (Chinese)](docs/content/docs/overview/features.mdx)

## Quick start

After launching Vetra from source, open Projects (`作品`) and select Start creating (`开始创作`). Drop an image onto the canvas and press `Ctrl+S`. Check that the status reads Saved locally (`已保存在本地`). [Launch, save, and generate your first image](QUICKSTART.en.md)

Vetra stores projects and media locally by default. External model providers receive the prompt and reference media for each request and set their own prices.

## Develop from source

Vetra uses a Tauri desktop shell, a React interface, a local Go service, and a SQLite workspace.

Install Bun and the Windows development toolchain, then run `.\desktop\start-dev.cmd` from the repository root in CMD. [Local development quick start](QUICKSTART.en.md#develop-locally) · [Toolchain and isolated workspace (Chinese)](docs/desktop-local-development.md) · [Documentation index (Chinese)](docs/index.md)

## Contributing and licensing

Bug reports and contributions are welcome. [Open an issue](https://github.com/twj0415/vt-canvas/issues/new/choose) · [Contributing guide (Chinese)](CONTRIBUTING.md) · [Report a vulnerability (Chinese)](SECURITY.md)

Vetra's source code is MIT-licensed and retains the copyright and license notices of upstream projects including Infinite Canvas and Open AI Canvas. Bundled third-party components and assets carry their own terms. [LICENSE](LICENSE) · [Upstream credits (NOTICE)](NOTICE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
