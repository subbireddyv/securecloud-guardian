"""Shared parts of request and reply bodies. Binary values are Base64url without padding."""

import base64
import re
from typing import Annotated

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, PlainSerializer
from pydantic.alias_generators import to_camel

USERNAME = re.compile(r"[a-z0-9._-]{3,32}")


def encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def decode(value: object) -> bytes:
    if isinstance(value, bytes):
        return value
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]*", value):
        raise ValueError("not Base64url")
    data = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    if encode(data) != value:
        raise ValueError("not canonical Base64url")
    return data


def normalize_username(value: str) -> str:
    username = value.strip().lower()
    if not USERNAME.fullmatch(username):
        raise ValueError("not a valid username")
    return username


class Message(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, extra="forbid", hide_input_in_errors=True
    )


Binary = Annotated[bytes, BeforeValidator(decode), PlainSerializer(encode, return_type=str)]
Hash = Annotated[Binary, Field(min_length=32, max_length=32)]
Share = Annotated[Binary, Field(min_length=33, max_length=33)]
PublicKey = Annotated[Binary, Field(min_length=65, max_length=65)]
WrappedKey = Annotated[Binary, Field(min_length=113, max_length=113)]
EncryptedRecord = Annotated[Binary, Field(min_length=29, max_length=1024)]
# Room for the keys of several hundred people.
KnownKeysRecord = Annotated[Binary, Field(min_length=29, max_length=192 * 1024)]
OpaqueText = Annotated[str, Field(min_length=1, max_length=1024)]
Token = Annotated[str, Field(min_length=43, max_length=43)]
Username = Annotated[str, AfterValidator(normalize_username)]


class RecoveryProof(Message):
    username: Username
    recovery_proof: Hash
