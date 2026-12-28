# Performance

**Everything ran on one computer:** the browsers, the server, the database and all five storage
nodes. There is no real network between them, so transfers over a network would take longer. The
numbers show how this program behaves on this computer, and nothing more.

Each result is the median, with the lowest and highest in brackets. They were measured on
2026-12-28, with nothing else heavy running.

## Different file sizes

One user. Upload means: lock the file in the browser, split it on the server, and store the pieces on all
nodes. Download means: collect the pieces, rebuild and check the file, unlock it in the browser, and check that
the browser can still read it.

| File | Lock and upload | Download and unlock | Repeats | Failures |
|---|---|---|---|---|
| 1 MiB | 79 ms (74 ms to 90 ms) | 29 ms (27 ms to 37 ms) | 10 | 0 |
| 10 MiB | 241 ms (229 ms to 276 ms) | 174 ms (158 ms to 235 ms) | 10 | 0 |
| 100 MiB | 2.15 s (1.97 s to 2.23 s) | 1.67 s (1.55 s to 1.78 s) | 5 | 0 |
| 400 MiB | 9.00 s (8.66 s to 9.46 s) | 7.19 s (7.00 s to 7.52 s) | 5 | 0 |

400 MiB is the largest file that can be uploaded. The measuring page takes this file from the disk, like
a file that a user chooses, because Chromium could not read a file of 512 MiB that the page had made in memory.

## Several users at the same time

Each user has an own browser and account, and transfers an own file of 10 MiB. All upload at the
same moment, in 5 rounds. The time is what one user waits.

| Users | Lock and upload | Download and unlock | Transfers | Failures |
|---|---|---|---|---|
| 1 | 234 ms (225 ms to 266 ms) | 179 ms (166 ms to 203 ms) | 5 | 0 |
| 5 | 675 ms (559 ms to 768 ms) | 550 ms (442 ms to 648 ms) | 25 | 0 |
| 10 | 1.73 s (1.34 s to 2.30 s) | 1.06 s (884 ms to 2.11 s) | 50 | 0 |

nginx takes at most 16 chunks at once, and each of these users sends one at a time. So with 10 users none
is refused.

## Two nodes down

Downloads of the same 100 MiB file. These two nodes were chosen because they hold parts of the data
itself, so each chunk has to be calculated from the other pieces.

| Nodes | Download and unlock | Repeats | Failures |
|---|---|---|---|
| All five up | 1.90 s (1.75 s to 2.28 s) | 10 | 0 |
| node1 and node2 stopped | 1.55 s (1.48 s to 1.83 s) | 5 | 0 |
| After the repair of node3, node1 and node2 stopped | 1.50 s (1.49 s to 1.67 s) | 5 | 0 |

With two nodes stopped, the downloads were about 0.35 s **faster**, not slower. A likely reason is that all
nodes share one computer, so fewer of them compete for it. This was not tested further, and nodes on
different computers may behave differently. The backend always asks all nodes and uses the first 3 good pieces. The nodes
were stopped, so they refused at once. A node that hangs was not measured. Uploads need 4 nodes, so
they are refused with two nodes down.

## Repair of one empty node

All pieces on node3 were deleted while the app held 500 MiB of files (5 files of 100 MiB). Then
`python -m app.cli repair` read and checked every piece of every file and made the 125 missing ones again.

| Repair | Repeats | Failures |
|---|---|---|
| 12.29 s (11.38 s to 12.81 s) | 5 | 0 |

The time includes the start of the command. Afterwards, the file could be read with node1 and
node2 stopped, which needs the new pieces.

## Why the first method was wrong

The first saved upload times were about 7 times too high, for example 14.87 s for 100 MiB. Those
browsers were controlled by Playwright, which also intercepted requests to load the test code. Both slow
down sending data a lot, and receiving data much less. Sending one part of 4 MiB to an empty server took about
457 ms with interception, 204 ms with the test tool alone, and 15 ms without it. Now nothing controls the
browser, and all old times are replaced. The comparison is in
[upload-cause.json](../results/upload-cause.json).

## Why an upload takes longer than a download

For each part of 4 MiB, the server needed 55 ms for an upload and 40 ms for a download. This was measured
earlier, in a separate copy of the app with extra timing code that is not part of this project:

| Step on the server, for each part | Upload | Download |
|---|---|---|
| Receive the encrypted part | 6.5 ms | |
| Split it, with a hash for each piece | 14.5 ms | |
| Store all five pieces | 19.7 ms | |
| Collect three pieces, check and rebuild | | 34.2 ms |
| Database | 6.4 ms | 1.1 ms |

A node needs 10.0 ms to save a piece, and 7.5 ms of that is waiting until the disk has really written it.
Without this wait, a 100 MiB upload took 1.98 s instead of 2.12 s in that copy. The wait is not removed, because it
protects saved files if the power fails. The parts are sent one after the other. Sending two at once could
be faster, but this was not tried.

## How it was measured

- A small program starts a normal Chromium, one for each user, and opens a measuring page. No test tool
  controls the browser. The page writes its times to the browser's log, and the program reads them there.
- The page uses the website's own code for the transfers and the browser's clock for the times. The
  website's design is not shown, and clicking and choosing a file are not included.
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
| Browser | Chromium 161.0.8219.4 without a window, in a container with 4 GiB |
| Server | Python 3.14.11, FastAPI 0.169.1, `pyeclib` 1.8.0, PostgreSQL 18.7, Node 24.24.0, nginx 1.30.9 |
| App | Commit `7c3e6c1` |

34 other containers were running: other projects and other copies of this app that nobody used. In one
sample just before the start they used 232.5% of one processor thread, and the whole computer was 14% busy.
The "Silent" power plan can make the computer slower.

## Repeat it

It uses its own copy of the app and removes it at the end. It replaces `results\performance.json`.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\measure.ps1
```

All single times are in [performance.json](../results/performance.json).
