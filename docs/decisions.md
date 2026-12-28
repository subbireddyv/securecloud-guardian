# Decisions

## Login: OPAQUE with a small Node service

OPAQUE (RFC 9807) never sends the password. A stolen database alone is also not
enough to start guessing passwords. `@serenity-kit/opaque` was reviewed by
7ASecurity and runs in both the browser and Node.

I found no well-known Python version. `opaque-snake` was at 0.1.1 with no review
that I could find. The cost of this choice is one extra container.

The library contains one `new Function` call, which the Content-Security-Policy
blocks. It is a fallback for browsers without `globalThis`. A browser test runs the
library under the real policy to show that it is not needed.

## Wrapping file keys: HPKE

HPKE (RFC 9180) is a standard, and auth mode also proves who sent a key. That
avoids a second key pair for signatures. `@hpke/core` is active and runs on
WebCrypto, but I found no independent audit of it. P-256 was chosen because every
current browser supports it.

## Secret sharing: `shamir-secret-sharing`

It is small, has no dependencies, and was audited by Cure53 and Zellic.

## Reed-Solomon: `pyeclib`

It is maintained by the OpenStack Swift community and has a BSD licence. `zfec` is
GPL and had no ready build for Python 3.14. `reedsolo` is pure Python and was last
released in 2023.

`pyeclib` has no Windows build, so the backend tests run in Docker.

## Our own chunk layout

No ready library was found for encrypting a file in ordered chunks with WebCrypto.
The cipher is the browser's own AES-GCM, but the order, labels and nonces are
defined by this project. This part needs the most testing.

## File hash inside each wrapped key

All receivers of a file have the same file key, so AES-GCM alone cannot stop one of
them from replacing the content. Putting a hash of the encrypted file in the HPKE
info ties the content to the sender. A signature would also work but needs a second
key pair. The cost is that sharing can start only after the whole file is encrypted.

## Base32 without a library

The recovery code uses about 20 lines of our own Base32. It is text encoding, not
cryptography, and it is tested with the official RFC 4648 vectors.

## File details cannot be edited

A fixed nonce is safe because each details key encrypts one message. Allowing edits
would need random nonces and a way to detect old versions. Uploading again is
simpler.

## One secrets volume per service

A hacked service can read only its own secrets. The `init` container makes them, so
the app starts with one command and has no secret file that could be committed.

## Versions held back

- PostgreSQL 18, because 19.0 was only weeks old.
- TypeScript 6, because `typescript-eslint` did not support 7.
- Python 3.14, because not every library had builds for 3.15.

## Port 8090

Port 8080 is often used by other local projects.
