# Performance

**Everything ran on one computer:** the browsers, the server, the database and all five storage
nodes. There is no real network between them, so transfers over a network would take longer. The
numbers show how this program behaves on this computer, and nothing more.

Each result is the median, with the lowest and highest in brackets. They were measured on
2026-12-28, with nothing else heavy running.

**The upload times are too high**, because the test tool slowed uploads down. See
[why](#why-uploads-look-7-times-slower-than-downloads).

## Different file sizes

One user. Upload means: lock the file in the browser, split it on the server, and store the pieces on all
nodes. Download means: collect the pieces, rebuild and check the file, and unlock it in the browser.

| File | Lock and upload | Download and unlock | Repeats | Failures |
|---|---|---|---|---|
| 1 MiB | 190 ms (169 ms to 225 ms) | 33 ms (28 ms to 46 ms) | 10 | 0 |
| 10 MiB | 1.43 s (1.37 s to 1.62 s) | 206 ms (192 ms to 270 ms) | 10 | 0 |
| 100 MiB | 14.87 s (14.24 s to 15.05 s) | 2.15 s (2.03 s to 2.34 s) | 5 | 0 |
| 512 MiB | 78.91 s (75.36 s to 80.32 s) | 11.74 s (11.31 s to 12.58 s) | 5 | 0 |

## Several users at the same time

Each user has an own browser window and account, and transfers an own file of 10 MiB. All upload at the
same moment, in 5 rounds. The time is what one user waits.

| Users | Lock and upload | Download and unlock | Transfers | Failures |
|---|---|---|---|---|
| 1 | 1.58 s (1.47 s to 2.06 s) | 197 ms (189 ms to 234 ms) | 5 | 0 |
| 5 | 4.25 s (4.08 s to 4.53 s) | 600 ms (465 ms to 748 ms) | 25 | 0 |
| 10 | 12.24 s (9.81 s to 75.29 s) | 1.60 s (662 ms to 2.56 s) | 50 | 3 |

**With 10 users, 3 of 50 transfers failed because browser tabs crashed.** One tab crashed in round 4 and stayed
broken in round 5, where a second one crashed. In that last round the uploads of the others took 74 to 75
seconds instead of 10 to 13. The table includes these slow uploads. The failed transfers have no time.

The step was repeated once to find the cause. Then 0 of 50 failed, with
10.19 s (8.79 s to 10.66 s) for an upload and 1.25 s (892 ms to 1.52 s) for a download. No container
ran out of memory, but the browsers used 3.4 of their 4 GiB. Too little memory for 10 browser windows on
one computer is a possible cause, but this is not proven. The table keeps the first run.

## Two nodes down

Downloads of the same 100 MiB file. These two nodes were chosen because they hold parts of the data
itself, so each chunk has to be calculated from the other pieces.

| Nodes | Download and unlock | Repeats | Failures |
|---|---|---|---|
| All five up | 1.72 s (1.61 s to 1.94 s) | 10 | 0 |
| node1 and node2 stopped | 1.63 s (1.58 s to 1.96 s) | 5 | 0 |
| After the repair of node3, node1 and node2 stopped | 1.65 s (1.60 s to 1.74 s) | 5 | 0 |

The difference of the medians is -86 ms. This is smaller than the spread between repeats, so **no extra
time could be measured**. The backend always asks all nodes and uses the first 3 good pieces. The nodes
were stopped, so they refused at once. A node that hangs was not measured. Uploads need 4 nodes, so
they are refused with two nodes down.

## Repair of one empty node

All pieces on node3 were deleted while the app held 500 MiB of files (5 files of 100 MiB). Then
`python -m app.cli repair` read and checked every piece of every file and made the 125 missing ones again.

| Repair | Repeats | Failures |
|---|---|---|
| 11.77 s (11.11 s to 12.06 s) | 5 | 0 |

The time includes the start of the command. Afterwards, the file could be read with node1 and
node2 stopped, which needs the new pieces.

## Why uploads look 7 times slower than downloads

**Most of it was the test tool, not the app.** The browsers in these measurements were controlled by
Playwright, which also intercepted requests to load the test code. Both slow down sending data a lot,
probably because the data of each upload is copied to the tool. Receiving data is hardly slower. A normal
browser has no such tool.

So **the upload times in the tables above are much too high**. They stay as they were measured, until
the measurement is repeated without this mistake. The same 100 MiB transfer in the same copy of the app:

| Browser | Lock and upload | Download and unlock |
|---|---|---|
| Test tool, requests intercepted, as in the tables above | 14.88 s | 1.94 s |
| Test tool, not intercepted, on the real page | 6.21 s | not measured |
| **Without a test tool** | **2.12 s** | **1.54 s** |

These are medians of 4, 4 and 5 runs. Sending one part of 4 MiB to an empty server shows the same: about
457 ms with interception, 204 ms with the test tool alone, and 15 ms without it.

Without the tool, an upload still takes about 1.4 times as long as a download. For each part of 4 MiB, the server
needs 55 ms for an upload and 40 ms for a download:

| Step on the server, for each part | Upload | Download |
|---|---|---|
| Receive the encrypted part | 6.5 ms | |
| Split it, with a hash for each piece | 14.5 ms | |
| Store all five pieces | 19.7 ms | |
| Collect three pieces, check and rebuild | | 34.2 ms |
| Database | 6.4 ms | 1.1 ms |

A node needs 10.0 ms to save a piece, and 7.5 ms of that is waiting until the disk has really written it.
Without this wait, a 100 MiB upload took 1.98 s instead of 2.12 s. The wait is not removed, because it
protects saved files if the power fails. The parts are sent one after the other. Sending two at once could
be faster, but this was not tried.

Such copies would also need memory. That could have helped to cause the 3 failures with 10 users, but it is
not proven.

All single times are in [upload-cause.json](../results/upload-cause.json). They were measured in a separate copy
of the app, with extra timing code that is not part of this project.

## How it was measured

- The website's own code did the transfers in a real Chromium. The times come from the browser's clock.
  Clicking and choosing a file are not included.
- The files hold random data. After each download, the content was compared with the original. This is not
  in the times.
- One small transfer before each step was not counted.
- The copy of the app had higher limits for logins, sign-ups and requests (`compose.speed.yaml`). The
  real app keeps its limits.

| | |
|---|---|
| Processor | 11th Gen Intel(R) Core(TM) i7-11800H @ 2.30GHz, 16 threads |
| Memory | 15.7 GiB, of which Docker may use 7.6 GiB |
| Disk | SSD NVMe |
| System | Microsoft Windows 11 Home Single Language 10.0.26300, on mains power, power plan "Silent" |
| Docker | 29.10.2 (Docker Desktop) |
| Browser | Chromium 161.0.8219.4 without a window, Playwright 1.66.1, in a container with 4 GiB |
| Server | Python 3.14.11, FastAPI 0.169.1, `pyeclib` 1.8.0, PostgreSQL 18.7, Node 24.24.0, nginx 1.30.9 |
| App | Commit `1ffe844` |

23 other containers were running: other projects and another copy of this app that nobody used. Together they used 52.9% of one processor thread just before the start.
The "Silent" power plan can make the computer slower.

## Repeat it

This takes about 20 minutes. It uses its own copy of the app and removes it at the end. It replaces
`results\performance.json`.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\measure.ps1
```

All single times are in [performance.json](../results/performance.json), and those of the repeated step in
[performance-10-users-repeat.json](../results/performance-10-users-repeat.json).
