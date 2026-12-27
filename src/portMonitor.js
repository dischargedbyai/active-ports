import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const LINUX_CLK_TCK = 100;

/**
 * Parse total CPU ticks (utime + stime) from `/proc/<pid>/stat`.
 * Handles process names containing spaces or parentheses.
 *
 * @param {string} statText
 * @returns {number | null}
 */
export function parseProcStat(statText) {
    if (!statText)
        return null;

    const closeParen = statText.lastIndexOf(')');
    if (closeParen === -1)
        return null;

    const rest = statText.slice(closeParen + 1).trim().split(/\s+/);
    // After ')': index 0 is state (field 3), index 11 is utime (field 14), index 12 is stime (field 15)
    if (rest.length < 13)
        return null;

    const utime = Number.parseInt(rest[11], 10);
    const stime = Number.parseInt(rest[12], 10);
    if (!Number.isFinite(utime) || !Number.isFinite(stime))
        return null;

    return utime + stime;
}

/**
 * Parse resident memory (VmRSS) in KiB from `/proc/<pid>/status`.
 *
 * @param {string} statusText
 * @returns {number | null}
 */
export function parseVmRssKb(statusText) {
    if (!statusText)
        return null;

    const match = statusText.match(/^VmRSS:\s+(\d+)\s+kB/m);
    if (!match)
        return null;

    const kb = Number.parseInt(match[1], 10);
    return Number.isFinite(kb) ? kb : null;
}

/**
 * Compute instantaneous CPU percentage from two `/proc/<pid>/stat` tick samples.
 *
 * @param {number} prevTicks
 * @param {number} currTicks
 * @param {number} elapsedSec
 * @returns {number}
 */
export function computeCpuPercent(prevTicks, currTicks, elapsedSec) {
    if (elapsedSec <= 0 || currTicks < prevTicks)
        return 0;

    const deltaTicks = currTicks - prevTicks;
    return (deltaTicks / LINUX_CLK_TCK / elapsedSec) * 100;
}

/**
 * Format memory in KiB as a compact human-readable string.
 *
 * @param {number | null} kb
 * @returns {string}
 */
export function formatMemoryKb(kb) {
    if (kb === null || !Number.isFinite(kb))
        return '—';

    if (kb < 1024)
        return `${kb} KB`;

    const mb = kb / 1024;
    if (mb < 1024)
        return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;

    return `${(mb / 1024).toFixed(2)} GB`;
}

/**
 * Normalize a raw host string extracted from `ss` local address output.
 * Strips IPv6 brackets and interface suffixes (e.g. `127.0.0.1%lo`).
 */
function normalizeHost(rawHost) {
    let host = rawHost.trim();
    if (host.startsWith('[') && host.endsWith(']'))
        host = host.slice(1, -1);

    const pctIdx = host.indexOf('%');
    if (pctIdx !== -1)
        host = host.slice(0, pctIdx);

    return host;
}

/**
 * Build a clickable HTTP URL for a listening host/port pair.
 */
function buildUrl(host, port) {
    const isWildcardOrLoopback =
        host === '*' ||
        host === '0.0.0.0' ||
        host === '::' ||
        host === '127.0.0.1' ||
        host === '::1';

    if (isWildcardOrLoopback)
        return `http://localhost:${port}`;

    if (host.includes(':'))
        return `http://[${host}]:${port}`;

    return `http://${host}:${port}`;
}

/**
 * Extract a compact fingerprint of all TCP LISTEN sockets (state 0A) from
 * `/proc/net/tcp` and `/proc/net/tcp6` contents.
 *
 * Used to detect socket table changes in-process without forking `ss`.
 *
 * @param {string} tcp4
 * @param {string} tcp6
 * @returns {string}
 */
export function extractListeningFingerprint(tcp4, tcp6) {
    const entries = [];

    for (const [prefix, content] of [['4', tcp4], ['6', tcp6]]) {
        if (!content)
            continue;

        const lines = content.split('\n');
        for (let i = 1; i < lines.length; i++) {
            const rawLine = lines[i];
            if (!rawLine.includes(' 0A '))
                continue;

            const line = rawLine.trim();
            const parts = line.split(/\s+/);
            // Columns: sl local_address rem_address st ... uid timeout inode
            if (parts.length < 10 || parts[3] !== '0A')
                continue;

            entries.push(`${prefix}:${parts[1]}:${parts[9]}`);
        }
    }

    entries.sort();
    return entries.join('|');
}

/**
 * Parse `ss -tlnpH` output into a deduplicated, sorted list of user-owned
 * listening TCP ports.
 *
 * Non-root users only receive `users:(("name",pid=...,fd=...))` metadata for
 * sockets owned by their own UID, which naturally filters out root/system
 * services without needing elevated privileges.
 *
 * @param {string} stdout
 * @param {string[]} [ignoredProcesses]
 * @returns {Array<{port: number, pid: number, process: string, addresses: string[], url: string}>}
 */
