# Changelog

## 0.4.7-beta.3

- Select **#** to change a forward's ports from Home, a pinned host's dialog, or Port Forwarding. Running forwards reconnect and stopped forwards stay stopped.
- For Local forwarding, enter the web service port once. If that port is busy locally, SSHDeck uses the next available local port and keeps the remote target unchanged.
- Place Port Forwarding to the left of Remote Connection on pinned hosts. Update the English and Chinese screenshots and guides.

## 0.4.7-beta.2

- Open Port Forwarding beside a pinned host on Home to manage its rules without leaving the dashboard. Stop All in the dialog disconnects only that host's forwards.
- Show two hosts per row by default in Remote Connections and Port Forwarding when space allows. Existing layout preferences are preserved.
- Refresh the English and Chinese README screenshots, including Home and the new forwarding dialog.

## 0.4.7-beta.1

- Filter recent folders by typing any part of a path in the dashboard connection dialog or Remote Connections. Matching ignores case and keeps the most recent folders first. Clear the field to see the full history.

## 0.4.6

- Create, copy and switch local profiles offline. Cloud actions appear after you configure a sync server.
- Sync named profiles over SFTP with optional encryption. Each profile keeps five previous versions. Restoring a version updates every linked device.
- Keep SSHDeck responsive during VS Code updates and apply the selected accent to remote host and file icons.
- Check only the selected update channel every seven days. Click NEW beside SSHDeck to see an update. The bilingual guide now covers profiles and cloud sync.

## 0.4.6-beta.5

- Check only the selected update channel, silently once every seven days. Manual checks remain available at any time.
- Replace the Home banner with a small accent-colored NEW label beside SSHDeck. Select it to open Software Update.
- Expand the Chinese and English guides with local profiles, cloud linking, offline switching, and restore instructions.

## 0.4.6-beta.4

- Start with a local profile and switch, create, copy, rename or delete profiles offline. Existing hosts stay in place.
- Set a sync server once, then upload the current profile under a new cloud name or add multiple cloud profiles without replacing local data. A cloud icon marks each linked profile.
- Pause sync without losing links or unlink individual profiles while keeping both copies. Local renames leave cloud names unchanged.
- Sync linked profiles independently while a local profile is active. Keep the current workspace selected during sync.

## 0.4.6-beta.3

- Select multiple named profiles on one saved SSH server. Create a profile from local hosts, a remote copy or a blank list, and review each version before enabling sync.
- Switch downloaded profiles in Settings even when offline. Keep host lists, forwarding rules, history and the last active profile on this device. Sync selected profiles independently with five previous versions each.
- Fix purple icons in Remote Connections, host pickers and file distribution when another accent is selected.

## 0.4.6-beta.2

- Keep SSHDeck responsive while VS Code updates. Launch and history checks run in the background and skip a locked VS Code history database.
- Share hosts and port forwards across devices through a named SFTP profile on a saved server. Configure it before enabling Cloud sync and turn it off to edit its destination.
- Sync quietly at startup, after edits and every two minutes. Settings shows connection problems without interrupting work.
- Restore a previous snapshot as the latest version on all devices. Keep five previous versions per remote profile and five local recovery files.
- Optionally encrypt the remote profile with a separate password protected locally by Windows. SSH passwords, key paths and extra SSH arguments stay on the device.

## 0.4.5

- Choose light, dark, or system appearance and one of five accents, including Monochrome. The sidebar remembers its width, and Windows window and tray icons follow the selected accent.
- Enable two-column host lists for Remote Connections and Port Forwarding in wide windows. Forwarding rules are ordered by their most recent successful connection or creation.
- Check SSH fingerprints for the destination and jump hosts from the Remote Connections menu. Confirm a verified fingerprint to update the matching local OpenSSH record.
- File Transfer remembers the selected hosts without connecting at startup, offers a retry after connection errors, and records the source and destination folders used for transfers.
- Open remote folders in Terminal or VS Code and find both in folder history. Long history paths keep the final folder visible.
- Refresh the English and Chinese guides, READMEs, and screenshots.

## 0.4.5-beta.11

