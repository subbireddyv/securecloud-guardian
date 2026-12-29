"""Shared parts of request and reply bodies. Binary values are Base64url without padding."""

import base64
import re
import unicodedata
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, PlainSerializer
from pydantic.alias_generators import to_camel

USERNAME = re.compile(r"[a-z0-9._-]{3,32}")
EMAIL = re.compile(r"[!-?A-~]+@[a-z0-9-]+(\.[a-z0-9-]+)+")
PHONE = re.compile(r"\+[1-9][0-9]{7,14}")
PHONE_SEPARATORS = re.compile(r"[ ().-]")
MAX_EMAIL = 254
MAX_NAME = 60

LoginKind = Literal["username", "email", "phone"]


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


def normalize_email(value: str) -> str:
    email = value.strip().lower()
    if len(email) > MAX_EMAIL or not EMAIL.fullmatch(email):
        raise ValueError("not a valid email address")
    return email


def normalize_phone(value: str) -> str:
    phone = PHONE_SEPARATORS.sub("", value.strip())
    if not PHONE.fullmatch(phone):
        raise ValueError("not a valid phone number")
    return phone


def normalize_login_name(value: str) -> str:
    """Never refuses a text, because a login must not say that a name is impossible."""
    name = value.strip().lower()
    return PHONE_SEPARATORS.sub("", name) if name.startswith("+") else name


def clean_person_name(value: str) -> str:
    name = " ".join(unicodedata.normalize("NFC", value).split(" ")).strip()
    # Categories starting with C are control characters and invisible direction marks.
    has_bad = any(unicodedata.category(character)[0] in "CZ" for character in name.replace(" ", ""))
    has_letter = any(character.isalpha() for character in name)
    if len(name) > MAX_NAME or has_bad or not has_letter:
        raise ValueError("not a valid name")
    return name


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
Email = Annotated[str, AfterValidator(normalize_email)]
Phone = Annotated[str, AfterValidator(normalize_phone)]
PersonName = Annotated[str, AfterValidator(clean_person_name)]
# What somebody typed to log in: a user ID, an email address or a phone number.
LoginName = Annotated[str, Field(max_length=MAX_EMAIL), AfterValidator(normalize_login_name)]
RegistrationRequests = dict[LoginKind, OpaqueText]


class PasswordProof(Message):
    """A new login with the current password."""

    login_id: Token
    login_finish: OpaqueText


class NewLogin(Message):
    """The new password for one of the names that a person can log in with."""

    registration_record: OpaqueText
    encrypted_share1: EncryptedRecord


NewLogins = dict[LoginKind, NewLogin]


class ActivationProof(Message):
    username: Username
    recovery_proof: Hash
    # False if the person skipped the recovery code.
    code_saved: bool


class RecoveryProof(Message):
    login_name: LoginName
    recovery_proof: Hash
