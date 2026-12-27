import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {PortIndicator} from './src/portIndicator.js';

export default class ActivePortsExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._indicator = null;
        this._boxSignalId = this._settings.connect('changed::indicator-box', () => {
            this._mountIndicator();
        });

        this._mountIndicator();
    }

    _mountIndicator() {
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }

        const box = this._settings.get_string('indicator-box') || 'right';
        this._indicator = new PortIndicator(this, this._settings);
        Main.panel.addToStatusArea('active-ports-indicator', this._indicator, 0, box);
    }

    disable() {
        if (this._boxSignalId && this._settings) {
            this._settings.disconnect(this._boxSignalId);
            this._boxSignalId = 0;
        }

        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }

        this._settings = null;
    }
}