- Join expanded details to their host cards in the two-column layout. When only one host is expanded, its details span both columns while the neighboring card keeps its own outline.
- Replace the pinned text badge with a pin icon and show more rules in paired Port Forwarding panels.
- Simplify Remote Connections with a More actions menu for checking SSH fingerprints, refreshing history, editing hosts, and deleting hosts.
- Check the destination and jump host fingerprints on demand. After confirmation, SSHDeck updates the matching local OpenSSH record. Terminal and VS Code open directly.

## 0.4.5-beta.10

- Add an optional two-column host list for Remote Connections and Port Forwarding. Hosts keep their columns as details expand. Paired details have equal height and one open detail uses the full row.
- Align host actions, cap and scroll the forwarding rule list, and keep the final directory visible when a history path is too long.
- Sort each host's forwarding rules by their most recent successful connection or creation.
- Keep the pinned hosts panel full width on Home and show two host tiles per row when there is room.
- Restore the selected File Transfer hosts with both panes disconnected on startup. Connection failures now offer a Retry button.

## 0.4.5-beta.9

- Match the Windows title bar icon, running window icon, and system tray icon to the selected accent. The default SSHDeck desktop shortcut can follow the accent too.
- Fix the shadow from the Current Connections card overlapping the next card on Home.

## 0.4.5-beta.8

- Restore the sidebar navigation text to 14 px.

## 0.4.5-beta.7

- Make the sidebar narrower, enlarge the SSHDeck name beneath the logo, and center the navigation list vertically. Drag the divider to adjust the saved width.
- Simplify Settings and align the Quick start headings with their numbered badges in the guide.
- Add a Monochrome accent with near-black controls in light mode and gray controls in dark mode.
- Refresh the English and Chinese documentation, in-app guide, and high-resolution screenshots.

## 0.4.5-beta.6

- Give the two file lists and transfer queue more room by removing the outer File Transfer card.
- Hide the outer border of the native window on Windows 11. The title bar still follows the selected accent.

## 0.4.5-beta.5

- Move page headings and their actions above the content. Remote Connections and Port Forwarding give each host its own card, and File Transfer groups both panes with the queue.
- Tint shadows with the selected accent and give page cards, inner panels, and dialogs distinct depths.
- Match the active Windows 11 window border to the app accent and restore the system border when the window loses focus.

## 0.4.5-beta.4

- Unify page headings and shorten help text across the app.
- Match the native Windows title bar to the display mode and tint it with the selected accent where Windows supports caption colors.
- Show actual transfer destinations and source folders in file transfer history.
- Record terminal launches alongside VS Code in recent remote folders.

## 0.4.5-beta.3

- Add Appearance settings for light, dark, or system display mode and blue, violet, teal, or deep orange accents. Each choice is saved independently.
- Restore the compact Home remote connection dialog while keeping the path and icon improvements.
- Remove redundant descriptions from Home, Remote Connections, Port Forwarding, and Logs.
- Align paired controls in the port forwarding dialog and stack them in narrow windows.

## 0.4.5-beta.2

- Use a borderless, softly shaded plus button on Home, with a blue highlight on hover and while the menu is open.
- Widen the Home remote connection dialog so more of each recent path fits. Keep the last folder visible when a path is shortened, and use a compact VS Code icon in each history row.

## 0.4.5-beta.1

- Keep the Home remote connection dialog within its available width when host names or recent paths are long. Row actions remain visible and copying a path into the field preserves the full value.
- Require a 48-hour wait after the latest public preview for the same version before building a stable release.

## 0.4.4

- Add a plus menu on Home. Open the New Host form in Remote Connections or choose and reveal a saved host in Port Forwarding.
- Keep the dashboard within the window when key events contain long messages. Hover over an abbreviated message to read the full text.

## 0.4.4-beta.1

- Add a plus menu on Home to open the New Host dialog in Remote Connections or find an existing host in Port Forwarding.
- Keep the dashboard within the window when key events contain long messages. Hover over an abbreviated event to see its full text.

## 0.4.3

- Redesign the New Host and Edit Host dialogs with clearer spacing and grouped SSH address and port fields. Save and Cancel stay visible while the form scrolls.
- Place ProxyJump and extra SSH options in a collapsible section that opens automatically when a host already uses those settings.

## 0.4.3-beta.1

