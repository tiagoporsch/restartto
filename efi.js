import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

export function findEfibootmgr() {
    const path = GLib.find_program_in_path('efibootmgr');
    if (path) {
        return path;
    }
    for (const dir of ['/usr/sbin', '/sbin', '/usr/bin', '/usr/local/sbin']) {
        const candidate = `${dir}/efibootmgr`;
        if (GLib.file_test(candidate, GLib.FileTest.IS_EXECUTABLE)) {
            return candidate;
        }
    }
    throw new Error('efibootmgr not found');
}

export async function getBootEntries() {
    const proc = Gio.Subprocess.new(
        [findEfibootmgr()],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
    );
    const [stdout, stderr] = await proc.communicate_utf8_async(null, null);
    if (!proc.get_successful()) {
        throw new Error('Failed to get boot entries');
    }
    return new Map([...stdout.matchAll(/Boot([0-9]{4})\* ([^\t\r\n]*)/g)].map(m => [m[1], m[2]]));
}
