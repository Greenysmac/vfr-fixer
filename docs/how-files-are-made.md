# How VFR Fixer makes new files

Phone and screen recordings usually have a variable frame rate (VFR), which drifts out of sync in Premiere. The panel makes a constant frame rate copy of each VFR file and relinks the project to it. This page shows how it picks the format and quality for each copy, and which hardware plays which formats.

## The flow

```mermaid
flowchart TD
  A["Step 1: Test this computer<br/>once, result saved"] --> B["Step 2: Scan reads each file"]
  B --> C["Step 3: Finds the VFR files<br/>and which are 10-bit"]
  C --> D{"Step 4: ProRes?"}
  D -- Yes --> E["ProRes 422<br/>largest files"]
  D -- No --> F["Step 5: HEVC<br/>10-bit stays 10-bit"]
  F --> G["Step 6: Quality set by the kind of file"]
  G --> H{"Step 7: Fast or smaller?"}
  H -- Fast, default --> I["Graphics hardware"]
  H -- Smaller, slower --> J["Software, fastest mode"]
```

## How the panel keeps files small

A VFR file has to be made again at a constant frame rate. ProRes is the safe choice, and its files are huge.

So the panel makes each new file as small as it can while it still looks like the original. It compares the detail in every frame of the copy with the original, and judges by the worst frames, not the average.

One setting for every file would waste space. So each file is sorted into one of five kinds: 50 fps or faster, up to 1080p, up to 2.7K, 4K 8-bit, and 4K 10-bit. Each kind gets the smallest setting that kept its test clips looking like the original. Nine of the ten test clips reached the bar; the tenth, a 1080p clip, came closest at 85.

The quality bar is a VMAF score of at least 90 in the worst 5 percent of frames. VMAF looks at brightness detail, not color.

| Ten test clips | Size |
|---|---|
| As shot | 610 MB |
| As ProRes 422 | 7,222 MB |
| As the panel's HEVC, made by a Mac's graphics hardware | 174 MB |

## What 10-bit means

10-bit video holds many more shades of each color, so skies and gradients stay smooth. iPhones record it when HDR is on, and many cameras record it. The panel keeps 10-bit files 10-bit. Some computers can't play 10-bit HEVC smoothly; the test finds out, and the panel tells you.

## Which hardware plays which HEVC formats

When the panel tests a computer, it makes a short HEVC clip in each format and plays it back. Where the hardware decodes it, the copy plays smoothly in Premiere; where software decodes it, it may stutter. The table lists what is known so far.

"Smooth" means the hardware decodes that format. "May stutter" means it doesn't, so software decodes it. "Not confirmed" means no source settled it, or the sources disagree.

