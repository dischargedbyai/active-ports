import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {PortMonitor, formatMemoryKb} from './portMonitor.js';
import {TooltipController} from './tooltip.js';

const STATS_INITIAL_DELTA_MS = 500;
const STATS_POLL_INTERVAL_SEC = 2;

export const PortIndicator = GObject.registerClass(
class PortIndicator extends PanelMenu.Button {
    _init(extension, settings) {
        super._init(0.5, 'Active Ports', false);

        this._extension = extension;
        this._settings = settings;
        this._tooltip = new TooltipController();
        this._feedbackTimers = new Set();
        this._latestPorts = [];
        this._rowMetaEntries = [];
        this._lastStats = new Map();
        this._statsInitialTimerId = 0;
        this._statsPollTimerId = 0;
        this._menuDirty = true;

        const box = new St.BoxLayout({
            style_class: 'active-ports-box',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._icon = new St.Icon({
            icon_name: 'network-server-symbolic',
            style_class: 'system-status-icon',
        });

        this._countLabel = new St.Label({
            text: '0',
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'active-ports-count active-ports-count-empty',
        });

        box.add_child(this._icon);
        box.add_child(this._countLabel);
        this.add_child(box);

        this._buildMenuHeader();

        this._portsSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._portsSection);

        this._monitor = new PortMonitor(
            this._settings,
            ports => this._onPortsUpdated(ports)
        );

        this._menuOpenSignalId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen) {
                if (this._menuDirty)
                    this._rebuildMenuItems();
                this._monitor.refresh(true, false);
                this._startStatsPolling();
            } else {
                this._tooltip.hide();
                this._stopStatsPolling();
            }
        });

        this._hideEmptySignalId = this._settings.connect('changed::port-hide-when-empty', () => {
            this._updateVisibility(this._latestPorts.length);
        });

        this._monitor.start();
    }

    _buildMenuHeader() {
        const headerItem = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
        });

        const headerBox = new St.BoxLayout({
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._headerLabel = new St.Label({
            text: 'Active Ports (0)',
            style_class: 'active-ports-header',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const headerActions = new St.BoxLayout({
            style_class: 'active-ports-header-actions',
            y_align: Clutter.ActorAlign.CENTER,
        });

        const refreshBtn = new St.Button({
            style_class: 'active-ports-action-btn',
            accessible_name: 'Refresh active ports',
            child: new St.Icon({
                icon_name: 'view-refresh-symbolic',
                icon_size: 16,
            }),
        });
        refreshBtn.connect('clicked', () => {
            this._monitor.refresh(true, false);
            this._refreshProcessStats();
        });
        this._tooltip.attach(refreshBtn, 'Refresh active ports');

        const prefsBtn = new St.Button({
            style_class: 'active-ports-action-btn',
            accessible_name: 'Active Ports settings',
            child: new St.Icon({
                icon_name: 'preferences-system-symbolic',
                icon_size: 16,
            }),
        });
        prefsBtn.connect('clicked', () => {
            this.menu.close();
            this._extension?.openPreferences();
        });
        this._tooltip.attach(prefsBtn, 'Active Ports settings');

        headerActions.add_child(refreshBtn);
        headerActions.add_child(prefsBtn);

        headerBox.add_child(this._headerLabel);
        headerBox.add_child(headerActions);
        headerItem.add_child(headerBox);

        this.menu.addMenuItem(headerItem);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    refreshPorts() {
        if (this._monitor)
            this._monitor.refresh(true, false);
    }

    _updateVisibility(count) {
        const hideWhenEmpty = this._settings.get_boolean('port-hide-when-empty');
        this.visible = !(hideWhenEmpty && count === 0);
    }

    _onPortsUpdated(ports) {
        this._latestPorts = ports;
        const count = ports.length;

        this._countLabel.text = String(count);
        if (count === 0)
            this._countLabel.add_style_class_name('active-ports-count-empty');
        else
            this._countLabel.remove_style_class_name('active-ports-count-empty');

        this._headerLabel.text = `Active Ports (${count})`;
        this._updateVisibility(count);

        this._menuDirty = true;
        if (this.menu.isOpen)
            this._rebuildMenuItems();
    }

    _startStatsPolling() {
        this._stopStatsPolling();
        this._refreshProcessStats();

        this._statsInitialTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, STATS_INITIAL_DELTA_MS, () => {
            this._statsInitialTimerId = 0;
            if (this.menu.isOpen)
                this._refreshProcessStats();
            return GLib.SOURCE_REMOVE;
        });

        this._statsPollTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, STATS_POLL_INTERVAL_SEC, () => {
            if (!this.menu.isOpen) {
                this._statsPollTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._refreshProcessStats();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopStatsPolling() {
        if (this._statsInitialTimerId) {
            GLib.Source.remove(this._statsInitialTimerId);
            this._statsInitialTimerId = 0;
        }
        if (this._statsPollTimerId) {
            GLib.Source.remove(this._statsPollTimerId);
            this._statsPollTimerId = 0;
        }
        this._lastStats.clear();
        this._monitor?.clearStatSamples();
    }

    async _refreshProcessStats() {
        if (!this._monitor || this._latestPorts.length === 0)
            return;

        const pids = this._latestPorts.map(p => p.pid);
        const stats = await this._monitor.fetchProcessStats(pids);
        if (!this.menu.isOpen)
            return;

        this._lastStats = stats;
        for (const item of this._rowMetaEntries)
            this._applyStatPills(item);
    }

    _applyStatPills(item) {
        const stat = this._lastStats.get(item.pid);

        if (item.cpuPill && !item.cpuPill.is_finalized?.()) {
            if (stat && stat.cpuPercent !== null) {
                const cpu = stat.cpuPercent;
                item.cpuPill.text = `${cpu.toFixed(1)}%`;
                const levelClass = cpu >= 60
                    ? 'active-ports-cpu-high'
                    : cpu >= 20
                        ? 'active-ports-cpu-med'
                        : 'active-ports-cpu-low';
                item.cpuPill.style_class = `active-ports-pill ${levelClass}`;
                item.cpuPill.visible = true;
            } else {
                item.cpuPill.visible = false;
            }
        }

        if (item.ramPill && !item.ramPill.is_finalized?.()) {
            if (stat && stat.memKb !== null) {
                const kb = stat.memKb;
                item.ramPill.text = formatMemoryKb(kb);
                const levelClass = kb >= 1024 * 1024
                    ? 'active-ports-ram-high'
                    : kb >= 256 * 1024
                        ? 'active-ports-ram-med'
                        : 'active-ports-ram-low';
                item.ramPill.style_class = `active-ports-pill ${levelClass}`;
                item.ramPill.visible = true;
            } else {
                item.ramPill.visible = false;
            }
        }
    }

    _rebuildMenuItems() {
        this._menuDirty = false;
        this._rowMetaEntries = [];
        this._portsSection.removeAll();

        const ports = this._latestPorts;
        if (ports.length === 0) {
            const emptyItem = new PopupMenu.PopupBaseMenuItem({
                reactive: false,
                can_focus: false,
            });
            emptyItem.add_child(new St.Label({
                text: 'No user-owned listening ports',
                style_class: 'active-ports-empty',
            }));
            this._portsSection.addMenuItem(emptyItem);
            return;
        }

        for (const entry of ports)
            this._portsSection.addMenuItem(this._createPortRow(entry));
    }

    _createPortRow(entry) {
        const item = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
        });

        const row = new St.BoxLayout({
            style_class: 'active-ports-row',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const infoBox = new St.BoxLayout({
            style_class: 'active-ports-info',
            x_expand: true,
        });
        infoBox.layout_manager.orientation = Clutter.Orientation.VERTICAL;

        const titleRow = new St.BoxLayout({
            style_class: 'active-ports-title-row',
            y_align: Clutter.ActorAlign.CENTER,
        });

        titleRow.add_child(new St.Label({
            text: `:${entry.port}`,
            style_class: 'active-ports-badge',
            y_align: Clutter.ActorAlign.CENTER,
        }));

        titleRow.add_child(new St.Label({
            text: entry.process,
            style_class: 'active-ports-process',
            y_align: Clutter.ActorAlign.CENTER,
        }));

        const addrText = entry.addresses.join(', ');
        const metaRow = new St.BoxLayout({
            style_class: 'active-ports-meta-row',
            y_align: Clutter.ActorAlign.CENTER,
        });

        const metaLabel = new St.Label({
            text: `PID ${entry.pid} · ${addrText}`,
            style_class: 'active-ports-meta',
            y_align: Clutter.ActorAlign.CENTER,
        });

        const cpuPill = new St.Label({
            text: '',
            style_class: 'active-ports-pill active-ports-cpu-low',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._tooltip.attach(cpuPill, () => {
            const stat = this._lastStats.get(entry.pid);
            return stat && stat.cpuPercent !== null
                ? `CPU usage: ${stat.cpuPercent.toFixed(1)}%`
                : 'CPU usage';
        });

        const ramPill = new St.Label({
            text: '',
            style_class: 'active-ports-pill active-ports-ram-low',
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._tooltip.attach(ramPill, () => {
            const stat = this._lastStats.get(entry.pid);
            return stat && stat.memKb !== null
                ? `RAM usage: ${formatMemoryKb(stat.memKb)}`
                : 'RAM usage';
        });

        metaRow.add_child(metaLabel);
        metaRow.add_child(cpuPill);
        metaRow.add_child(ramPill);

        const rowEntry = {pid: entry.pid, cpuPill, ramPill};
        this._rowMetaEntries.push(rowEntry);
        this._applyStatPills(rowEntry);

        infoBox.add_child(titleRow);
        infoBox.add_child(metaRow);

        const actionsBox = new St.BoxLayout({
            style_class: 'active-ports-actions',
            y_align: Clutter.ActorAlign.CENTER,
        });

        const openBtn = new St.Button({
            style_class: 'active-ports-action-btn',
            accessible_name: `Open ${entry.url} in browser`,
            child: new St.Icon({
                icon_name: 'web-browser-symbolic',
                icon_size: 15,
            }),
        });
        openBtn.connect('clicked', () => {
            try {
                Gio.AppInfo.launch_default_for_uri(entry.url, null);
                this.menu.close();
            } catch (e) {
                console.warn(`[Active Ports] Failed to open ${entry.url}: ${e.message}`);
            }
        });
        this._tooltip.attach(openBtn, `Open ${entry.url} in browser`);

        const copyIcon = new St.Icon({
            icon_name: 'edit-copy-symbolic',
            icon_size: 15,
        });
        const copyBtn = new St.Button({
            style_class: 'active-ports-action-btn',
            accessible_name: `Copy ${entry.url}`,
            child: copyIcon,
        });
        copyBtn.connect('clicked', () => {
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, entry.url);
            copyIcon.icon_name = 'object-select-symbolic';
            const timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                this._feedbackTimers.delete(timerId);
                if (copyIcon && !copyIcon.is_finalized?.())
                    copyIcon.icon_name = 'edit-copy-symbolic';
                return GLib.SOURCE_REMOVE;
            });
            this._feedbackTimers.add(timerId);
        });
        this._tooltip.attach(copyBtn, `Copy ${entry.url}`);

        const stopBtn = new St.Button({
            style_class: 'active-ports-action-btn',
            accessible_name: `Stop ${entry.process} (PID ${entry.pid})`,
            child: new St.Icon({
                icon_name: 'process-stop-symbolic',
                icon_size: 15,
            }),
        });
        stopBtn.connect('clicked', () => {
            this._monitor.stopProcess(entry.pid);
        });
        this._tooltip.attach(stopBtn, `Stop ${entry.process} (PID ${entry.pid})`);

        actionsBox.add_child(openBtn);
        actionsBox.add_child(copyBtn);
        actionsBox.add_child(stopBtn);

        row.add_child(infoBox);
        row.add_child(actionsBox);
        item.add_child(row);

        return item;
    }

    destroy() {
        this._stopStatsPolling();

        if (this._tooltip) {
            this._tooltip.destroy();
            this._tooltip = null;
        }

        for (const timerId of this._feedbackTimers)
            GLib.Source.remove(timerId);
        this._feedbackTimers.clear();

        if (this._menuOpenSignalId) {
            this.menu.disconnect(this._menuOpenSignalId);
            this._menuOpenSignalId = 0;
        }

        if (this._hideEmptySignalId && this._settings) {
            this._settings.disconnect(this._hideEmptySignalId);
            this._hideEmptySignalId = 0;
        }

        if (this._monitor) {
            this._monitor.destroy();
            this._monitor = null;
        }

        this._rowMetaEntries = [];
        this._latestPorts = [];
        this._lastStats.clear();
        this._extension = null;
        this._settings = null;

        super.destroy();
    }
});
