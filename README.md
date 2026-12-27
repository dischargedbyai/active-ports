# Active Ports

A lightweight GNOME Shell extension that monitors active user-owned and runtime listening TCP ports directly from the GNOME panel—with live CPU/RAM usage pills, hover tooltips, and quick actions to open, copy, or stop local services.

- **UUID:** `active-ports@unsafezero`
- **Supported GNOME Shell:** 48, 49, 50
- **Author:** [priyanxhu.online](https://www.priyanxhu.online/)

## Features

- **User & Runtime Port Detection:** Automatically lists listening TCP ports owned by your user (e.g., Node.js, Next.js, Vite, Python, Go, Rust, local dev servers) while excluding root/system daemons. Dual-stack IPv4/IPv6 listeners are deduplicated per process.
- **Live CPU & RAM Pills:** Displays color-coded CPU percentage and resident memory (RSS) pills for each process while the dropdown is open, updating in place every 2 seconds.
- **Quick Actions:**
  - Open `http://localhost:<port>` in your default browser
  - Copy the URL to your clipboard
  - Stop the process (`SIGTERM`)
  - Refresh ports or jump straight into Settings from the header
- **Hover Tooltips:** Contextual tooltips on all buttons and on the CPU/RAM pills.
- **System Theme Inheritance:** Reuses GNOME Shell's native panel and popup styles so it adapts automatically to light/dark modes and custom Shell themes, and works seamlessly alongside GNOME's top bar, Dash to Panel, or Dash to Dock.
- **Low Resource Footprint:**
  - Pre-checks `/proc/net/tcp` and `/proc/net/tcp6` in-process (zero subprocess forks) and only runs `ss -tlnpH` when the `LISTEN` socket table changes.
  - Pauses background polling while the screen is locked.
  - Reads per-process CPU/RAM from `/proc/<pid>` and renders menu items lazily only while the dropdown is open.

## Requirements

- GNOME Shell 48, 49, 50
- `ss` (`iproute2`)
- `glib-compile-schemas` and `gnome-extensions` (for building/installing from source)

## Installation

### From Source (Recommended for local installs)

```bash
git clone https://github.com/dischargedbyai/active-ports.git
cd active-ports
make install-bundle
```

Then enable the extension:

```bash
gnome-extensions enable active-ports@unsafezero
```

> **Note on Wayland:** When side-loading a new local bundle via the `gnome-extensions` CLI (or upgrading an already-loaded dev build), log out and log back in once so GNOME Shell loads the updated ES modules. Once installed, toggling the extension on/off and changing settings applies immediately.

### From an `.shell-extension.zip` Bundle

```bash
gnome-extensions install --force active-ports@unsafezero.shell-extension.zip
gnome-extensions enable active-ports@unsafezero
```

## Settings

Open preferences from the gear icon inside the **Active Ports** dropdown, via the **Extensions** app, or by running:

```bash
make prefs
```

Available options:
- **Panel Section:** `Right`, `Center`, or `Left`
- **Hide Indicator When Empty:** Hide the panel badge when no user-owned ports are listening
- **Scan Interval:** Polling frequency in seconds (`1`–`30`, default `3`)
- **Ignored Processes:** Comma-separated list of process names to exclude (defaults include common desktop helpers like `gvfsd`, `pipewire`, `pulseaudio`, `ssh-agent`, etc.)

## Development

```bash
# Build active-ports@unsafezero.shell-extension.zip
make pack

# Test in a nested Wayland GNOME Shell window
make test-nested

# Install & remove
make install-bundle
make uninstall
```

### Project Structure

```text
.
├── metadata.json
├── extension.js
├── prefs.js
├── stylesheet.css
├── Makefile
├── schemas/
│   └── org.gnome.shell.extensions.active-ports.gschema.xml
└── src/
    ├── portMonitor.js     # Async /proc + ss scanner & CPU/RAM reader
    ├── portIndicator.js   # PanelMenu.Button & lazy-rendered dropdown
    └── tooltip.js         # Reusable theme-inheriting hover tooltip
```