| Hardware | Computer | 8-bit HEVC | 10-bit HEVC (4:2:0) | 10-bit 4:2:2 HEVC | Source |
|---|---|---|---|---|---|
| Apple silicon (M1 and later; sources don't list M2, M3 and M4 separately) | Mac | Smooth | Smooth | Smooth | Panel test on an M1 Max; [Adobe Community][adobe] |
| Intel Mac, 6th gen Core (Skylake) | Mac | Smooth | May stutter | Not confirmed | [Apple WWDC 2017][wwdc] |
| Intel Mac, 7th gen Core and later | Mac | Smooth | Smooth | Not confirmed | [Apple WWDC 2017][wwdc] |
| Intel Mac with T2 chip | Mac | Not confirmed | Not confirmed | Not confirmed | [Apple Support][t2] |
| Intel PC, 6th gen (Skylake) | PC | Smooth | May stutter | May stutter | [Intel oneVPL][onevpl] |
| Intel PC, 7th and 8th gen (Kaby Lake, Coffee Lake) | PC | Smooth | Smooth | May stutter | [Intel oneVPL][onevpl] |
| Intel PC, 9th gen | PC | Smooth | Smooth | May stutter | [Intel oneVPL][onevpl] |
| Intel PC, 10th gen Comet Lake | PC | Smooth | Smooth | Not confirmed | [Intel oneVPL][onevpl], [Intel support][intel-422] |
| Intel PC, 10th gen Ice Lake | PC | Smooth | Smooth | Smooth | [Intel oneVPL][onevpl] |
| Intel PC, 11th gen (Tiger Lake, Rocket Lake) | PC | Smooth | Smooth | Smooth | [Intel oneVPL][onevpl] |
| Intel PC, 12th and 13th gen | PC | Smooth | Smooth | Smooth | [Intel oneVPL][onevpl] |
| Intel Arc A-series (and Iris Xe MAX) | PC | Smooth | Smooth | Smooth | [Intel oneVPL][onevpl] |
| Intel PC, 14th gen desktop (Raptor Lake family, UHD 770) | PC | Smooth | Smooth | Smooth | [Intel media driver][media-driver], [Intel ARK][ark-14900k] |
| Intel Core Ultra Series 1 (Meteor Lake) | PC | Smooth | Smooth | Smooth | [Intel media driver][media-driver], [Intel VPL runtime][vpl-rt] |
| Intel Core Ultra Series 2, Arrow Lake | PC | Smooth | Smooth | Smooth | [Intel media driver][media-driver], [Intel VPL runtime][vpl-rt] |
| Intel Core Ultra Series 2, Lunar Lake | PC | Smooth | Smooth | Smooth | [Intel media driver][media-driver], [Intel VPL runtime][vpl-rt] |
| Intel Core Ultra Series 3 (Panther Lake) and later (Wildcat Lake, Nova Lake) | PC | Smooth | Smooth | Smooth | [Intel media driver][media-driver], [Intel VPL runtime][vpl-rt] |
| Intel Arc B-Series (Battlemage): B570, B580; Arc Pro B50, B60, B65, B70, B65 Super | PC | Smooth | Smooth | Smooth | [Intel media driver][media-driver], [Intel VPL runtime][vpl-rt], [Intel ARK][ark-b580] |
| NVIDIA GTX 750, 950, 960 | PC | Smooth | Smooth | May stutter | [NVIDIA decode matrix][nvdec] |
| NVIDIA GTX 970, 980, 980 Ti, Titan X (Maxwell 2) | PC | May stutter | May stutter | May stutter | [NVIDIA decode matrix][nvdec] |
| NVIDIA GTX 10 series (Pascal) | PC | Smooth | Smooth | May stutter | [NVIDIA decode matrix][nvdec] |
| NVIDIA RTX 20, 30, 40 series | PC | Smooth | Smooth | May stutter | [NVIDIA decode matrix][nvdec] |
| NVIDIA RTX 50 series (Blackwell) | PC | Smooth | Smooth | Smooth | [NVIDIA decode matrix][nvdec], [NVIDIA Video Codec SDK][nv-sdk] |
| AMD Radeon RX 400 and 500 (Polaris) | PC | Smooth | Smooth | Not confirmed | [Wikipedia, UVD][wiki-uvd], [AMD RX 480 release][amd-480] |
| AMD Radeon Vega (discrete) | PC | Not confirmed | Not confirmed | Not confirmed | [Wikipedia, UVD][wiki-uvd] |
| AMD Ryzen with Vega graphics (Raven, Picasso; VCN 1.0) | PC | Smooth | Smooth | May stutter | [Wikipedia, VCN][wiki-vcn] |
| AMD Radeon RX 5000 (VCN 2.0) | PC | Smooth | Smooth | May stutter | [AMD AMF wiki][amf] |
| AMD Radeon RX 6000 (VCN 3.0) | PC | Smooth | Smooth | May stutter | [AMD AMF wiki][amf] |
| AMD Radeon RX 7000 (VCN 4.0) | PC | Smooth | Smooth | May stutter | [AMD AMF wiki][amf] |
| AMD Radeon RX 9000 (VCN 5.0) | PC | Smooth | Smooth | May stutter | [AMD AMF wiki][amf] |
| AMD Ryzen 5000 to 9000 integrated graphics (VCN 2.0 to 4.0) | PC | Smooth | Smooth | May stutter | [AMD AMF wiki][amf] |

The panel always makes 12-bit HEVC in software.

Hardware support in the chip does not mean every app uses it; Premiere, the operating system and the driver each decide whether the decoder is used.

Not in the table? Run the panel's test; it reports your computer's answer under Settings, This computer.

[adobe]: https://community.adobe.com/t5/premiere-pro-beta-discussions/discuss-hardware-acceleration-decode-for-4-2-2-10-bit-h264-hevc-now-available-on-mac-arm-beta/td-p/12323477
[wwdc]: https://devstreaming-cdn.apple.com/videos/wwdc/2017/511tj33587vdhds/511/511_working_with_heif_and_hevc.pdf
[t2]: https://support.apple.com/en-us/103265
[onevpl]: https://www.intel.com/content/www/us/en/docs/onevpl/developer-reference-media-intel-hardware/current/overview.html
[intel-422]: https://www.intel.com/content/www/us/en/support/articles/000057555/graphics.html
[media-driver]: https://github.com/intel/media-driver
[vpl-rt]: https://github.com/intel/vpl-gpu-rt
[ark-14900k]: https://www.intel.com/content/www/us/en/products/sku/236773/intel-core-i9-processor-14900k-36m-cache-up-to-6-00-ghz/specifications.html
[ark-b580]: https://www.intel.com/content/www/us/en/products/sku/241598/intel-arc-b580-graphics/specifications.html
[nvdec]: https://developer.nvidia.com/video-encode-and-decode-gpu-support-matrix-new
[nv-sdk]: https://developer.nvidia.com/video-codec-sdk
[wiki-uvd]: https://en.wikipedia.org/wiki/Unified_Video_Decoder
[wiki-vcn]: https://en.wikipedia.org/wiki/Video_Core_Next
[amd-480]: https://ir.amd.com/news-events/press-releases/detail/695/amd-launches-the-radeon-rebellion-with-the-radeontm-rx-480-graphics-card-available-now
[amf]: https://github.com/GPUOpen-LibrariesAndSDKs/AMF/wiki/GPU-and-APU-HW-Features-and-Support

## Fast, or smaller and slower

Fast uses the graphics hardware and is the default. Smaller, slower uses software (x265) in its fastest mode. On ten Mac test clips it made files about a third smaller (119 MB against 174 MB). On a 4K HDR phone clip it took about four times as long. On Windows the difference is not measured yet; the panel shows each choice's estimated size before you pick.

## What the test does

Once, on first open, the panel makes a few seconds of video in each format with the computer's hardware and plays it back. The result is saved on the computer and is used for every run. It runs again by itself after the panel, the system or FFmpeg is updated, and any time from Settings.
