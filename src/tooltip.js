import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const TOOLTIP_DELAY_MS = 320;

export class TooltipController {
    constructor() {
        this._label = null;
        this._timerId = 0;
        this._currentActor = null;
    }

    /**
     * Attach a hover tooltip to a widget.
     *
     * @param {Clutter.Actor} actor
     * @param {string | (() => string)} textOrGetter
     */
    attach(actor, textOrGetter) {
        actor.reactive = true;
        if ('track_hover' in actor)
            actor.track_hover = true;

        actor.connect('enter-event', () => {
            this._scheduleShow(actor, textOrGetter);
            return Clutter.EVENT_PROPAGATE;
        });

        actor.connect('leave-event', () => {
            if (this._currentActor === actor)
                this.hide();
            return Clutter.EVENT_PROPAGATE;
        });

        actor.connect('button-press-event', () => {
            this.hide();
            return Clutter.EVENT_PROPAGATE;
        });

        actor.connect('destroy', () => {
            if (this._currentActor === actor)
                this.hide();
        });
    }

    _scheduleShow(actor, textOrGetter) {
        this._cancelTimer();
        this._currentActor = actor;

        const delay = this._label?.visible ? 40 : TOOLTIP_DELAY_MS;
        this._timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._timerId = 0;
            if (!actor || actor.is_finalized?.() || !actor.visible)
                return GLib.SOURCE_REMOVE;

            const text = typeof textOrGetter === 'function' ? textOrGetter() : textOrGetter;
            if (text)
                this._show(actor, text);

            return GLib.SOURCE_REMOVE;
        });
    }

    _show(actor, text) {
        if (!this._label) {
            this._label = new St.Label({
                style_class: 'popup-menu-content active-ports-tooltip',
                reactive: false,
                opacity: 0,
            });
            Main.layoutManager.uiGroup.add_child(this._label);
        }

        this._label.text = text;
        this._label.show();
        Main.layoutManager.uiGroup.set_child_above_sibling(this._label, null);

        const [ax, ay] = actor.get_transformed_position();
        const [aw, ah] = actor.get_transformed_size();
        const [, lw] = this._label.get_preferred_width(-1);
        const [, lh] = this._label.get_preferred_height(-1);

        const monitor = Main.layoutManager.findMonitorForActor(actor) ?? Main.layoutManager.primaryMonitor;
        let x = Math.round(ax + aw / 2 - lw / 2);
        let y = Math.round(ay - lh - 6);

        if (monitor) {
            const minX = monitor.x + 6;
            const maxX = Math.max(minX, monitor.x + monitor.width - lw - 6);
            x = Math.min(Math.max(x, minX), maxX);

            if (y < monitor.y + 6)
                y = Math.round(ay + ah + 6);
        }

        this._label.set_position(x, y);
        this._label.remove_all_transitions();
        this._label.ease({
            opacity: 255,
            duration: 100,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    _cancelTimer() {
        if (this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = 0;
        }
    }

    hide() {
        this._cancelTimer();
        this._currentActor = null;

        if (this._label) {
            this._label.remove_all_transitions();
            this._label.opacity = 0;
            this._label.hide();
        }
    }

    destroy() {
        this._cancelTimer();
        this._currentActor = null;

        if (this._label) {
            const label = this._label;
            this._label = null;
            label.destroy();
        }
    }
}
