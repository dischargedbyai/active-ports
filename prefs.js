import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class ActivePortsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;
        window.set_default_size(520, 440);

        const page = new Adw.PreferencesPage({
            title: 'Active Ports',
            icon_name: 'network-server-symbolic',
        });
        window.add(page);

        const panelGroup = new Adw.PreferencesGroup({
            title: 'Panel Placement',
            description: 'Choose where the Active Ports indicator appears on your GNOME panel.',
        });
        page.add(panelGroup);

        const boxModel = Gtk.StringList.new(['Right', 'Center', 'Left']);
        const boxValues = ['right', 'center', 'left'];
        const boxRow = new Adw.ComboRow({
            title: 'Panel Section',
            subtitle: 'Works alongside GNOME’s top bar, Dash to Panel, or Dash to Dock',
            model: boxModel,
        });
        const currentBox = settings.get_string('indicator-box');
        boxRow.selected = Math.max(0, boxValues.indexOf(currentBox));
        boxRow.connect('notify::selected', () => {
            const val = boxValues[boxRow.selected] ?? 'right';
            settings.set_string('indicator-box', val);
        });
        panelGroup.add(boxRow);

        const hideEmptyRow = new Adw.SwitchRow({
            title: 'Hide Indicator When Empty',
            subtitle: 'Hide the indicator when no user-owned listening TCP ports are active',
        });
        settings.bind('port-hide-when-empty', hideEmptyRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        panelGroup.add(hideEmptyRow);

        const monitorGroup = new Adw.PreferencesGroup({
            title: 'Port Scanner',
            description: 'Displays listening TCP ports owned by your user (root/system daemons are automatically excluded).',
        });
        page.add(monitorGroup);

        const pollRow = new Adw.SpinRow({
            title: 'Scan Interval (seconds)',
            subtitle: 'How often to check for listening socket changes',
            adjustment: new Gtk.Adjustment({
                lower: 1,
                upper: 30,
                step_increment: 1,
                value: settings.get_int('port-poll-interval'),
            }),
        });
        settings.bind('port-poll-interval', pollRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        monitorGroup.add(pollRow);

        const ignoredRow = new Adw.EntryRow({
            title: 'Ignored Processes (comma-separated)',
            text: settings.get_strv('port-ignored-processes').join(', '),
            show_apply_button: true,
        });
        ignoredRow.connect('apply', () => {
            const list = ignoredRow.text
                .split(',')
                .map(s => s.trim())
                .filter(Boolean);
            settings.set_strv('port-ignored-processes', list);
        });
        monitorGroup.add(ignoredRow);
    }
}
