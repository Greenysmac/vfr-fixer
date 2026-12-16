# Roadmap

What VFR Fixer does now, what is being considered, and what it won't do. Nothing here has a date.

## New in 0.71

- Copies match their source. An HEVC copy of a .mov stays a .mov, an .mp4 stays an .mp4, an .m4v stays an .m4v and an .mkv stays an .mkv. ProRes copies are always .mov. A source in any other container, such as AVI or MPEG-TS, makes a .mov.
- Every HEVC copy has a keyframe every second, each one a closed GOP, on every encoder: Apple VideoToolbox, Nvidia, Intel Quick Sync, AMD and x265. The Nvidia and Intel settings are checked on a Windows laptop. AMD is set from FFmpeg's documented options and has not run on real hardware.
- The panel tells you when an update is out. It checks GitHub once a day, shows a link to the release page and installs nothing.

## Next

- A Windows signing certificate from a certificate authority, so installers stop warning about the publisher. The first tips go to paying for it.

## Being considered

- A quality check of each new file. For now the quality setting depends on the kind of file, picked from tests on a set of clips.
- Testing HEVC on AMD graphics, Intel Arc graphics and Intel Macs. If you try one, open an issue and say how it went.
- Conforming merged clips, which keep playing the VFR file today.

## Out of scope

- MXF copies. An MXF file has one fixed edit rate, so it can't be VFR, and the included FFmpeg can't put HEVC in MXF.
- Downloading and installing updates for you. The panel only says one is out.
- Sending anything about your files or projects off your computer. The update check asks GitHub for the latest release and sends nothing else.

Found something missing? Open an issue on GitHub. If you find VFR Fixer useful, the Tip Jeff link in the panel's footer goes to Ko-fi.
