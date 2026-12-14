"""Creates the e2e node's accounts in the datastore under the current HOME.

Usage: seed.py <admin_login> <admin_password> <member_login> <member_password>
"""
import sys

from rhizome.accounts import create_admin
from rhizome.speaker_accounts import AccountService


def main(admin_login, admin_password, member_login, member_password):
    create_admin(admin_login, admin_password)
    AccountService().create_account(
        member_login,
        member_login,
        member_password,
        authority="speaker",
        grants={"stake": True, "use_agents": True, "use_local_models": True, "use_paid_models": True},
    )


if __name__ == "__main__":
    main(*sys.argv[1:5])