export function parseSsOutput(stdout, ignoredProcesses = []) {
    if (!stdout)
        return [];

    const ignored = new Set(
        ignoredProcesses
            .map(name => name.trim().toLowerCase())
            .filter(Boolean)
    );

    const byKey = new Map();

    for (const rawLine of stdout.split('\n')) {
        const line = rawLine.trim();
        if (!line)
            continue;

        const cols = line.match(/^(\S+)\s+\S+\s+\S+\s+(\S+)\s+(\S+)(?:\s+(.*))?$/);
        if (!cols)
            continue;

        const [, state, localAddrPort, , processInfo] = cols;
        if (state !== 'LISTEN' || !processInfo)
            continue;

        const procMatch = processInfo.match(/\("([^"]+)",pid=(\d+)/);
        if (!procMatch)
            continue;

        const processName = procMatch[1];
        const pid = Number.parseInt(procMatch[2], 10);
        if (!Number.isInteger(pid) || pid <= 0)
            continue;

        if (ignored.has(processName.toLowerCase()))
            continue;

        const lastColon = localAddrPort.lastIndexOf(':');
        if (lastColon === -1)
            continue;

        const port = Number.parseInt(localAddrPort.slice(lastColon + 1), 10);
        if (!Number.isInteger(port) || port <= 0 || port > 65535)
            continue;

        const host = normalizeHost(localAddrPort.slice(0, lastColon));
        const key = `${port}:${pid}`;

        if (byKey.has(key)) {
            const existing = byKey.get(key);
            if (!existing.addresses.includes(host))
                existing.addresses.push(host);
        } else {
            byKey.set(key, {
                port,
                pid,
                process: processName,
                addresses: [host],
                url: buildUrl(host, port),
            });
        }
    }

    return Array.from(byKey.values()).sort((a, b) => {
        if (a.port !== b.port)
            return a.port - b.port;
        return a.pid - b.pid;
    });
}

function buildPortsSignature(ports) {
    let out = '';
    for (let i = 0; i < ports.length; i++) {
        const p = ports[i];
        out += `${p.port}:${p.pid}:${p.process}:${p.addresses.join(',')}|`;
    }
    return out;
}

function readFileUtf8Async(path, cancellable, decoder) {
    return new Promise(resolve => {
        const file = Gio.File.new_for_path(path);
        file.load_contents_async(cancellable, (f, res) => {
            try {
                const [ok, bytes] = f.load_contents_finish(res);
                resolve(ok ? decoder.decode(bytes) : '');
            } catch (_e) {
                resolve(null);
            }
        });
    });
}

export class PortMonitor {
    constructor(settings, onUpdate) {
        this._settings = settings;
        this._onUpdate = onUpdate;
        this._decoder = new TextDecoder('utf-8');
        this._destroyed = false;
        this._timerId = 0;
        this._followupTimerId = 0;
        this._cancellable = null;
        this._scanning = false;
        this._lastProcFingerprint = null;
        this._lastRawStdout = null;
        this._lastSignature = null;
        this._ports = [];
        this._cpuSamples = new Map();
        this._statsCancellable = null;

        this._settingsSignalIds = [
            this._settings.connect('changed::port-poll-interval', () => this._restartTimer()),
            this._settings.connect('changed::port-ignored-processes', () => this.refresh(true, true)),
        ];
    }

    get ports() {
        return this._ports;
    }

    start() {
        this._restartTimer();
        this.refresh(true, true);
    }

