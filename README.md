# VFR Fixer

VFR Fixer is a panel for Adobe Premiere Pro. It finds the variable frame rate (VFR) clips in your projects and replaces them with constant frame rate copies, so they stay in sync and cut on the right frame. It can also tag the clips or list them.

![VFR Fixer after a scan: four clips that may drift out of sync, each with its frame rate and how far it dips, and the button to fix them](docs/images/scan.png)

Version 0.70. Free and open source (GPL v3). Works on macOS and Windows. Versions before 0.70 were called Premiere VFR Scanner.

To use it, download the package for your system from the [Releases page](https://github.com/Greenysmac/vfr-fixer/releases) and follow [Install](#install). You don't need to build anything.

## What it does

- Scans the open Premiere projects and finds the clips that are variable frame rate. It reads each media file with MediaInfo, which is built into the panel. Nothing in the project changes during a scan.
- Tags those clips. The tag `[VFR] [PremiereVFRScannerTag]` goes at the start of the clip's Comment, Log Note or Description. Existing text stays after it. It can also set a color label.
- Makes a "VFR Fixer" search bin at the top of the project. The bin lists every tagged clip. A project tagged by an earlier version keeps its "VFR Scanner" bin, and the panel uses that one.
- Saves a text file with the paths of the VFR files.
- Fixes the VFR files: makes constant frame rate copies with FFmpeg, then relinks the project to the copies. The copies are HEVC or ProRes 422, and you pick the quality for each run.
- Or sends the VFR files to Adobe Media Encoder.

## Why VFR matters

Phone cameras, screen recorders and some game capture tools record variable frame rate video. The time between frames changes from frame to frame. Premiere edits on a fixed frame rate grid, so a VFR clip can drift out of sync with its audio, show duplicate or dropped frames, or cut at the wrong frame. Converting the clip to a constant frame rate before you edit avoids these problems.

## Requirements

- Premiere Pro 2023 or later, on macOS or Windows. Premiere 2022 is not tested.
- Version 0.70 was tested in Premiere 2027 on an Apple silicon Mac and on Windows with NVIDIA graphics.
- Not tested with 0.70: Premiere 2023, Intel Macs, and Windows with AMD or Intel Arc graphics. If you try one, open an issue and say how it went.
- Adobe Media Encoder, only if you use "Send to Media Encoder".

## Install

Download the `.zxp` for your system from the [Releases page](https://github.com/Greenysmac/vfr-fixer/releases): `VFR-Fixer-0.70-mac.zxp` or `VFR-Fixer-0.70-win.zxp`. Check it against `SHA256SUMS.txt` if you like.

Install the `.zxp` with a ZXP installer. Any of these works:

- The aescripts ZXP Installer.
- Anastasiy's Extension Manager.
- Adobe's command line tool, the Unified Plugin Installer Agent (UPIA), which replaced ExManCmd and comes with the Creative Cloud desktop app. The command differs by system:
  - Mac, in `/Library/Application\ Support/Adobe/Adobe\ Desktop\ Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app`: `./UnifiedPluginInstallerAgent --install VFR-Fixer-0.70-mac.zxp`
  - Windows, in `C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent`: `UnifiedPluginInstallerAgent.exe /install "VFR-Fixer-0.70-win.zxp"`. `UnifiedPluginInstallerAgent.exe /list all` then lists it as enabled.

Then restart Premiere Pro and choose Window, Extensions, VFR Fixer.

The package is signed with a self-signed certificate, so an installer may warn that the publisher is unknown. See Known limits.

## How to use it

The first time it opens, the panel tests this computer, which takes less than a minute: it makes a few seconds of video in each format and plays it back, to see what this computer makes fast and plays smoothly. After that the panel has three steps, shown at the top.

1. **Scan.** The panel starts on Premiere's active project. With several projects open, pick others from the project name. Press Scan. The panel reads each clip's media file and lists the clips that drift, with their frame rate and how far it dips. Untick any clip you want left as it is. Clips already used in a sequence are left alone unless you tick "Fix the clips already used in a sequence too". Nothing in the project changes during a scan.
2. **Fix.** Pick the quality (Small files, HEVC, or Editing files, ProRes 422), where the new files go (next to the original files, or in one folder you choose) and which project plays them, then press Start fixing. By default the panel works on a copy of the project, named `<project>_linked to CFR media`, and leaves your original alone. You can choose to relink this project instead, after a backup.
3. **Done.** The panel says what it made, where the new files are, which project plays them, how long it took and what it left alone, with a link to show the files. "Save a summary" writes a text file next to the project with all of that and how to undo it. If a file failed, Done lists why, and a button there fixes the ones that failed again.

"Put the originals back", on Done and on Scan for a project that already plays new files, relinks the clips to the original files. The new files stay on disk.

"More with these clips", on Scan, has three more things to do with the clips Next would fix:

- "Mark them in the project" tags the clips and adds the search bin. Undo restores each clip's text and label until you close the panel.
- "Save a list of the files" saves their paths to a text file next to the project.
- "Send to Media Encoder instead" sends the files to Media Encoder. It makes ProRes 422 files at each file's own rate and does not relink them. You relink those yourself.

After a relink the panel takes its `[VFR]` tag off the clips it relinked. "Put the originals back" puts the tags back.

Settings, the gear at the top, show this computer's test result with "Test again", and the starting choices for Fix: quality, where the new files go and which project plays them. They also set the tag field and which notes you see before fixing.

## Files the panel writes

- `<project> VFR Fixer relinks.json`, next to the project: the record of each fix, which "Put the originals back" reads. Keep it with the project.
- `VFR Fixer Media Encoder outputs.json`, in the folder the new files go to: the names of new files still being made, so no name is used twice. The panel removes it when it holds no names.
- Media Encoder presets named `VFR Fixer ProRes 422 ...`, in `Documents/VFR Fixer/Media Encoder presets`.

Versions before 0.70 named these files `VFR Scanner ...`. The panel still reads them. A project that already has a `VFR Scanner relinks.json` record keeps using it, so it never gets a second one.

## Formats

The Fix step offers two qualities: Small files (HEVC) and Editing files (ProRes 422). Each one shows an estimated size for the files just scanned and how the files will play back on this computer. HEVC is recommended. The pick is kept for next time.

HEVC files are much smaller than ProRes and still look like the original. A 10-bit file stays 10-bit. HEVC is made by the computer's own hardware encoder where it can keep the file: Apple VideoToolbox on the Mac, and Nvidia or Intel Quick Sync graphics on Windows. Where it can't, or the computer has none, the included FFmpeg makes it with x265 in software, which is slower.

Under HEVC, "Smaller, slower" sits beside the default "Fast" when the computer has a hardware HEVC encoder and x265 would make smaller files of the files in the run. It makes every HEVC file with x265, which takes several times as long. The pick is kept for next time.

ProRes 422 works on every computer. It keeps 10-bit 4:2:2 and the files are large. A Mac with a hardware ProRes encoder uses it. Other computers make ProRes in software, which is slower.

- On an Apple silicon Mac, HEVC keeps 10-bit 4:2:2 in hardware.
- On Windows, Intel Quick Sync makes 10-bit 4:2:2 HEVC. Nvidia makes 8-bit and 10-bit 4:2:0 HEVC, and cannot make 10-bit 4:2:2. On a Windows PC with only Nvidia graphics, 10-bit 4:2:2 HEVC is made with x265 in software.
- On the Windows laptop that was tested, neither the Nvidia nor the Intel graphics decoded 10-bit 4:2:2 HEVC in hardware, so those files may not play smoothly there.

The panel asks nothing about 10-bit files. Where the test found that this computer may not play a 10-bit file's HEVC smoothly, Scan, Fix and Done say so, and the file is still made at 10-bit. Each file is judged by the kind it is made in. A file deeper than 12-bit is the one case that asks first, since HEVC stops at 12-bit.

Each HEVC copy has a keyframe every second. Its quality setting depends on the kind of file (50 fps or faster, up to 1080p, up to 2.7K, 4K 8-bit, 4K 10-bit): the smallest setting that kept the test clips of that kind at a VMAF score of at least 90 in their worst 5 percent of frames, on an Apple silicon Mac and on a Windows laptop with Nvidia and Intel graphics. AMD is not tested. Screen recordings were not part of the measurement. More in [docs/how-files-are-made.md](docs/how-files-are-made.md).

How the panel picks the format and quality for each copy, with a table of which hardware plays which HEVC formats, is in [How VFR Fixer makes new files](docs/how-files-are-made.md).

The test of this computer runs once and its result is kept. It runs again when FFmpeg, the operating system or the panel changes, or when you press "Test again" in Settings.

## FFmpeg

The panel includes FFmpeg 9.1 with x264 and x265, built for the panel from unmodified source by `scripts/ffmpeg-build`. It is under the GPL version 3. The panel runs it as a separate program. The panel uses x265. x264 is included but the panel doesn't use it today.

The complete corresponding source is attached to each release as `ffmpeg-corresponding-source-<FFmpeg version>.tar` (for this release, `ffmpeg-corresponding-source-9.1.tar`). It holds the exact source archives of FFmpeg, x264, x265 and the other libraries built in, and the build scripts.

## Known limits

- Merged clips are not conformed. A merged clip keeps playing the VFR file. The panel warns when a project has any.
- Multicam angles keep their positions after a conform. Check sync between the angles anyway.
- Speed changes, and anything you send to After Effects, can behave differently after a conform. Check them.
- In Premiere 2023 and 2024 the VFR Fixer search bin can show fewer clips than were tagged. Close and reopen the project and it lists them all.
- On Windows, iPhone location and camera metadata tracks are not kept in the conformed copies.
- HEVC on AMD graphics, Intel Arc graphics and Intel Macs is not tested. If you try one, open an issue and say how it went.
- After "Put the originals back", Premiere asks to save the project when you quit. Saying yes is fine.
- Fixing a second clip of a file that already has a new file makes a second new file, with " (2)" in its name, instead of using the first.
- With "Next to the original files", the new folder's place is worked out from the files in each run, so two runs with different files can put new files in different folders.
- The `.zxp` is self-signed. It is not signed with a certificate from a certificate authority, so installers may warn about the publisher.

## Not yet

- A signing certificate from a certificate authority, so installers do not warn about the publisher.
- A quality check of each file. The quality value is fixed per encoder for now.

## Problems and questions

Open an issue at [github.com/Greenysmac/vfr-fixer/issues](https://github.com/Greenysmac/vfr-fixer/issues). Say which system, which Premiere version and what the panel showed.

## Building from source

You need Node.js 20 or later.

```sh
npm ci
npx vitest --run     # the tests
npm run build        # the panel, in dist/cep
```

`npm run build` writes the panel to `dist/cep`. Like any vite-cep-plugin build, it also points a link named `com.premiere-vfr-scanner.cep` in your CEP extensions folder at that `dist/cep`, replacing any link of that name, so an unsigned build loads in Premiere when CEP debug mode is on. The build script sets `NODE_ENV` the POSIX way, so on Windows run it from a POSIX shell such as Git Bash. The panel works without FFmpeg for scanning and tagging. To fix files it needs the FFmpeg builds made by `scripts/ffmpeg-build` (see its README). `npm run release:package` makes the signed `.zxp` files; it needs those builds, a Mac, and the signing tools named in `scripts/package-release.mjs`.

## License

The panel's own code is free and open source under the GPL v3 (see `LICENSE`). Copyright 2026 J Greenberg Consulting, LLC. The bundled FFmpeg, with x264 and x265, is a separate program under its own GPL v3 license, with its source and build scripts offered as the license requires. Its notice and license text are in the panel's `bin` folder. The licenses of React, MediaInfo and the other third-party packages in the panel are in `THIRD-PARTY-NOTICES.txt` at the package root, made from the production dependencies when the package is built.
