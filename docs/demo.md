# The browser demo

The online demo is the real website with a pretend server inside the page. GitHub Pages only serves files,
so there is no database and there are no real nodes. Your account and files stay in your browser and are
still there after a reload. Nothing is sent anywhere.

## Try it

1. Open https://subbireddyv.github.io/securecloud-guardian/ and choose **Create an account**.
2. Type made-up details, for example user ID `maya`, email `maya@example.com` and phone
   `+1 202 555 0123`. **Do not use a password that you use on another site.**
3. Save the recovery code, or skip it for now, and log in. It is only for a forgotten password.
4. Upload a file or a folder. Then switch off two nodes on the page **Storage nodes** and download it again.
5. To try sharing, create a second account, or share a file with the sample user `lena`.

**Admin pages:** log in with user ID `admin` and password `Demo@Cloud2026`. This login is public and the
same for everybody. It is only for the online demo and opens only sample data and the accounts made in
your own browser. Nobody can change its password or recovery code, disable it or delete it. It does not work in the real app.

To remove everything, choose **Delete all demo data** on the page Storage nodes, or delete the data of the
site in your browser.

## What is real and what is not

| Part | In the demo |
|---|---|
| Pages and design | The real ones |
| Sign-up, login, recovery and account pages | The real pages with the real OPAQUE and key code. The server part runs in the page (`frontend/demo/server/`) |
| File encryption, folders, sharing and fingerprints | The real code |
| Splitting into five pieces, any three rebuild the file | Real Reed-Solomon, but with another library than the server |
| Server and five nodes | Simulated in the page. The data is in IndexedDB, the database of the browser |
| Admin pages | The real ones, for the accounts in this browser. Names, emails and phones are hidden there |
| Sample users and activity warnings | Made up, with the label "Sample data". The scores and reasons come from a run of the real app in which a script played the users. No check runs in the demo |
| Speed | Not real. Each part waits 0.9 seconds, so you can see it move |
| Limits | 5 MB for each file, 25 MB for each user, 100 MB together, 2000 entries in the audit log. No request limits |
| Tabs | One at a time. A second tab says so |

The website asks its server through `fetch`. The demo answers the requests to `/api` inside the
page, with the same rules for access, space and pieces. It needs a few files of its own.
`frontend/vite.demo.config.ts` lists all of them, and the build stops if one no longer fits.

The real website is built without any of this. A check looks for demo code in it, and a test tries the
public admin login there.

## What is stored in your browser, and who can read it

**All project pages of one GitHub account share one address.** For the browser, they are one site. So the
code of another project page under `subbireddyv.github.io` could read, change or delete what the demo has
stored. Somebody who can use your browser profile can do the same. That is why the demo stores this:

| Data | How it is stored |
|---|---|
| Password | Never |
| Unlocked keys, readable files | Never. They are only in the memory of the open page |
| Files, file names, folders | Encrypted with your keys, as in the real app |
| First and last name, email, phone | Encrypted with a key from your master key. Only your password or recovery code opens it |
| Email and phone, to find your account at login | A hash: PBKDF2-SHA256 with 600,000 rounds and a random salt |
| Your keys | Encrypted, as in the database of the real app |
| The secret of the login server | Readable. In the real app it is in a volume of its own |
| User ID, role, dates, file sizes, who shares with whom, audit log | Readable |

**Limits of this:**

- Somebody who copies the stored data can try passwords on their own computer. In the real app, a copy of
  the database is not enough for that. Argon2id makes each try slow, but it does not save a weak password.
- They can also test if a certain email or phone number is in it. Every try is slow, but the number of
  possible phone numbers is limited, so a determined person can find one.
- Another page under the same address could change the stored data, or trick you with a copy of the login page.
- The browser may delete the data when the disk is full. Safari does it after seven days without a visit.

So do not use private files, real details or a password from another site. The real app should not be
hosted this way.

## Security headers

GitHub Pages cannot send our headers. The demo sets the same Content-Security-Policy in a
`<meta>` tag, which has less power:

| Protection | Real app | Demo |
|---|---|---|
| Only own scripts, no `eval`, no other sites | Header | `<meta>` tag, same rules |
| No other site may show the page in a frame (`frame-ancestors`) | Yes | No, a `<meta>` tag cannot do this |
| `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy` | Yes | No |
| `X-Content-Type-Options`, `Permissions-Policy` | Yes | No |
| `Referrer-Policy: no-referrer` | Header | `<meta>` tag |

## Run it

```powershell
docker compose -f compose.demo.yaml up --build -d --wait
start http://localhost:8092/securecloud-guardian/
```

Its tests, in Chromium on phone and desktop size:

```powershell
docker compose -f compose.demo.yaml run --rm --build demo-check
```

To remove the demo from Docker again:

```powershell
docker compose -f compose.demo.yaml down
```

## Publish it

`.github/workflows/demo.yml` builds and publishes the demo after each push to `main`. In the
settings of the repository, choose **Pages**, then **GitHub Actions** as the source. The
repository must be called `securecloud-guardian`, because the address is part of the build.
