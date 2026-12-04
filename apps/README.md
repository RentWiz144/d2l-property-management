# ChoZen Claude Apps

Four single-file desktop apps built on Claude Apps (artifacts that install from the Claude
desktop app via **Share → Install as app**). They follow the RoboNuggets video
"The NEW Claude Apps is Unreal for Custom Software": first replace apps you pay for, then
build apps that save you time.

| App | Folder | Replaces / does | Permissions |
|---|---|---|---|
| ChoZen Cleaner | `cleaner/` | Clears user caches, temp files older than 3 days and logs older than 14 days; quits apps you pick; shows a health strip. **Shows the full list and waits for your confirm before doing anything.** Items go to the Trash, not deleted. | full-access, notifications |
| ChoZen Studio | `studio/` | Higgsfield replacement. Calls models directly through kie.ai (Nano Banana / Pro / Edit, Seedream 4.5, Flux 2 Pro, Kling 2.6, Veo 3.1 Fast/Lite/Quality, Seedance 2 Fast, Hailuo 2.3 Pro, Wan 2.6). Includes the **ChoZen layers** panel, which builds prompts with `src/` (the 8-layer scene engine). | full-access, notifications |
| ChoZen Time | `timetracker/` | Screenshot plus frontmost-app log every N minutes, with a menu-bar pause switch and a weekly summary to paste into Claude. | full-access, menu-bar |
| ChoZen Post Desk | `postiz/` | Desktop front end for your self-hosted Postiz: channels, 14-day run sheet, compose and schedule to many channels in one request. | full-access |

All four are **macOS** builds.

## Why curl?
Artifact pages can't call other websites (the content security policy blocks fetch), so the
apps use full access to run `curl`. API keys live only on your Mac:

- `~/.chozen/kie.hdr`: kie.ai key (chmod 600)
- `~/.chozen/postiz.hdr` and `~/.chozen/postiz.json`: Postiz key and URL (chmod 600)

curl reads these files with `-H @file`, so keys never show on a command line.

## Where things are saved
- Studio results: `~/Pictures/ChoZen Studio/` (plus `history.json`)
- Time tracker: `~/ChoZen Time/<date>/*.jpg` and `~/ChoZen Time/log.jsonl`
- Cleaner log: `~/.chozen/cleaner-log.txt`

## macOS permissions you'll be asked for
- **Screen Recording** for Claude (time tracker screenshots): System Settings → Privacy & Security.
- **Automation** prompts the first time the cleaner quits a given app.

## Updating the ChoZen layers panel
After changing anything in `src/`, rebuild the browser copy of the engine and republish the studio:

```bash
node apps/studio/build-engine.js
```

## Limits (from the platform)
Claude Apps live in your Claude account, need internet, and use your Claude usage. If an app
becomes daily-critical, port it to a local web app or Electron (see the video, 07:59).
