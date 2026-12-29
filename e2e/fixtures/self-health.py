"""A throwaway Self-Health for the e2e node, with records for its two accounts.

Usage: self-health.py <port> <admin_login> <admin_password> <member_login> <member_password>

Runs only under the e2e node's temporary HOME. Every path is given explicitly,
so neither Self-Health's personal `local.py` nor the old data beside its code
is read. No agent runs: what they would have written is seeded.
"""
from dataclasses import replace
import json
import os
from datetime import datetime, timedelta
from pathlib import Path
import sqlite3
import sys
import tempfile

HOME = Path.home().resolve()
if HOME.parent != Path(tempfile.gettempdir()).resolve() or not HOME.name.startswith("jot-e2e-rhizome-"):
    raise SystemExit(f"Refusing to run outside an e2e HOME: {HOME}")

import self_health.config as health_config  # noqa: E402


def no_local_config():
    raise AssertionError("The personal configuration must not be read")


health_config._load_local_override = no_local_config

from rhizome.account_authors import setup_account_author  # noqa: E402
from rhizome.config import RhizomeConfig  # noqa: E402
from rhizome.speaker_accounts import AccountService  # noqa: E402
from self_health.app import create_app  # noqa: E402
from self_health.protocols import ProtocolStore  # noqa: E402
from self_health.report_storage import atomic_write, report_directory, report_store_id  # noqa: E402

CONVERSATION = "jot-health-conversation"
NOW = datetime.now()


def ago(days, hour=9):
    """A local time stamp without a zone, as Self-Health writes them."""
    return (NOW - timedelta(days=days)).replace(hour=hour, minute=0, second=0, microsecond=0).isoformat()


def reading(db, tag, value, days, **extra):
    chart = db.execute("SELECT chart_defaults_json FROM trackables WHERE tag=?", (tag,)).fetchone()
    row = dict(type="statement", speaker="nurse", timestamp=ago(days), tag=tag, value=str(value), r=None,
               evaluate_at=None, reasoning="As said.", verity=0.9, valence=0, chart_json=chart[0] if chart else "{}")
    row.update(extra)
    db.execute(
        "INSERT INTO trackable_logs (type,speaker,timestamp,tag,value,r,evaluate_at,reasoning,verity,valence,chart_json) "
        "VALUES (:type,:speaker,:timestamp,:tag,:value,:r,:evaluate_at,:reasoning,:verity,:valence,:chart_json)", row)


def seed_member(storage, scope):
    prediction = dict(tag=["fiber", "weight"], value=[30, -2], reasoning="Fiber fills, and steadies the appetite.",
                      evaluate_at=ago(0)[:10], verity=0.6, valence=0.3)
    link = dict(tag=["caffeine", "stress"], r=0.74, reasoning="Both were high on the same four days.", verity=0.6, valence=-0.2)
    with storage.execution(scope) as config:
        with sqlite3.connect(config.trackables_db) as db:
            for days in range(28, 0, -3):
                reading(db, "weight", round(176.4 - (28 - days) * 0.07 + (days % 2) * 0.4, 1), days)
            for days, value in [(9, 5), (7, 6), (5, 6), (3, 7), (2, 6), (1, 7)]:
                reading(db, "mood", value, days)
            for days, value in [(12, 18), (10, 22), (8, 26), (6, 24), (4, 28), (2, 26)]:
                reading(db, "fiber", value, days)
            reading(db, "caffeine", 180, 4)
            reading(db, "heartRate", 64, 20)
            reading(db, json.dumps(prediction["tag"]), json.dumps(prediction["value"]), 14, type="prediction",
                    speaker="doctor", evaluate_at=prediction["evaluate_at"], reasoning=prediction["reasoning"], chart_json="{}")
            reading(db, json.dumps(link["tag"]), None, 14, type="question", speaker="doctor", r=link["r"],
                    reasoning=link["reasoning"], chart_json="{}")
            payload = dict(type="statement", speaker="nurse", timestamp=ago(1), tag="bloodOxygen", value="97",
                           reasoning="You read it off the clip this morning.", verity=0.95, valence=0.1,
                           references_json="[]", visualization="readings",
                           chart_json=db.execute("SELECT chart_defaults_json FROM trackables WHERE tag='bloodOxygen'").fetchone()[0])
            db.execute("INSERT INTO nurse_stakes (id,conversation_id,kind,status,payload_json,context_json,created_at) VALUES (?,?,?,?,?,?,?)",
                       ("e2e-reading", CONVERSATION, "trackable", "pending", json.dumps(payload),
                        json.dumps({"nurse_conversation_id": CONVERSATION}), (NOW - timedelta(days=1)).astimezone().isoformat()))
            # And one to put away.
            other = {**payload, "tag": "heartRate", "value": "61", "reasoning": "You counted it at rest."}
            db.execute("INSERT INTO nurse_stakes (id,conversation_id,kind,status,payload_json,context_json,created_at) VALUES (?,?,?,?,?,?,?)",
                       ("e2e-put-away", CONVERSATION, "trackable", "pending", json.dumps(other),
                        json.dumps({"nurse_conversation_id": CONVERSATION}), NOW.astimezone().isoformat()))
        path = report_directory(config) / "e2e-report.json"
        atomic_write(path, {
            "report": {
                "context_summary": "Your **weight** has eased down over four weeks, and your mood is steadier than it was.\n\nSleep is the part least is known about.",
                "predictions": [prediction], "statements": [link],
                "questions": [dict(tag="heartRate", reasoning="A resting value shows how well you recover.", verity=0.7),
                              dict(tag="sleepHours", reasoning="Sleep may explain the calmer days.", verity=0.6)]},
            "metadata": {"timestamp": ago(3), "model_run_id": "e2e-doctor", "store_id": report_store_id(config)},
            "persistence": {"status": "saved"}})
        store = ProtocolStore()
        store.submit(run_id="e2e-specialist", parent="health_mark_1", mode="balanced", notes="", inference={}, result={
            "outcome": "updated", "rationale": "First account.", "change_log": "- Describes four weeks of weight and mood",
            "case_study": "# Your story\n\nOver four weeks weight eased down while fiber rose, and mood grew steadier.",
            "doctor_guidance": "Watch sleep.", "nurse_guidance": "Ask about sleep.",
            "evidence": [{"label": "Weight readings", "sources": [{"kind": "trackable", "reference": "1"}]}], "open_questions": []})


