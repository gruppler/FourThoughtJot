"""Puts thoughts in a speaker's review queue, as Iris does in chat, in the datastore under the current HOME.

Usage: propose.py <login> <thought>...

REFERENCES in the environment lists, as JSON, the ids each thought refers to.
With CONFIRM set, they are proposals of a chat that asks first (`confirm_stakes`).
"""
import asyncio
import json
import os
from pathlib import Path
import sys

from rhizome.chat_stakes import ChatStakes
from rhizome.config import get_config
from rhizome.speaker_accounts import AccountService
from rhizome.speaker_schema import local_iris_id


def main(login, *thoughts):
    # Where the server keeps it by default.
    get_config().fourthought_db = str(Path.home() / ".rhizome" / "fourthought.db")
    account = next(a for a in AccountService().list_accounts() if a["account"]["login_name"] == login)
    speaker = account["speaker"]
    if os.environ.get("CONFIRM"):
        from rhizome.stake_proposals import StakeProposals, proposals_path
        proposals = StakeProposals(proposals_path(get_config()))
        for thought in thoughts:
            proposals.create(speaker["speaker_id"], None, "speaker", {
                "thought": thought, "type": "statement", "domain": "cognicism", "tier": "local", "verity": 0.7, "valence": 0.1})
        return
    store = ChatStakes()
    context = {
        "speaker_id": speaker["speaker_id"],
        "requester_display_name": speaker["display_name"],
        "author_speaker_id": local_iris_id(get_config()),
        "author_display_name": "Iris",
        "chat_stakes_conversation": store.session(speaker["speaker_id"])["conversation_id"],
    }
    entry = {"type": "statement", "domain": "cognicism", "verity": 0.7, "valence": 0.1, "author": "speaker", "tier": "local",
             "references": json.loads(os.environ.get("REFERENCES", "[]"))}
    result = asyncio.run(store.write({"thoughts": [{**entry, "thought": t} for t in thoughts]}, context))
    if result["queued"] != len(thoughts):
        raise SystemExit(f"not queued: {result}")


if __name__ == "__main__":
    main(*sys.argv[1:])
