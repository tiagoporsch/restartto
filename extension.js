import * as GnomeSession from "resource:///org/gnome/shell/misc/gnomeSession.js";
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import {gettext as shellGettext} from 'gettext';
import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {findEfibootmgr, getBootEntries} from './efi.js';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');
Gio._promisify(Gio.Subprocess.prototype, 'wait_async');

export default class RestartTo extends Extension {
    async restartTo(id) {
        const proc = Gio.Subprocess.new(
            ['/usr/bin/env', 'pkexec', findEfibootmgr(), '--bootnext', id],
            Gio.SubprocessFlags.NONE
        );
        await proc.wait_async(null);
        if (!proc.get_successful()) {
            throw new Error('Failed to set BootNext');
        }

        try {
            await new GnomeSession.SessionManager().RebootAsync();
        } catch (e) {
            console.warn(e);
            const proc = Gio.Subprocess.new(
                ['/usr/bin/env', 'pkexec', findEfibootmgr(), '--delete-bootnext'],
                Gio.SubprocessFlags.NONE
            );
            await proc.wait_async(null);
        }
    }

    updateMenuEntries() {
        if (this.menuItem == null)
            return;
        const menuItem = this.menuItem;
        const blacklist = this.settings.get_strv('blacklist');
        this.menuItem.menu.removeAll();
        if (!blacklist.includes('UEFI')) {
            this.menuItem.menu.addAction('UEFI', async () => {
                this.proxy.SetRebootToFirmwareSetupRemote(true);
                try {
                    await new GnomeSession.SessionManager().RebootAsync();
                } catch (e) {
                    console.warn(e);
                    this.proxy?.SetRebootToFirmwareSetupRemote(false);
                }
            });
        }
        getBootEntries().then((bootEntries) => {
            // The item may have been replaced in the meantime
            if (this.menuItem !== menuItem)
                return;
            for (const [id, name] of bootEntries.entries()) {
                if (!blacklist.includes(name)) {
                    this.menuItem.menu.addAction(name, () => {
                        this.restartTo(id);
                    });
                }
            }
        }).catch(e => console.warn(e));
    }

    // Look up the shell's own items by label instead of using fixed indices, as
    // other extensions may add items to the same menu
    getMenuPosition(menu) {
        const labels = menu._getMenuItems().map(item => item.label?.text);
        if (this.settings.get_string('menu-position') === 'before-log-out') {
            const logOut = labels.indexOf(shellGettext('Log Out…'));
            return logOut < 0 ? labels.length : logOut;
        }
        const restart = labels.indexOf(shellGettext('Restart…'));
        return restart < 0 ? 2 : restart + 1;
    }

    addMenuItem() {
        const menu = Main.panel.statusArea.quickSettings._system?.quickSettingsItems[0].menu;
        if (!menu)
            return;
        this.menuItem = new PopupMenu.PopupSubMenuMenuItem(_('Restart To...'), false);
        this.updateMenuEntries();
        menu.addMenuItem(this.menuItem, this.getMenuPosition(menu));
    }

    enable() {
        this.settings = this.getSettings();

        const LoginManagerProxy = Gio.DBusProxy.makeProxyWrapper(`<node>
          <interface name="org.freedesktop.login1.Manager">
            <method name="SetRebootToFirmwareSetup">
              <arg type="b" direction="in"/>
            </method>
          </interface>
        </node>`);
        this.proxy = new LoginManagerProxy(
            Gio.DBus.system,
            'org.freedesktop.login1',
            '/org/freedesktop/login1',
        );

        if (!Main.panel.statusArea.quickSettings._system) {
            this.sourceId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                if (!Main.panel.statusArea.quickSettings._system)
                    return GLib.SOURCE_CONTINUE;
                this.addMenuItem();
                return GLib.SOURCE_REMOVE;
            });
        } else {
            this.addMenuItem();
        }

        this.settingsChangedId = this.settings.connect('changed::blacklist', () => {
            this.updateMenuEntries();
        });
        this.positionChangedId = this.settings.connect('changed::menu-position', () => {
            // Recreated rather than moved, to keep the submenu next to its item
            if (this.menuItem == null)
                return;
            this.menuItem.destroy();
            this.addMenuItem();
        });
    }

    disable() {
        this.settings.disconnect(this.settingsChangedId);
        this.settingsChangedId = null;
        this.settings.disconnect(this.positionChangedId);
        this.positionChangedId = null;
        this.settings = null;
        this.proxy = null;
        this.menuItem?.destroy();
        this.menuItem = null;
        if (this.sourceId) {
            GLib.Source.remove(this.sourceId);
            this.sourceId = null;
        }
    }
}
