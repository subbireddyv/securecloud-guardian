"""Makes file-format.json from docs/design.md, without using the browser code.

Run from this folder:

    pip install cryptography==51.0.1 pyhpke==0.6.5
    python make_file_format.py > file-format.json

All keys here are for tests only.
"""

import base64
import hashlib
import json
import uuid

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from pyhpke import AEADId, CipherSuite, KDFId, KEMId, KEMKey, KEMKeyPair

FILE_ID = "00112233-4455-6677-8899-aabbccddeeff"
SENDER_ID = "11111111-2222-3333-4444-555555555555"
RECEIVER_ID = "66666666-7777-8888-9999-aaaaaaaaaaaa"


def test_bytes(name: str, length: int = 32) -> bytes:
    return hashlib.shake_256(name.encode()).digest(length)


def labelled(label: str, item_id: str) -> bytes:
    return b"scg/v1/" + label.encode() + uuid.UUID(item_id).bytes


def derive(secret: bytes, label: str, item_id: str) -> bytes:
    kdf = HKDF(hashes.SHA256(), 32, salt=b"", info=labelled(label, item_id))
    return kdf.derive(secret)


def record(label: str, secret: bytes, user_id: str, plaintext: bytes) -> bytes:
    nonce = test_bytes(f"nonce {label}", 12)
    key = derive(secret, label, user_id)
    return b"\x01" + nonce + AESGCM(key).encrypt(nonce, plaintext, labelled(label, user_id))


def private_key(name: str) -> ec.EllipticCurvePrivateKey:
    return ec.derive_private_key(int.from_bytes(test_bytes(name, 31)), ec.SECP256R1())


def public_bytes(key: ec.EllipticCurvePrivateKey) -> bytes:
    return key.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
    )


def pkcs8(key: ec.EllipticCurvePrivateKey) -> bytes:
    return key.private_bytes(
        serialization.Encoding.DER,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )


file_key = test_bytes("file key")
content_key = derive(file_key, "file-content", FILE_ID)
details_key = derive(file_key, "file-details", FILE_ID)

plain_chunks = [b"first chunk", b"second chunk", b""]
total = len(plain_chunks).to_bytes(4, "big")
chunks = [
    AESGCM(content_key).encrypt(
        bytes(4) + index.to_bytes(8, "big"),
        plaintext,
        labelled("chunk", FILE_ID) + index.to_bytes(4, "big") + total,
    )
    for index, plaintext in enumerate(plain_chunks)
]

details = {"name": "r\u00e9sum\u00e9.txt", "type": "text/plain", "size": 5, "chunks": 1}
details_json = json.dumps(details, ensure_ascii=False, separators=(",", ":")).encode()
details_json += b" " * (-len(details_json) % 256)
encrypted_details = AESGCM(details_key).encrypt(
    bytes(12), details_json, labelled("file-details", FILE_ID)
)

file_hash = hashlib.sha256(
    labelled("file-hash", FILE_ID)
    + hashlib.sha256(encrypted_details).digest()
    + total
    + b"".join(hashlib.sha256(chunk).digest() for chunk in chunks)
).digest()

sender, receiver, ephemeral = (private_key(n) for n in ("sender", "receiver", "ephemeral"))
share_info = (
    labelled("share", FILE_ID)
    + uuid.UUID(SENDER_ID).bytes
    + uuid.UUID(RECEIVER_ID).bytes
    + file_hash
)
suite = CipherSuite.new(KEMId.DHKEM_P256_HKDF_SHA256, KDFId.HKDF_SHA256, AEADId.AES256_GCM)
enc, context = suite.create_sender_context(
    KEMKey.from_pyca_cryptography_key(receiver.public_key()),
    share_info,
    sks=KEMKey.from_pyca_cryptography_key(sender),
    eks=KEMKeyPair(
        KEMKey.from_pyca_cryptography_key(ephemeral),
        KEMKey.from_pyca_cryptography_key(ephemeral.public_key()),
    ),
)
wrapped_key = enc + context.seal(file_key)

master_key = test_bytes("master key")
export_key = test_bytes("export key", 64)
share = test_bytes("share", 33)
code_body = b"\x01" + share
code = base64.b32encode(code_body + hashlib.sha256(code_body).digest()[:4]).decode().rstrip("=")

vectors = {
    "fileId": FILE_ID,
    "senderId": SENDER_ID,
    "receiverId": RECEIVER_ID,
    "fileKey": file_key,
    "contentKey": content_key,
    "detailsKey": details_key,
    "plainChunks": plain_chunks,
    "chunks": chunks,
    "details": details,
    "encryptedDetails": encrypted_details,
    "fileHash": file_hash,
    "senderPrivateKey": pkcs8(sender),
    "senderPublicKey": public_bytes(sender),
    "senderFingerprint": hashlib.sha256(public_bytes(sender)).digest()[:20],
    "receiverPrivateKey": pkcs8(receiver),
    "shareInfo": share_info,
    "wrappedKey": wrapped_key,
    "masterKey": master_key,
    "exportKey": export_key,
    "privateKeyRecord": record("private-key", master_key, SENDER_ID, pkcs8(sender)),
    "knownKeysRecord": record("known-keys", master_key, SENDER_ID, b"[]"),
    "share1Record": record("share-1", export_key, SENDER_ID, share),
    "share": share,
    "recoveryProof": HKDF(
        hashes.SHA256(), 32, salt=b"", info=b"scg/v1/recovery-proof"
    ).derive(share),
    "recoveryCode": "-".join(code[i : i + 4] for i in range(0, len(code), 4)),
}
print(json.dumps(vectors, indent=2, ensure_ascii=False, default=bytes.hex))
