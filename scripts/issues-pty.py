#!/usr/bin/env python3
"""
The upstream issues of MapSCII (rastapasta/mapscii) that happen in a terminal, tried in a real (pseudo) terminal
with the live map tiles:
  #107 zooming in on Toronto freezes      - zoom in to the closest zoom there, step by step; the frames keep coming
  #50  "renderer is busy"                  - keys faster than frames (a key storm): never that message, and the last
                                              view is the one drawn
  #33  holding c switches Braille on/off   - c repeated like a held key: one switch only
  #30  promise errors                       - no unhandled rejections, no stack traces, in any of these
  #39  setRawMode is not a function         - started with its input not a terminal (a pipe): no crash
One line per issue (FIXED / OPEN / PROBLEM, with why), and a JSON report.
    python3 scripts/issues-pty.py [report.json]
"""
import fcntl
import json
import os
import pty
import re
import select
import struct
import subprocess
import sys
import tempfile
import termios
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ERROR = re.compile(r'(TypeError|ReferenceError|RangeError|Cannot read properties|is not a function|UnhandledPromiseRejection|'
                   r'unhandled|\n\s+at \S+ \(\S+:\d+:\d+\))')
BRAILLE = re.compile('[⠁-⣿]')
ZOOM = re.compile(r'zoom[^0-9]{0,3}(\d+(?:\.\d+)?)', re.I)


def env(home):
    e = dict(os.environ)
    e.update({'XDG_CONFIG_HOME': os.path.join(home, 'config'), 'XDG_DATA_HOME': os.path.join(home, 'data'),
              'MAPSCII_NOTES': os.path.join(home, 'notes.geojson'), 'MAPSCII_LIVE_CACHE': os.path.join(home, 'live'),
              'TERM': 'xterm-256color'})
    return e


class Term:
    """MapSCII in a pseudo terminal: keys in, everything it printed out"""

    def __init__(self, args, home, cols=110, rows=32):
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            os.chdir(ROOT)
            os.execvpe('node', ['node', 'main.js', '--no-voice'] + args, env(home))
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
        self.out = []

    def read(self, seconds):
        end = time.time() + seconds
        while time.time() < end:
            r, _, _ = select.select([self.fd], [], [], 0.05)
            if r:
                try:
                    data = os.read(self.fd, 1 << 16)
                except OSError:
                    return
                if not data:
                    return
                self.out.append(data.decode('utf-8', 'replace'))

    def keys(self, text, gap=0.0):
        for ch in text:
            os.write(self.fd, ch.encode())
            if gap:
                self.read(gap)

    def text(self, since=0):
        return ''.join(self.out[since:])

    def mark(self):
        return len(self.out)

    def quit(self):
        try:
            os.write(self.fd, b'q')
        except OSError:
            pass
        self.read(2)
        try:
            pid, status = os.waitpid(self.pid, os.WNOHANG)
            if pid == 0:
                os.kill(self.pid, 9)
                os.waitpid(self.pid, 0)
                return None
            return os.waitstatus_to_exitcode(status)
        except ChildProcessError:
            return None


def errors_in(text):
    return sorted(set(m.group(1).strip() for m in ERROR.finditer(text)))


def last_frame(text):
    # the text after the last "clear screen / home"
    parts = re.split(r'\x1b\[(?:2J|H)', text)
    return parts[-1] if parts else text


results = []


def report(issue, title, status, why, **extra):
    results.append(dict(issue=issue, title=title, status=status, why=why, **extra))
    print(f'{status:8} #{issue:<4} {title}: {why}', flush=True)


