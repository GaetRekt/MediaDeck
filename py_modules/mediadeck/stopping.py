"""MediaDeck's stop, within Decky's five seconds — and without one await.

Decky Loader kills a plugin still alive five seconds after it asked it to stop ("still alive 5 seconds after stop
request! Sending SIGKILL!"). The cause, read in the stack of the event loop when a stop was still running after 3 s and
in Decky's source: once the loader has
closed the plugin's socket ("Stopping response listener"), its `_listen_for_method_call` reads the end of the stream in a
`while self.active` loop whose `readuntil()` raises at once — it never gives the event loop back. From then on, nothing
that waits in the event loop (a thread's result, a socket, a cancelled task, a timeout) ever comes back: the first await of
the stop was its last step.

So the stop never awaits: each step is called as it is, in the event loop's thread, and a step that may block
(a process to wait for, a bus to answer) runs in a daemon thread given at most its share of time — it never keeps the
process alive. A 'sync' step cannot be cut once called: the plugin keeps them to cancels and closes of
asyncio's own objects (they never wait); everything that can wait (a lock, a file, a server, a process) is a 'thread' step. Nothing here imports Decky: the tests run it as it is.

A step is (name, function, kind) or (name, function, kind, limit):
- 'sync'    called here (closing a socket, cancelling a task, writing a small file);
- 'thread'  called in a daemon thread, waited for at most `limit` (STEP by default) and what is left of BUDGET.

When that loop spins already, the stop never begins: Decky hands SIGTERM to the event loop, which no longer runs. `on_sigterm`
hears the signal where Python itself does, between two instructions of the main thread, and stops the plugin from there.

`report` says what took time (0.2 s or more), what was cut, skipped or failed, and the total; when the stop is not over
after `watch` seconds, `on_late` gets the stack of the stopping thread — where it waits."""
import os
import signal
import sys
import threading
import time
import traceback

BUDGET = 3.5         # seconds: Decky waits 5, the process still has to exit after the stop
STEP = 1.0           # seconds: what one step may take at most, unless it says otherwise
TERM_LIMIT = 2.5     # seconds: what the stop on SIGTERM may take, the process leaving right after
SLOW = 0.2           # a step told in the report from this long


def stop_now(steps, budget=None, clock=time.monotonic, watch=None, on_late=None):
    budget = BUDGET if budget is None else budget
    start = clock()
    report = {'steps': [], 'cut': [], 'skipped': [], 'failed': [], 'total': 0.0}
    now = {'name': ''}
    late = None
    if watch and on_late:
        me = threading.get_ident()

        def tell():
            frame = sys._current_frames().get(me)
            stack = ''.join(traceback.format_stack(frame, limit=8)) if frame else ''
            on_late(f"step {now['name'] or '?'}\n{stack}")
        late = threading.Timer(watch, tell)
        late.daemon = True
        late.start()
    try:
        for name, fn, kind, *limit in steps:
            left = min(budget - (clock() - start), limit[0] if limit else STEP)
            if left <= 0.05:
                report['skipped'].append(name)
                continue
            now['name'] = name
            t = clock()
            try:
                if kind == 'thread':
                    failed = []

                    def run(fn=fn, failed=failed):
                        try:
                            fn()
                        except Exception as exc:  # noqa: BLE001 — told in the report
                            failed.append(exc)
                    worker = threading.Thread(target=run, name=f'mediadeck-stop-{name}', daemon=True)
                    worker.start()
                    worker.join(left)
                    if worker.is_alive():
                        report['cut'].append(name)      # a daemon: it never keeps the process alive
                    elif failed:
                        raise failed[0]
                else:
                    fn()
            except Exception as exc:  # noqa: BLE001 — one step that fails never stops the others
                report['failed'].append(f'{name}: {type(exc).__name__}')
            spent = clock() - t
            if spent >= SLOW:
                report['steps'].append((name, round(spent, 2)))
    finally:
        if late is not None:
            late.cancel()
        report['total'] = round(clock() - start, 2)
    return report


def on_sigterm(clean, begun, say, limit=None, leave=os._exit):
    """Hears SIGTERM in place of the event loop, from the main thread, once Decky has set its own handler (so from `_main` on).
    The first signal runs `clean()` (it returns a line for the log, or '') in a daemon thread, waited for `limit` seconds at
    most: what it holds back (a lock taken by the code interrupted here) cannot hold the exit. One line is said, then the
    process leaves at once — the interpreter's own exit would wait for every thread. `begun()`: the stop is already under way
    below this very call; it goes on, and the process only leaves by itself before Decky's five seconds are over."""
    heard = []

    def handler(_signum, _frame):
        if heard:
            return
        heard.append(True)
        if begun():
            last = threading.Timer(BUDGET + 0.5, leave, (0,))
            last.daemon = True
            last.start()
            return
        try:
            t, said = time.monotonic(), []

            def run():
                try:
                    said.append(clean())
                except Exception as exc:  # noqa: BLE001 — told, and the process leaves all the same
                    said.append(f'failed: {type(exc).__name__}')
            worker = threading.Thread(target=run, name='mediadeck-sigterm', daemon=True)
            worker.start()
            worker.join(TERM_LIMIT if limit is None else limit)
            more = said[0] if said else 'not over in time'
            try:
                say(f'stopped on SIGTERM in {time.monotonic() - t:.2f} s' + (f'; {more}' if more else ''))
            except Exception:  # noqa: BLE001 — no log is no reason to stay
                pass
        finally:
            leave(0)
    signal.signal(signal.SIGTERM, handler)
    return handler


def watch_exit(after, on_late):
    """After the stop: when the process is still there `after` seconds later, the threads that keep it alive (Python waits
    for every thread that is not a daemon, the workers of asyncio.to_thread too), with where each one waits."""
    def tell():
        frames = sys._current_frames()
        lines = []
        for t in threading.enumerate():
            if t.daemon or t is threading.main_thread() or t.ident not in frames:
                continue
            where = traceback.extract_stack(frames[t.ident], limit=6)
            lines.append(f'{t.name}: ' + ' < '.join(f'{f.filename.rsplit("/", 1)[-1]}:{f.lineno} {f.name}' for f in reversed(where)))
        on_late('still alive after the stop; threads: ' + ('; '.join(lines) or 'none'))
    timer = threading.Timer(after, tell)
    timer.daemon = True
    timer.start()
    return timer


def summary(report):
    """One line for the log, or '' when the stop was quick and clean."""
    if report['total'] < 0.5 and not (report['cut'] or report['skipped'] or report['failed']):
        return ''
    parts = [f"stopped in {report['total']} s"]
    if report['steps']:
        parts.append('slow: ' + ', '.join(f'{n} {s} s' for n, s in report['steps']))
    for key in ('cut', 'skipped', 'failed'):
        if report[key]:
            parts.append(f'{key}: ' + ', '.join(report[key]))
    return '; '.join(parts)
