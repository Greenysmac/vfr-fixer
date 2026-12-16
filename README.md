# VFR Fixer

VFR Fixer is a panel for Adobe Premiere Pro. It finds the variable frame rate (VFR) clips in your projects and replaces them with constant frame rate copies, so they stay in sync and cut on the right frame. It can also tag the clips or list them.

![VFR Fixer after a scan: four clips that may drift out of sync, each with its frame rate and how far it dips, and the button to fix them](docs/images/scan.png)

Version 0.71. *Free and open source* (GPL v3). Works on macOS and Windows. Versions before 0.70 were called Premiere VFR Scanner.

## TL;DR - THIS IS ALL YOU REALLY NEED TO KNOW to use it.

Video from an iPhone or Android phone, an OBS recording or a drone often has a **variable frame rate** (VFR). In Premiere (*and all editorial tools!*) that shows up as footage that *falls out of sync after being cut*, or memory use that runs out of control.

**The repair** is to *re-encode the video* with FFmpeg (the command line encoder that YouTube, Handbrake, Shutter Encoder and SO MANY OTHER TOOLS USE), outside Premiere. That is hard, and likely TOO LATE if you're already running into this as a problem.

**I built this to fix it inside Premiere *directly*.** It shows up as a panel in Premiere: Window, Extensions, VFR Fixer.

![The Window menu in Premiere Pro, with Extensions open and VFR Fixer in it](docs/images/extension-menu.png)

THIS EXTENSION WILL make *constant frame rate* **copies** and **relink your clips** to them IN A PROJECT. It can make LARGE PRORES FILES or small HEVC files that work well with hardware decoding. The copies stay as close to the original in quality as they can, *including its metadata tracks and color information*. It backs up your project, or leaves your project alone and links a NEW copy of it.

#### To use it, grab the `.zxp` for your system from the [Releases page](https://github.com/Greenysmac/vfr-fixer/releases) and install it with a ZXP installer.

*You don't need to be a programmer or build anything.* [Install](#install) below has the steps. On Windows you may get a warning that the file could be malware. On a Mac that shouldn't come up.

This is FREE open source. Things like signing the software cost money. If you [leave a tip on Ko-fi](https://ko-fi.com/greenysmac), the first thing I'll do is sign it for Windows.

MORE DOCUMENTATION HERE: the [user guide](docs/guide.md) walks through every screen, and the [technical details](docs/technical.md) cover formats, hardware, the files it writes and building from source, and the [roadmap](ROADMAP.md) says what's next.

## Install

1. Download the `.zxp` for your system from the [Releases page](https://github.com/Greenysmac/vfr-fixer/releases): `VFR-Fixer-0.71-mac.zxp` or `VFR-Fixer-0.71-win.zxp`.
2. Install it with a ZXP installer, such as the aescripts ZXP Installer or Anastasiy's Extension Manager. Adobe's own command line installer works too, and its commands are in the [technical details](docs/technical.md#install).
3. Restart Premiere Pro and choose Window, Extensions, VFR Fixer.

The package is self-signed, so an installer may warn that the publisher is unknown.

## Problems and questions

Open an issue at [github.com/Greenysmac/vfr-fixer/issues](https://github.com/Greenysmac/vfr-fixer/issues). Say which system, which Premiere version and what the panel showed.

## License

The panel's own code is free and open source under the GPL v3 (see `LICENSE`). Copyright 2026 J Greenberg Consulting, LLC. The bundled FFmpeg, with x264 and x265, is a separate program under its own GPL v3 license, with its source and build scripts offered as the license requires. Its notice and license text are in the panel's `bin` folder. The licenses of React, MediaInfo and the other third-party packages in the panel are in `THIRD-PARTY-NOTICES.txt` at the package root, made from the production dependencies when the package is built.