- Redesign the New Host and Edit Host dialogs with clearer spacing, grouped address and port fields, and Save and Cancel buttons that stay visible while the form scrolls.
- Move ProxyJump and extra SSH options into a collapsible section that opens automatically for hosts that already use those settings.

## 0.4.2

- Add optional launch at Windows sign-in. It is off by default.
- Keep a fixed host order by default in Remote Connections and Port Forwarding. Hold and drag the handle beside the pin button to reorder hosts within their group.
- Add optional sorting by the most recent host configuration edit. Creating, editing, or deleting forwards preserves host order.
- Place navigation above each file list and the current-folder filter below it.
- Rewrite the English and Chinese in-app guide around common workflows, with a Local forwarding example that matches the form.

## 0.4.2-beta.4

- Rewrite the English and Chinese in-app guide in the order users set up hosts and complete common tasks.
- Add step-by-step instructions for authentication, remote folders, file transfers, and troubleshooting, plus a Local forwarding example that matches the app’s form.

## 0.4.2-beta.3

- Let guide modules flow into responsive columns at their natural heights.
- Put key-file setup beside host actions and the Local example beside the forwarding modes. Update the file transfer guide for the new control layout.

## 0.4.2-beta.2

- Place file navigation immediately above the file list and the current-folder filter below it.
- Move the host reorder handle to the right of the pin button in Remote Connections and Port Forwarding.

## 0.4.2-beta.1

- Add an opt-in setting to launch SSHDeck when signing in to Windows.
- Keep host order fixed by default. Hold and drag a host's handle to reorder it within its pin group in Remote Connections or Port Forwarding.
- Add optional recent-edit sorting for host configurations. Saving or deleting a port forward leaves the host order unchanged.

## 0.4.1

**Changed**
- Add clear hidden-file toggles to file-transfer panes and folder pickers. Dotfiles and hidden folders are hidden by default; the picker toggle also applies to folder history.

**Documentation**
- Refresh the English and Chinese in-app guide for remote folders, transfers, authentication, distribution, direct SSH access and updates.
- Update the README and high-resolution screenshots to match the visibility controls and defaults.

## 0.4.1-beta.2

**Changed**
- Hide dotfiles and hidden folders by default in file-transfer panes while keeping the labeled visibility toggle.
- Add the same toggle to folder pickers, including directory trees and history, with hidden folders off by default each time the picker opens.

**Documentation**
- Update the guide and screenshots to match the visibility controls and defaults.

## 0.4.1-beta.1

**Fixed**
- Show dotfiles and hidden folders by default in file-transfer panes, with a labeled toggle to change visibility without opening the folder picker.

**Documentation**
- Update the in-app Chinese and English guide for folder launch actions, file transfers, distribution, direct SSH setup, authentication and update channels.

## 0.4.0

**Added**
- File Transfer page with local/remote folder browsers, directory trees, history, multiple selection, drag and drop, and recursive folder copies.
- Background transfer queue with progress, cancellation, retry, and configurable handling of existing files.
- Multiple-recipient distribution and optional direct server-to-server transfers, with per-recipient SSH key setup and password prompts when needed.
- Open a selected remote folder directly in Terminal or VS Code from the folder picker.
- File-browser password login and public-key upload, with passwordless-access checks that skip unnecessary key changes. Private keys stay on their own host.

**Fixed**
- Keep slow SSH commands and key operations off the UI thread, with bounded waits and command cancellation.
- Prevent file-pane scroll updates and file double-clicks from blanking or freezing the interface.
- Keep dialogs centered in the current window on long pages, with scrolling for oversized content.

**Documentation**
- Refresh English/Chinese screenshots, simplify Features, and document transfer and authentication options.

## 0.4.0-beta.6

**Added**
- Open a selected remote folder directly in Terminal or VS Code from the folder picker.
- Connect file browsers with a one-time password or upload this computer's public key from the authentication dialog.
- Set up direct SSH access per recipient from transfer confirmation: generate a dedicated source-server key if needed, authorize its public key on the destination, and verify the connection. Private keys stay on their server; passwords are requested only when needed.

**Fixed**
- Detect existing passwordless access before uploading keys or configuring direct access, and skip all key changes when it already works.
- Bound key-upload SSH waits so unavailable networks cannot leave setup waiting indefinitely.