def seed_admin(storage, scope):
    with storage.execution(scope) as config, sqlite3.connect(config.trackables_db) as db:
        for days in (3, 2, 1):
            reading(db, "peakFlow", 777, days)


def thought(accounts, account, text):
    speaker = account["speaker"]
    accounts.datastore.fourthought.create({
        "thought": text, "type": "reflection", "tier": "private", "domain": "health", "verity": 0.9, "valence": 0.2,
        "speaker_id": speaker["speaker_id"], "username": speaker["display_name"], "user_id": speaker["speaker_id"],
        "interface": "jot", "timestamp": ago(1)})


def nurse_thought(node, accounts, account, text):
    """What the account's own Nurse recorded, by the writer Self-Health gives it."""
    author = setup_account_author(node, "self-health", account["speaker"]["speaker_id"], "nurse", "nurse", account_service=accounts)
    accounts.datastore.fourthought.create({
        "thought": text, "type": "statement", "tier": "private", "domain": "health", "verity": 0.9, "valence": 0.1,
        "speaker_id": author["author_speaker_id"], "username": author["author_display_name"], "user_id": author["author_speaker_id"],
        "interface": "self_health_nurse", "timestamp": ago(2)})


def main(port, admin_login, admin_password, member_login, member_password):
    data = HOME / ".self-health"
    node = RhizomeConfig.from_env()
    config = health_config.SelfHealthConfig(
        trackables_db=str(data / "data" / "trackables.db"), assessments_dir=str(data / "data" / "assessments"),
        reports_dir=str(data / "data" / "reports"), inference_state_dir=str(data / "inference"),
        fourthought_db=node.fourthought_db or str(HOME / ".rhizome" / "fourthought.db"))
    for path in (config.trackables_db, config.assessments_dir, config.reports_dir, config.inference_state_dir, config.fourthought_db):
        if not Path(path).resolve().is_relative_to(HOME):
            raise SystemExit(f"Refusing a path outside the e2e HOME: {path}")
    (data / "data").mkdir(parents=True, exist_ok=True)
    accounts = AccountService.from_env()
    app = create_app(config, account_service=accounts, account_data_root=str(data / "accounts"))
    storage = app.extensions["self_health_account_storage"]
    for login, password, seed, text in [
        (member_login, member_password, seed_member, "Slept seven hours, and woke up calm."),
        (admin_login, admin_password, seed_admin, "Administrator's own headache."),
    ]:
        account, token = accounts.authenticate(login, password)
        storage.provision(account["account"]["account_id"])
        scope = storage.resources.authorize(token)
        storage.initialize(scope)
        seed(storage, scope)
        thought(accounts, account, text)
    member, _ = accounts.authenticate(member_login, member_password)
    nurse_thought(replace(node, fourthought_db=config.fourthought_db), accounts, member, "Walked to work and felt better for it.")
    app.run(host="127.0.0.1", port=int(port), debug=False, threaded=True)


if __name__ == "__main__":
    main(*sys.argv[1:6])
