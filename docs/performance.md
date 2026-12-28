# Performance

**Everything ran on one computer:** the browsers, the server, the database and all five storage
nodes. There is no real network between them, so transfers over a network would take longer. The
numbers show how this program behaves on this computer, and nothing more.

Each result is the median, with the lowest and highest in brackets. They were measured on
2026-12-28, with nothing else heavy running.

## Different file sizes

One user. Upload means: lock the file in the browser, split it on the server, and store the pieces on all
nodes. Download means: collect the pieces, rebuild and check the file, and unlock it in the browser.

| File | Lock and upload | Download and unlock | Repeats | Failures |
|---|---|---|---|---|
| 1 MiB | 57 ms (54 ms to 72 ms) | 25 ms (22 ms to 37 ms) | 10 | 0 |
| 10 MiB | 230 ms (225 ms to 320 ms) | 160 ms (145 ms to 202 ms) | 10 | 0 |
| 100 MiB | 2.04 s (2.01 s to 2.45 s) | 1.55 s (1.47 s to 1.69 s) | 5 | 0 |
| 512 MiB | 12.19 s (11.18 s to 12.53 s) | 8.43 s (8.30 s to 9.43 s) | 5 | 0, but see below |

**In the full run, all 5 attempts with 512 MiB failed** before anything was sent. The measuring page made
its test file in the browser's memory, and Chromium could not read a file of this size back. The page now
takes this one file from the disk, like a file that a user chooses. Only this step was repeated, and the
table shows the repeat. The failed attempts are in the results file.

## Several users at the same time

Each user has an own browser and account, and transfers an own file of 10 MiB. All upload at the
same moment, in 5 rounds. The time is what one user waits.

| Users | Lock and upload | Download and unlock | Transfers | Failures |
|---|---|---|---|---|
| 1 | 269 ms (234 ms to 372 ms) | 166 ms (156 ms to 204 ms) | 5 | 0 |
| 5 | 692 ms (555 ms to 954 ms) | 514 ms (425 ms to 652 ms) | 25 | 0 |
| 10 | 1.50 s (1.22 s to 4.07 s) | 1.19 s (836 ms to 1.48 s) | 50 | 0 |

With 10 users, every upload of the first round took 3.24 to 4.07 seconds. In the later rounds they took
1.22 to 1.70 seconds. The cause was not looked for.

## Two nodes down

Downloads of the same 100 MiB file. These two nodes were chosen because they hold parts of the data
itself, so each chunk has to be calculated from the other pieces.

| Nodes | Download and unlock | Repeats | Failures |
|---|---|---|---|
| All five up | 1.37 s (1.27 s to 1.57 s) | 10 | 0 |
| node1 and node2 stopped | 1.41 s (1.32 s to 1.51 s) | 5 | 0 |
| After the repair of node3, node1 and node2 stopped | 1.34 s (1.30 s to 1.41 s) | 5 | 0 |

The difference of the medians is 40 ms. This is smaller than the spread between repeats, so **no extra
time could be measured**. The backend always asks all nodes and uses the first 3 good pieces. The nodes
were stopped, so they refused at once. A node that hangs was not measured. Uploads need 4 nodes, so
they are refused with two nodes down.

## Repair of one empty node

All pieces on node3 were deleted while the app held 500 MiB of files (5 files of 100 MiB). Then
`python -m app.cli repair` read and checked every piece of every file and made the 125 missing ones again.

| Repair | Repeats | Failures |
|---|---|---|
| 11.50 s (11.26 s to 11.78 s) | 5 | 0 |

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
| Project | Commit `b9e0136`, and `e2239fa` for 512 MiB. The app is the same in both |

34 other containers were running: other projects and other copies of this app that nobody used. Just before
the start they used 19.4% of one processor thread, and the whole computer was 16% busy. Before the repeat with
512 MiB, the containers used 78.5% of one thread.
The "Silent" power plan can make the computer slower.

## Repeat it

It uses its own copy of the app and removes it at the end. It replaces `results\performance.json`.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\measure.ps1
```

All single times are in [performance.json](../results/performance.json).
