# RetroArch Config Editor

A browser-based editor for RetroArch configuration files. Point it at your RetroArch folder and it loads
`retroarch.cfg`, core / game / folder overrides, core options (`.opt`), input remaps (`.rmp`) and shader
presets (`.slangp`, `.glslp`, `.cgp`), then lets you edit them one at a time or in bulk.

It is a static site: plain HTML, CSS and JavaScript with no build step, no dependencies and no server.
Your files are read and written by the browser on your own machine. Nothing is uploaded.

## What it does

- **Editor** – every setting as a typed control (switches, dropdowns, numbers, paths), grouped into
  categories, with descriptions for the common ones. Unknown settings still show up and stay editable.
  Override files show what each value would be without the override ("retroarch.cfg: false").
  A raw text mode is one click away.
- **Tasks** – pages that gather related settings in one place, wherever they sit in RetroArch's menu and
  whichever file they live in: input lag, controllers, hotkeys, saves, folders and more. Build your own too.
  See below.
- **Search** – find a key or value across every file, edit matches inline, or set / remove all matches at once.
- **Compare** – settings as rows, files as columns. Differences are highlighted; click any cell to edit it.
- **Batch** – set a value everywhere, remove keys by wildcard, rename a key, find and replace inside values
  (handy after moving your RetroArch or ROM folder), copy settings from one file to many, strip overrides
  that only repeat the inherited value, convert path separators, tidy formatting. Every operation has a preview.
- **Changes** – a line-by-line diff of everything unsaved, with save / revert per file.
- **Backup and restore** – zip up your configs before you change them, and put them back later. See below.
- Undo / redo for every edit including batch operations, `.bak` copies before overwriting,
  create / duplicate / delete files.

Files are edited losslessly: comments, blank lines, `#include` / `#reference` lines, indentation and line
endings are preserved, and only the lines you actually change are rewritten.

## Hosting on GitHub Pages

1. Create a repository and push these files to it (keep `index.html` at the top level).
2. In the repository: **Settings → Pages → Build and deployment → Source: Deploy from a branch**,
   pick your branch and the `/ (root)` folder, and save.
3. After a minute the site is live at `https://<user>.github.io/<repo>/`.

The empty `.nojekyll` file tells GitHub Pages to serve the files as they are.

To run it locally, serve the folder with any static server, for example:

```
python -m http.server 8765
```

and open <http://localhost:8765>. Add `?demo` to the address to jump straight into the built-in sample folder.

## Browser support

| Browser | Open a folder | Save |
| --- | --- | --- |
| Chrome, Edge, other Chromium (desktop) | "Open folder": real read/write access | Written back in place |
| Chrome, Edge (desktop), Android device on USB | "Connect Android device": read/write over USB | Written straight to the device |
| Chrome on Android (recent versions) | "Open folder", for folders Android lets you pick | Written back in place |
| Firefox, Safari | "Import folder": read-only | Changed files download as a `.zip` to extract over the originals |

Chromium browsers refuse to open some system locations for writing, for example `AppData` and `Program Files`
on Windows, `~/.config` on Linux and `~/Library` on macOS. If your RetroArch config lives in one of those,
use **Import folder** instead: everything works the same, and saving gives you a zip.

## Before you save

Close RetroArch first. With *Save configuration on quit* enabled it rewrites `retroarch.cfg` when it exits,
which would undo edits made while it was running. The editor warns you if a file changed on disk after it
was loaded.

## Android devices

Two things get in the way of editing an Android device's RetroArch configs:

- Plugged into a computer, the device appears in the file manager over MTP. It has no drive letter, so a
  browser's folder picker cannot see it.
- On the device itself, Chrome can open `RetroArch/config` (core options, remaps, overrides), but
  `retroarch.cfg` lives in `Android/data/<package>/files`, which Android hides from every folder picker.

The device's debugging connection (adb) reaches both places. There are two ways to use it. Both need
**USB debugging** turned on in the device's developer options.

### In the browser: Connect Android device

In Chrome or Edge on a computer, plug the device in and press **Connect Android device** on the start page.
Pick the device, and the first time, unlock it and allow the "Allow USB debugging?" prompt. Its configs then
open like any folder: `retroarch.cfg` at the top with `config/` beside it, read/write. Saving, `.bak`
copies, backups into `editor-backups/` and restore all work on the device directly.

