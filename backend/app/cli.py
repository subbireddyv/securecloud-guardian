"""Commands for the person who runs the server."""

import argparse
import asyncio

from app.config import Settings
from app.invites import create_invite
from app.repair import repair
from app.services import open_services


async def invite_admin() -> int:
    async with open_services(Settings()) as services:
        token, expires_at = await create_invite(services, "admin", actor=None)
    print("Admin invite. It works once and is shown only now.")
    print(f"Valid until: {expires_at:%Y-%m-%d %H:%M} UTC")
    print("The code expires, the account does not.")
    print(token)
    return 0


async def repair_pieces() -> int:
    async with open_services(Settings()) as services:
        report = await repair(services)
    print(f"Chunks checked:       {report.chunks}")
    print(f"Pieces repaired:      {report.repaired}")
    print(f"Pieces not repaired:  {report.unreachable} (node down or full)")
    print(f"Chunks lost:          {report.lost_chunks} (fewer than 3 good pieces)")
    return 1 if report.unreachable or report.lost_chunks else 0


def main() -> int:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("invite-admin", help="create an invite for an admin account")
    commands.add_parser("repair", help="check every piece and rebuild missing or bad ones")
    command = {"invite-admin": invite_admin, "repair": repair_pieces}[parser.parse_args().command]
    return asyncio.run(command())


if __name__ == "__main__":
    raise SystemExit(main())