**Tests**
- Cover folder launch actions, password/key-upload retry, direct-access password prompts and multiple recipients. Execute key-generation and authorization scripts against isolated temporary folders to verify deduplication and private-key isolation.

## 0.4.0-beta.5

**Fixed**
- Anchor all dialogs to the window viewport so long or scrolled pages cannot push them below the visible area.
- Keep oversized dialog content scrollable inside the window, including smaller windows and stacked password prompts.

**Tests**
- Add layout checks for directory pickers on long pages, window resizing, long forms, dark mode and nested dialogs.

## 0.4.0-beta.4

**Fixed**
- Fix a deferred scroll update that could clear the entire UI when browsing directories or switching file-transfer hosts.
- Keep navigation and the close confirmation available if the file-transfer page encounters a rendering error, with an option to reopen the page.

**Tests**
- Add browser regression coverage for scrolling and host changes, connection failures, password prompts, late connections, double-click navigation, and recovery after a rendering error. Run it before packaging releases.

## 0.4.0-beta.2

**Changed**
- Choose folders in a single dialog with an expandable root-to-folder tree, recent folders, and existing remote connection history. Navigation only applies after confirmation.
- Use the same folder picker in Remote Connections to choose the working directory for SSH terminals and VS Code.
- Move the direct-transfer toggle into the transfer confirmation dialog and rename it to **Bypass this computer / 不经过本机**.
- Refresh English/Chinese README screenshots and shorten Features to focus on everyday use.

**Fixed**
- Ignore repeated activation of ordinary files, keep directory double-click navigation, and reject non-directory browse requests without losing the file connection.

## 0.4.0-beta.1

**Added**
- Dedicated file transfer page with local/SFTP directory trees, multiple selection, drag and drop, recursive folder copies, and skip/overwrite/keep-both policies.
- Background transfer queue with progress, speed, ETA, cancellation and retry; transfers continue when navigating between pages.
- Optional distribution mode with multiple recipients and individual destination folders.
- Optional direct transfers between remote hosts, with estimated progress and an indicator that file contents bypass this computer. The source must have `sftp`, passwordless destination access, and a trusted destination host key.

**Fixed**
- Move connection probes and key operations off the UI thread, bound one-off command execution to 120 seconds, cap captured output, and allow cancelling commands during poor network conditions.
- Prevent a cancellation arriving before command registration from being lost; guard application exit while transfers or commands are active.

**Preview notes**
- Symbolic links and special files are not copied. Replacing remote files requires the OpenSSH `posix-rename` extension.
- Direct transfers require server-side authentication and reachability; local private keys and jump-host settings are not forwarded to the source.

## 0.3.1

**Fixed**
- Open remote folders with VS Code's documented `--remote` CLI form and preserve non-ASCII/special-character paths.
- Keep direct and ProxyJump connections to the same IP on separate SSH config aliases, and reopen history with the host's current connection profile.
- Wait for local/dynamic SSH listeners to become reachable before reporting a forward as connected, avoiding jump-host startup races.

## 0.3.1-beta.2

**Fixed**
- Open remote folders with VS Code's documented `--remote` CLI form and preserve non-ASCII/special-character paths.
- Keep direct and ProxyJump connections to the same IP on separate SSH config aliases, and reopen history with the host's current connection profile.
- Wait for local/dynamic SSH listeners to become reachable before reporting a forward as connected, avoiding jump-host startup races.

## 0.3.0

**Added**
- Dedicated **Remote Connections** and **Port Forwarding** pages with host-grouped history, terminal / VS Code actions, and Local / Remote / Dynamic forwarding management.
- Signed in-app updates with Stable and Preview channels, plus an install-free Windows portable ZIP published beside the installer.

**Changed**
- Consolidated New Host, import/export, command, key upload, host editing/deletion, and pin/unpin controls under Remote Connections while keeping forwarding-specific actions on Port Forwarding.
- Unified host headers across both management pages, moved Delete Host to the far right of the expanded Remote Connections action row, and kept the sidebar fixed while only page content scrolls.
- Applied the native Windows Mica backdrop and replaced page-top operation messages with five-second floating toasts.
- Moved per-user data to `%LOCALAPPDATA%\SSHDeck\data` and refreshed the English/Chinese multi-page README previews.
- Made the NSIS installer language selector and current-user installation mode explicit; fresh setup allows changing the installation directory while in-app upgrades retain it and replace the existing installation in place.