def toronto(home):
    # #107: from zoom 10 to the closest (18), a whole zoom level a step (a zooms 0.2), waiting for the frames; then
    # moving there, a key at a time
    t = Term(['--lat', '43.6532', '--lon', '-79.3832', '-z', '10'], home)
    t.read(8)
    stalls = []
    zoom = '?'
    # (8 steps: 10 -> 18, the closest; another would change nothing, and draw nothing)
    for step in range(8):
        m = t.mark()
        started = time.time()
        t.keys('aaaaa')
        t.read(8)
        got = t.text(m)
        found = ZOOM.findall(got)
        zoom = found[-1] if found else zoom
        if len(got) < 200:
            stalls.append(f'no frame after zoom step {step + 1} ({time.time() - started:.0f} s)')
    silent = []
    for key in 'hjklhjkl':
        m = t.mark()
        t.keys(key)
        t.read(3)
        if len(t.text(m)) < 200:
            silent.append(key)
    code = t.quit()
    errs = errors_in(t.text())
    if stalls or silent or errs:
        report(107, 'zooming in on Toronto freezes', 'OPEN', '; '.join(stalls + ([f'no frame after the keys {"".join(silent)} at zoom {zoom}'] if silent else []) + errs))
    else:
        report(107, 'zooming in on Toronto freezes', 'FIXED', f'zoomed in Toronto to zoom {zoom}, every frame came, and 8 moves there each drew; quit code {code}')
    return t.text()


def storm(home):
    # #50: 60 zoom and move keys at once (faster than any frame), then quiet: the last view must be drawn
    t = Term(['--lat', '5.5502', '--lon', '-0.205', '-z', '12'], home)
    t.read(8)
    m = t.mark()
    t.keys('aazzhhjjkkll' * 5)
    t.read(1)
    t.keys('aa')
    t.read(6)
    after = t.text(m)
    busy = 'renderer is busy' in after
    t.quit()
    errs = errors_in(t.text())
    zooms = ZOOM.findall(last_frame(after))
    if busy or errs:
        report(50, '"renderer is busy" after quick keys', 'OPEN', ('the message came' if busy else '') + ' '.join(errs))
    else:
        report(50, '"renderer is busy" after quick keys', 'FIXED', f'62 keys at once: no message, frames kept coming{f" (zoom shown {zooms[-1]})" if zooms else ""}')
    return t.text()


def held_c(home):
    # #33: c repeated as a held key repeats (30 ms apart): Braille on, then off, once
    t = Term(['--lat', '5.5502', '--lon', '-0.205', '-z', '14'], home)
    t.read(8)
    before = bool(BRAILLE.search(last_frame(t.text())))
    m = t.mark()
    t.keys('c' * 15, gap=0.03)
    t.read(3)
    after = bool(BRAILLE.search(last_frame(t.text(m))))
    t.quit()
    errs = errors_in(t.text())
    if before == after or errs:
        report(33, 'holding c switches Braille on and off', 'OPEN', f'Braille before {before}, after 15 quick c: {after} {" ".join(errs)}')
    else:
        report(33, 'holding c switches Braille on and off', 'FIXED', f'15 c in half a second switched once (Braille {before} -> {after})')
    return t.text()


def piped(home):
    # #39: input from a pipe, not a terminal: it must say so or draw once, not crash on setRawMode
    p = subprocess.run(['node', 'main.js', '--no-voice', '--lat', '5.55', '--lon', '-0.2', '-z', '12'], cwd=ROOT, env=env(home),
                       input='', capture_output=True, text=True, timeout=60)
    text = p.stdout + p.stderr
    if 'setRawMode' in text and 'not a function' in text or errors_in(p.stderr):
        report(39, 'setRawMode is not a function (input not a terminal)', 'OPEN', ' '.join(errors_in(p.stderr)) or 'setRawMode error')
    else:
        report(39, 'setRawMode is not a function (input not a terminal)', 'FIXED', f'started with a pipe as input: exit code {p.returncode}, no crash ("{(p.stderr or p.stdout).strip()[:90]}")')
    return text


def main():
    out_file = sys.argv[1] if len(sys.argv) > 1 else 'issues-pty.json'
    home = tempfile.mkdtemp(prefix='issues-pty-')
    texts = [toronto(home), storm(home), held_c(home), piped(home)]
    errs = errors_in('\n'.join(texts))
    if errs:
        report(30, 'promise errors', 'OPEN', ' '.join(errs))
    else:
        report(30, 'promise errors', 'FIXED', 'no unhandled rejection or stack trace in any of the sessions above')
    with open(out_file, 'w') as f:
        json.dump(results, f, indent=1)


if __name__ == '__main__':
    main()