- Only one program can use the debugging connection at a time. If adb is running on the computer (Android
  Studio starts it, and so does [ES Theme Studio](https://github.com/spooneyryan/EsThemeStudio) when it
  looks for a device), stop it first with `adb kill-server`, or with **Release** in ES Theme Studio's device
  dialog.
- Saving warns you if RetroArch is running on the device, because it rewrites its settings when it closes.
- If the cable comes out, your unsaved edits stay in the page. Plug it back in and save: the editor offers
  to reconnect.
- The editor speaks the adb protocol itself over WebUSB. Nothing is installed, and nothing leaves your
  computer. The key that identifies this browser to the device is kept in the browser's local storage.

### From the command line: android-sync

`tools/android-sync.js` copies the configs to a folder on your computer and sends back the files you
change. It needs [Node](https://nodejs.org) and adb (Android platform-tools), and suits browsers without
WebUSB or anyone who wants a local copy.

```
node tools/android-sync.js pull   my-device    # device -> folder
# "Open folder" on my-device in the editor, edit, save
node tools/android-sync.js status my-device    # what you changed
node tools/android-sync.js push   my-device    # changed files -> device
```

The folder gets `retroarch.cfg` and a `config/` folder, wherever the two sit on the device. The config
folder is the one named by `rgui_config_directory` in `retroarch.cfg`; `--main` and `--config` override
both places.

`push` is careful about what it overwrites:

- It refuses while RetroArch is running on the device.
- It skips a file that changed on the device since the pull, and says so. `pull` takes the device's version;
  `push --force` overwrites it.
- It keeps the version each file replaced in `.android-sync/previous/` inside the folder.
- It never deletes anything on the device. A file you delete in the folder stays there.

`pull` in turn refuses to overwrite changes in the folder that have not been pushed.

Both ways write files in place rather than replacing them. A replaced file inside `Android/data` would
belong to the debugging user, and RetroArch could no longer save over it.

## Task pages

The **Tasks** tab holds pages built around a job rather than around RetroArch's menu. "Input lag", for
example, puts run-ahead, frame delay, VSync, swapchain images, the polling mode and audio latency on one
page, though RetroArch spreads them over four menus.

- **Editing** picks the file a page works on: `retroarch.cfg` or any override. Pointed at an override, a
  page shows what that core or game inherits, and changing a value there adds the override for you.
- A chip such as "5 overrides" lists the files that set a different value on top of the one you are looking at.
- Settings the file does not have are folded away at the end of each section. Change one, or press **+**, to add it.
- "Across all cores" gathers look-alike core options (internal resolution, frameskip, region and so on)
  from every core options file onto one page.

Your own pages can hold three kinds of entry:

- a setting that follows the file the page is editing;
- a setting pinned to one file, such as a core option, a remap or a shader parameter;
- a rule, which gathers every setting whose key fits a pattern, in the page's file or in every loaded
  file of the kinds you tick. `resolution upscal*` matches any key containing "resolution" or fitting
  `upscal*`; `!audio` leaves keys out.

Start from "New page" or "Customise a copy" on a built-in page, or use the bookmark button on any row in
the Editor. "Edit layout" reorders and removes entries and sections. Pages are kept in this browser's
local storage; export them as a `.json` file to back them up or move them to another browser.

## Backup and restore

The **Backup** button in the top bar makes a `.zip` of your config files as they are on disk, without any
unsaved edits. You choose what goes in:

- **Every file loaded here** – everything in the sidebar.
- **Only files with unsaved changes** – the versions your edits are about to replace.
- **Whole config set** – scans the folder again and also takes controller profiles (`autoconfig/`), overlay
  configs, cheats and playlists (`.lpl`), whether or not they are loaded in the editor. It still leaves out
  cores, saves, states, thumbnails, system files and the stock shader libraries. Needs a folder opened with
  "Open folder".

The zip can be downloaded, or, for a folder opened read/write, saved into `editor-backups/` inside that
folder. Turn on *Before each save, put the files it is about to change in a dated .zip* (in the Backup dialog
or under Settings) to get a snapshot in the same place on every save. Snapshots are never deleted
automatically.

**Restore…** reads a backup from `editor-backups/` or any `.zip` you pick, shows what differs from your
current files, and stages those files as unsaved changes. Nothing is written until you review them under
Changes and save, and the whole restore is one undo step. Files of types the editor does not open, such as
playlists, are left alone: extract those from the zip by hand. The backups are ordinary zip files, so you can
also restore everything by extracting one over your RetroArch folder.

## What gets scanned

Always: `.cfg`, `.opt`, `.rmp`, `.slangp`, `.glslp`, `.cgp`.

Skipped by default, switchable under Settings: controller profiles (`autoconfig/`), overlays, the stock shader
libraries (`shaders_slang/` and friends) and cheat files. These can add thousands of files.

Never scanned unless you choose "Every folder": `cores`, `thumbnails`, `assets`, `database`, `info`, `saves`,
`states`, `system`, `screenshots`, `logs`, `downloads`, `playlists`, `roms`, and the editor's own `editor-backups`.

## Project layout

```
index.html          page shell
css/app.css         styles (dark and light)
js/parser.js        lossless config parser, line diff
js/schema.js        categories, labels, types and descriptions for known settings
js/store.js         loaded files, undo/redo, override inheritance
js/pages.js         task pages: the built-in ones, your own, and how they resolve against files
js/fsio.js          folder access, scanning, saving, zip reading and writing
js/adb.js           Android devices over USB: the adb protocol on WebUSB, shown to the editor as a folder
js/batch.js         batch operations
js/ui.js            DOM helpers, dialogs, typed controls
js/sidebar.js       file tree
js/view-*.js        Editor, Tasks, Search, Compare, Batch, Changes
js/backup.js        backup and restore
js/app.js           open / save flows, top bar, shortcuts
js/demo.js          sample data for "Try the demo"
tools/android-sync.js   pull and push an Android device's configs over adb (Node, not part of the site)
tests/run.js        logic tests: node tests/run.js
tests/fake-adbd.js  a pretend Android device for the tests
```

Shortcuts: `Ctrl+S` save the current file, `Ctrl+Shift+S` save all, `Ctrl+K` search, `Ctrl+Z` / `Ctrl+Y` undo / redo.

To teach the editor about more settings, add `S(...)` lines in `js/schema.js`. Built-in task pages are
the `BUILTIN` list in `js/pages.js`.

This project is not affiliated with RetroArch or Libretro.
