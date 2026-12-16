# VFR Fixer user guide

What each screen of the panel does, in the order you meet them. For formats, hardware, the files the panel writes and building from source, see [Technical details](technical.md). To install, see the [README](../README.md#install).

## Open the panel

In Premiere Pro, choose Window, Extensions, VFR Fixer.

![The Window menu in Premiere Pro, with Extensions open and VFR Fixer in it](images/extension-menu.png)

## The first time: testing this computer

The first time the panel opens, it tests this computer. It makes a few seconds of video in each format and plays it back, to see what this computer makes fast and plays smoothly. It takes less than a minute.

![Testing this computer: four cards, 8-bit HEVC, 10-bit HEVC, 10-bit 4:2:2 HEVC and ProRes 422, each marked Testing](images/step-6-testing.png)

Why it matters: HEVC files are small, but not every computer plays every kind of HEVC smoothly. The test tells the panel which kinds play in real time here, so it can warn you before it makes files this computer may stutter on, and pick hardware encoding where it's fast. The result is kept. It runs again when FFmpeg, the operating system or the panel changes, or when you press Test again in Settings.

## 1. Scan

The panel starts on Premiere's active project. With several projects open, pick another from the project name. Press Scan this project.

![The start screen: the project name, the Scan this project button, and the three steps Scan, Fix and Done](images/step-1-start.png)

Scan reads every clip's media file and lists the clips whose frame rate wanders, with the rate and how far it dips. Nothing in the project changes during a scan.

![After a scan: 4 clips may drift out of sync, each with its frame rate and how far it dips, and Next: fix 4 clips](images/step-2-scan.png)

Uncheck any clip you want left as it is. Clips already used in a sequence are left alone unless you check "Fix the clip already used in a sequence too". Your edits stay where they are either way.

"More with these clips" has three other things to do with them: mark them in the project (a tag, a color label and a search bin), save a list of the files, or send them to Adobe Media Encoder instead.

## 2. Fix: the choices

Press Next to choose how the new files are made.

![Fix 4 clips: Quality, Where the new files go, and Which project plays the new files, with Start fixing at the bottom](images/step-3-fix.png)

Quality:

- **Small files (HEVC)**, the default. They look like the original and take little space. Each choice shows an estimated size for these clips.
- **Editing files (ProRes 422)**. For heavy color work. Very big files (in this example, 23 times the originals), and they work on every computer.

An HEVC file keeps the original's container (an .mp4 stays an .mp4, a .mov stays a .mov). ProRes files are always .mov.

Where the new files go:

- **Next to the original files**, in a new folder named `media CFR` beside the media folder.
- **In one folder** you choose.

Which project plays the new files:

- **A copy**, the safest. Your project stays exactly as it is, and a copy of it plays the new files.
- **This project**, after a backup of it is saved.

Press Start fixing.

## 2. Fix: making the files

The panel makes each new file and shows where it is. Stop keeps the files already made.

![Fixing 4 clips, clip 3 of 4, with Stop, and each clip marked Made, Fixing or Waiting](images/step-4-fixing.png)

## 3. Done

Done says what was made, where the new files are, which project plays them, how long it took, the quality, and what was left alone. Show the files opens the folder.

![4 clips fixed: the new media, the project that plays it and its backup, the time it took, the quality, and what was left alone](images/step-5-done.png)

Save a summary writes a text file next to the project with all of that and how to undo it. If a file failed, Done says why, with a button to fix the ones that failed again.

Put the originals back relinks the clips to the original files. The new files stay on disk. After that, Premiere may ask to save when you quit. Saying yes is fine.

## Settings

The gear at the top of the panel opens Settings.

![Settings: This computer with its test result, Starting choices for Fix, Marking clips, and Notes before fixing](images/step-7-settings.png)

**This computer** shows the test result. Lit up means it plays in real time here. Test again runs the test now.

**Starting choices for Fix** are what step 2 opens with: quality, where the new files go, and which project plays them. You can still change them there each time.

![Starting choices for Fix with Quality open: Small files where this computer plays them, otherwise Editing files; Small files (HEVC); Editing files (ProRes 422)](images/settings-starting-choices.png)

**Marking clips** sets what "Mark them in the project" does. It writes `[VFR]` in the clip's Comment, Log Note or Description, can give the clips a color label, and can add a search bin named VFR Fixer that lists every marked clip.

![Marking clips: write VFR in Comment, Log Note or Description, the color label choices, and Add a search bin](images/settings-marking.png)

**Notes before fixing** are the warnings Fix shows before Start fixing: ProRes on the start-up drive, speed changes, multicam, merged clips, After Effects, two projects, and quality lost in encoding. Uncheck the ones you don't need to see again. Stops always show.

Reset to recommended puts every setting back.

## Problems

Open an issue at [github.com/Greenysmac/vfr-fixer/issues](https://github.com/Greenysmac/vfr-fixer/issues). Say which system, which Premiere version and what the panel showed.