**Fixed**
- One-off SSH commands run on a blocking worker so the interface remains responsive while remote commands execute.
- Prevented stale command results from overwriting newer dialogs and fixed narrow-window Chinese layout clipping.

**Upgrade notice**
- When upgrading directly from beta.4 or earlier, export hosts before updating and import them afterward. The old data directory is not migrated automatically; settings and connection history start fresh.

## 0.3.0-beta.6

**Changed**
- Applied the native Windows Mica backdrop with a translucent app surface while retaining the standard title bar, resizing, and system window controls.
- Replaced page-top operation messages with floating success/error toasts that can be dismissed manually and disappear automatically after five seconds.

## 0.3.0-beta.5

**Fixed**
- Replaced the legacy development-era data path with `%LOCALAPPDATA%\SSHDeck\data`, independent of the source repository, developer name, and installation directory.

**Upgrade notice**
- There is no automatic migration from beta.4 or earlier. Export hosts before updating, then import them after launching beta.5. Settings and connection history start fresh in the new directory.

## 0.3.0-beta.4

**Added**
- Published a Windows install-free portable ZIP beside the installer from the same CI build.

**Changed**
- Moved Delete Host into each Remote Connections host item, keeping host lifecycle actions out of Port Forwarding.
- Refreshed the English and Chinese README preview composites after the final page-action layout changes.

## 0.3.0-beta.3

**Added**
- Dedicated **Remote Connections** page, grouped by host, with historical remote paths and Terminal / VS Code reopen actions.
- Dedicated **Port Forwarding** page, grouped by host, for Local, Remote, and Dynamic forwarding management.
- Automated Windows portable ZIP packaging, published beside the installer from the same CI build.

**Fixed**
- One-off SSH commands now run on a blocking worker instead of the Tauri IPC runtime, so the interface remains responsive while a remote command is running.
- Closing a running command dialog no longer lets its eventual result overwrite a newly opened host command dialog.
- Chinese layouts can shrink and wrap correctly in narrower windows without clipping right-side actions.
- The sidebar now stays fixed while only the right-hand page content scrolls.

**Changed**
- Moved host import/export, New Host, Upload Key, and Delete Host actions to Remote Connections; Port Forwarding now keeps only forwarding actions and adds one-click host disconnect.
- Replaced the outdated README screenshots with four current 1440×900 English/Chinese page previews and refreshed the architecture documentation.
- Split navigation, dialog orchestration, remote dialogs, and SSH execution into focused modules to keep files within the project's modularity limits.

## 0.3.0-beta.2

**Added**
- **Remote Connection**: each host now has a single "Remote Connection" button (and one icon on Home) opening a list of remote paths (from VS Code Remote-SSH history, matched by IP). Open any path in a terminal — SSH'd and `cd`'d into it — or in VS Code, or type a path manually. Enter opens a terminal, Esc closes.
- **Preview / Stable update channels**: pick which release channel the in-app updater follows in **Settings → Software Update**. Update checks and installs now run channel-aware in the backend.

**Changed**
- The per-host terminal split button and the separate "Open in VS Code" dialog are replaced by the unified Remote Connection window.

**Notes**
- Pre-release. The Preview channel starts resolving once a preview build has been published.

## 0.3.1-beta.1

**Added**
- In-app auto-update: **Settings → Software Update** checks GitHub Releases, shows the new version and its notes, and installs a newer signed build in place (then restarts). Powered by `tauri-plugin-updater` + `tauri-plugin-process`; releases are signed in CI and verified against a pinned public key.
- **Automatic updates** toggle in Settings. When on, an update found at startup installs silently; when off, a small "update available" notice appears on the main screen.

**Changed**
- Project renamed to **SSHDeck** (binary `sshdeck.exe`, product name `SSHDeck`).

**Notes**
- Pre-release. Existing settings and hosts are preserved (the app identifier and data directory are unchanged).
- Auto-update requires the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` repository secrets to be set so CI can sign the release and publish `latest.json`.
