# VFetch

Download videos, record streams, transcribe, and convert. A desktop app in the Spool design system. Paste a link from YouTube, Facebook, Instagram, X, TikTok, Vimeo, Reddit or any of the 1,800+ sites yt-dlp understands. Or browse inside the app: the **Browser** tab is a lightweight multi-tab browser whose current page can be sent to the downloader with one click, and whose network traffic is sniffed for video streams so sites that block downloaders or need a login still work.

Built with Electron, React and TypeScript. Media extraction is done by [yt-dlp](https://github.com/yt-dlp/yt-dlp), merging and remuxing by [ffmpeg](https://ffmpeg.org/).

## Features

- **Analyze and download** single videos or whole playlists: pick entries or take them all; playlist downloads go into a folder named after the playlist with files numbered in order. A video link that belongs to a playlist can be taken either way.
- **Quality and format presets**: Best, 4K, 1440p, 1080p, 720p, 480p, 360p; MP4, MKV, WebM, MP3, M4A.
- **Clips**: switch on *Save only a part of the video*, drag the two handles or type start/end times, preview the exact range in the built-in player, add several ranges, and each clip downloads as its own file (`… [clip 1m12s-1m48s].mp4`) using yt-dlp's section download with keyframe-accurate cuts, so a 7-second clip of a 4K video takes seconds, not the whole file. The exact cut re-encodes the section, and that runs on the machine's hardware encoder when one works (Intel Quick Sync, NVIDIA NVENC, AMD AMF; the same detection the converter uses), falling back to a fast CPU encode (always the choice on a Mac, where it measured faster than Apple's encoder and half the size): 90 seconds of 4K60 cuts in under two minutes instead of seven.
- **Extras**: embedded thumbnail, metadata and subtitles.
- **Queue** with live progress, speed and ETA; pause, resume, cancel and retry; configurable parallel downloads.
- **Convert** local files with ffmpeg through the same queue: *Target size* (two-pass H.264 that lands on 8/25/50/100 MB, dropping resolution automatically when the bitrate gets thin), *For a platform* (H.264 at the upload bitrate recommended for YouTube, Facebook, Instagram, TikTok, X, LinkedIn or Snapchat, chosen from the clip's resolution and frame rate, with the platform's resolution and frame-rate limits applied), *Play anywhere* (H.264 MP4, CRF 20), *Smallest file* (HEVC, CRF 26) and *Audio only* (MP3 320k or M4A 256k), with an optional resolution cap. Drop files anywhere on the tab; outputs are written next to the originals with the preset in the name. **GPU encoding** is used automatically when a hardware encoder actually works on the machine (NVIDIA NVENC, Intel Quick Sync, AMD AMF, Windows Media Foundation, each proven with a test encode rather than trusted from ffmpeg's list); if a GPU run fails, the job retries on the CPU. Toggle and re-test under Settings → Appearance. On a Mac conversions always run on the CPU encoders, which gave better quality at a fraction of the size.
- **Transcribe**, entirely on your computer: every finished download gets a *Transcribe* button in the queue, and the Transcribe tab takes any local video or audio file (drop it or pick it from disk). whisper.cpp writes a word-by-word transcript as `name.transcript.md` (timestamped paragraphs, with a header naming the source, duration, detected language and model) and `name.transcript.srt` next to the file. The engine (20 MB on Windows; part of the app on a Mac) and the chosen model (Fastest 75 MB, Balanced 142 MB, Accurate 466 MB) are fetched once, on first use or ahead of time from Settings; after that it needs no network at all, so it works anywhere.
- **Trends**: a viral-video research desk for social growth. The Trends tab lists the most viewed, fastest-growing and best-engaged videos by niche (SaaS & product, Marketing, Education, Science & tech, Entertainment, Latest releases), ranks them with the **outlier multiplier** the industry's research tools use (views ÷ the account's usual views, so a 50K-view clip from a small founder outranks a big brand's routine post), plus views per hour from readings taken over time, engagement and share rate, in a 24 h / 7 d / 30 d / 90 d / all-time window. YouTube is read through the official Data API with your own free key (the most-popular charts for your region and a list of tracked channels whose recent Shorts set each channel's baseline), all stored locally. Open any card for its metrics, growth line and caption; **Open** it in the Browser tab, **Download** it, or **Transcribe** it offline. Save videos to a **swipe file** with collections, job / format / hook tags, a "why it works" note and a status (new, used, won, flopped), and export a collection as Markdown. **Capture while browsing**: with the switches in Settings → Trends on, whatever you scroll past on TikTok (and its Creative Center), Instagram, Facebook, X or YouTube in the Browser tab is added to Trends with its views, likes, comments and shares, read from the pages' own responses; nothing is requested that you did not open, nothing leaves your computer, and thumbnails are cached locally so cards still show after the sites' signed image links expire.
- **Browser tab**: a built-in multi-tab Chromium browser with address bar, history and favicons, so you can browse without a heavy external browser. **Download this page** hands the current URL to the downloader; everything the page streams (HLS, DASH, direct media) is captured with its Referer, Origin, User-Agent and cookies, and DRM-protected streams are marked. One stream per video: the per-quality renditions of an HLS stream fold under their master, pre-roll ads from ad networks are ignored, and streams from the same page get distinct filenames.
- **Cookies**: reuse the Browser tab's login session, or read cookies from Firefox, Edge, Chrome, Brave and others.
- **Self-contained**: yt-dlp, ffmpeg and the Deno JavaScript runtime are downloaded on first run (yt-dlp and Deno from their GitHub releases; ffmpeg from yt-dlp's builds on Windows and Martin Riedl's signed builds on a Mac). Once a week VFetch looks for new builds of all four engines (yt-dlp, ffmpeg, Deno, whisper.cpp) and asks before installing them, restarting afterwards; Settings → Components can check at any time and update each one individually. Copies installed by the system are left alone.
- **Spool design system** in dark (glass over Gunmetal; lime means *do it*, red is selection, focus and errors) and light (frosted white: the primary action moves to Ink with a lime icon, the mark turns red). Theme follows the OS or is fixed under Settings → Appearance; optional Mica/Acrylic window translucency on Windows 11.
- **Light on resources**: the wallpaper is still (a drifting one kept the GPU busy re-blurring every glass panel), so the app idles at ~0% CPU and shows its first frame in well under half a second; an automatic *Lite* rendering mode kicks in on machines with 4 cores / 4 GB or less (or by choice); background browser tabs go to sleep after a configurable time and reload on demand; tabs on the same site share a renderer process.

## Development

```bash
npm install
npm run dev
```

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run build` | Compile main, preload and renderer bundles into `out/` |
| `npm run preview` | Run the compiled app |
| `npm run typecheck` | Type-check both the Node and browser projects |
| `npm test` | Run the unit tests (Vitest) in `tests/`; `npm run test:watch` for watch mode |
| `npm run dist` | Build a Windows installer into `release/` (`dist:mac` for the universal macOS DMG, `dist:linux`) |

## Project layout

```
src/
  main/          Electron main process
    index.ts     window, IPC, CSP
    ytdlp.ts     metadata lookup and yt-dlp argument builder
    ytdlp-util.ts  pure helpers: error cleanup, info normalisation, format flags
    progress.ts  yt-dlp progress template and parser
    downloader.ts  job queue (yt-dlp downloads and ffmpeg conversions), pause/resume
    convert.ts     ffprobe file inspection
    convert-plan.ts  pure helpers: conversion presets → ffmpeg argument lists, size→bitrate math
    binaries.ts  locate / download yt-dlp, ffmpeg, Deno
    browser.ts   embedded browser tabs (WebContentsViews), tab sleeping, network sniffer
    sniff.ts     pure helpers: URL normalisation, popup rules, embed detection, stream classification
    cookies.ts / netscape.ts  export the browser session's cookies for yt-dlp
    settings.ts  JSON settings store
    trends/      viral-video discovery: SQLite store (db.ts, schema.ts), YouTube Data API client,
                 pure ranking (rank.ts), niche classifier (niche.ts), Markdown export, service facade,
                 passive browser capture (capture.ts + parsers/, walk.ts) and the thumbnail cache (thumbs.ts)
tests/           Vitest unit tests for the pure modules above and the renderer's format/effects helpers
  preload/       context-isolated bridge (window.api)
  renderer/      React UI
  shared/        types shared across processes
```

## Notes and limits

- **DRM**: streams protected by Widevine, PlayReady or FairPlay (Netflix, Disney+, most paid services) cannot be saved. VFetch detects and flags them.
- **YouTube** needs a JavaScript runtime. VFetch uses Deno or Node.js if present, otherwise downloads Deno.
- **Chrome cookies on Windows** cannot be read directly because of Chrome's app-bound encryption. Use Firefox, or log in inside the Browser tab and choose "Built-in capture browser" as the cookie source.
- **First launch** downloads yt-dlp, ffmpeg/ffprobe and Deno by itself (about 250 MB on macOS) and needs an internet connection once; with no connection the setup screen waits and resumes when the computer is back online. Tools already installed (Homebrew, PATH) are used instead.
- **macOS**: one universal DMG (`VFetch-<version>-mac.dmg`) runs on Apple Silicon and Intel Macs with macOS 12 or later. The transcription engine ships inside the app. The build is not signed with an Apple Developer ID, so the first open is blocked by Gatekeeper: open System Settings → Privacy & Security and click *Open Anyway* (or right-click the app → Open on older macOS). ⌘1 to ⌘7 switch sections, ⌘comma opens Settings, and downloads carry on when the window is closed.
- Only download content you have the right to save. Respect each site's terms of service.

## License

VFetch is released under the [MIT License](LICENSE). The bundled whisper.cpp program for macOS is also MIT licensed (see [its licence](resources/bin/darwin/whisper.cpp-LICENSE)). yt-dlp, ffmpeg and Deno are not part of this repository; the app downloads them separately, and each has its own licence.
