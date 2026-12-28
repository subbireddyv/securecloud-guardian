# The browser demo

The demo is the real website with a pretend server. It is made for GitHub Pages, which only
serves files. Nothing is sent anywhere, and everything is gone after a reload.

## What is real and what is not

| Part | In the demo |
|---|---|
| Pages and design | The real ones |
| File encryption, file keys, sharing and fingerprints | The real code, with new random keys at every start |
| Splitting into five pieces, any three rebuild the file | Real Reed-Solomon, but with another library than the server |
| Server and five nodes | Simulated in the memory of the page (`frontend/demo/server/`) |
| Login | One click. There is no password, sign-up or recovery |
| People, files and activity warnings | Made up. The scores and reasons come from a run of the real app in which a script played the users. No check runs in the demo |
| Speed | Not real. Each part waits 0.9 seconds, so you can see it move |
| Limits | 5 MB for each file, 25 MB for each user |

The website asks its server through `fetch`. The demo answers the requests to `/api` inside the
page, with the same rules for access, space and pieces, but without request limits. It needs a few files of its own, for example for the
login page. `frontend/vite.demo.config.ts` lists all of them, and the build stops if one no longer fits.

The real website is built without any of this. A check looks for demo code in it.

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

All project pages of one GitHub account also share one address, so they could read each other's
stored data. The demo stores nothing, has no passwords, and tells visitors not to use private
files. The real app should not be hosted this way.

## Run it

```powershell
docker compose -f compose.demo.yaml up --build -d --wait
start http://localhost:8092/securecloud-guardian/
```

Its tests, in Chromium on phone and desktop size:

```powershell
docker compose -f compose.demo.yaml run --rm --build demo-check
```

## Publish it

`.github/workflows/demo.yml` builds and publishes the demo after each push to `main`. In the
settings of the repository, choose **Pages**, then **GitHub Actions** as the source. The
repository must be called `securecloud-guardian`, because the address is part of the build.