    _restartTimer() {
        if (this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = 0;
        }

        const interval = Math.max(1, this._settings.get_int('port-poll-interval'));
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, interval, () => {
            this.refresh(false);
            return GLib.SOURCE_CONTINUE;
        });
    }

    async refresh(forceScan = false, forceNotify = false) {
        if (this._destroyed || this._scanning)
            return;

        this._scanning = true;
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;

        try {
            // Fast zero-fork check via /proc/net/tcp* before spawning `ss`
            if (!forceScan && !forceNotify) {
                const [tcp4, tcp6] = await Promise.all([
                    readFileUtf8Async('/proc/net/tcp', cancellable, this._decoder),
                    readFileUtf8Async('/proc/net/tcp6', cancellable, this._decoder),
                ]);

                if (this._destroyed || cancellable.is_cancelled()) {
                    this._scanning = false;
                    return;
                }

                if (tcp4 !== null || tcp6 !== null) {
                    const fingerprint = extractListeningFingerprint(tcp4 ?? '', tcp6 ?? '');
                    if (fingerprint === this._lastProcFingerprint) {
                        this._scanning = false;
                        return;
                    }
                    this._lastProcFingerprint = fingerprint;
                }
            } else {
                // Invalidate fingerprint so next periodic scan stays in sync
                this._lastProcFingerprint = null;
            }

            this._spawnSsScan(cancellable, forceNotify);
        } catch (e) {
            this._scanning = false;
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.warn(`[Active Ports] Port scan failed: ${e.message}`);
        }
    }

    _spawnSsScan(cancellable, forceNotify) {
        try {
            const proc = Gio.Subprocess.new(
                ['ss', '-tlnpH'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE
            );

            proc.communicate_utf8_async(null, cancellable, (subproc, res) => {
                this._scanning = false;
                if (this._destroyed)
                    return;

                try {
                    const [, stdout] = subproc.communicate_utf8_finish(res);
                    const raw = stdout ?? '';

                    if (!forceNotify && raw === this._lastRawStdout)
                        return;
                    this._lastRawStdout = raw;

                    const ignored = this._settings.get_strv('port-ignored-processes');
                    const parsed = parseSsOutput(raw, ignored);
                    const signature = buildPortsSignature(parsed);

                    if (forceNotify || signature !== this._lastSignature) {
                        this._lastSignature = signature;
                        this._ports = parsed;
                        this._onUpdate(parsed);
                    }
                } catch (e) {
                    if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`[Active Ports] Port scan failed: ${e.message}`);
                }
            });
        } catch (e) {
            this._scanning = false;
            console.warn(`[Active Ports] Unable to spawn ss: ${e.message}`);
        }
    }

    /**
     * Read live CPU % and resident memory (KiB) for the given PIDs directly from
     * `/proc/<pid>/stat` and `/proc/<pid>/status` without spawning subprocesses.
     *
     * @param {number[]} pids
     * @returns {Promise<Map<number, {cpuPercent: number | null, memKb: number | null}>>}
     */
    async fetchProcessStats(pids) {
        if (this._statsCancellable)
            this._statsCancellable.cancel();

        const cancellable = new Gio.Cancellable();
        this._statsCancellable = cancellable;

        const uniquePids = [...new Set(pids.filter(p => Number.isInteger(p) && p > 0))];
        const nowUs = GLib.get_monotonic_time();
        const result = new Map();

        await Promise.all(uniquePids.map(async pid => {
            const [statText, statusText] = await Promise.all([
                readFileUtf8Async(`/proc/${pid}/stat`, cancellable, this._decoder),
                readFileUtf8Async(`/proc/${pid}/status`, cancellable, this._decoder),
            ]);

            if (this._destroyed || cancellable.is_cancelled())
                return;

            const ticks = parseProcStat(statText);
            const memKb = parseVmRssKb(statusText);
            let cpuPercent = null;

            if (ticks !== null) {
                const prev = this._cpuSamples.get(pid);
                if (prev && nowUs > prev.timeUs) {
                    const elapsedSec = (nowUs - prev.timeUs) / 1_000_000;
                    cpuPercent = computeCpuPercent(prev.ticks, ticks, elapsedSec);
                }
                this._cpuSamples.set(pid, {ticks, timeUs: nowUs});
            }

            result.set(pid, {cpuPercent, memKb});
        }));

        // Prune stale PIDs from sample cache
        const activeSet = new Set(uniquePids);
        for (const cachedPid of this._cpuSamples.keys()) {
            if (!activeSet.has(cachedPid))
                this._cpuSamples.delete(cachedPid);
        }

        return result;
    }

    clearStatSamples() {
        if (this._statsCancellable) {
            this._statsCancellable.cancel();
            this._statsCancellable = null;
        }
        this._cpuSamples.clear();
    }

    stopProcess(pid) {
        if (!Number.isInteger(pid) || pid <= 0)
            return;

        try {
            const proc = Gio.Subprocess.new(
                ['kill', '-TERM', String(pid)],
                Gio.SubprocessFlags.STDERR_SILENCE
            );
            proc.wait_check_async(null, null);
        } catch (e) {
            console.warn(`[Active Ports] Failed to stop PID ${pid}: ${e.message}`);
            return;
        }

        if (this._followupTimerId) {
            GLib.Source.remove(this._followupTimerId);
            this._followupTimerId = 0;
        }

        this._followupTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
            this._followupTimerId = 0;
            this.refresh(true, false);
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        this._destroyed = true;
        this.clearStatSamples();

        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }

        if (this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = 0;
        }

        if (this._followupTimerId) {
            GLib.Source.remove(this._followupTimerId);
            this._followupTimerId = 0;
        }

        for (const id of this._settingsSignalIds)
            this._settings.disconnect(id);
        this._settingsSignalIds = [];
    }
}
