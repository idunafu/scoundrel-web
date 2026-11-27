"""Use AlphaScoundrel to generate expected observations for browser replays."""

import json
from dataclasses import asdict
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parents[1]
PROJECT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT.parent / "AlphaScoundrel"
DEALS = (
    Path(sys.argv[2])
    if len(sys.argv) > 2
    else PROJECT / "dist/all-policies-52003/solvable-unsolved-deals.json"
)
sys.path.insert(0, str(PROJECT / "src"))
from scoundrel import SKIP_ROOM, Simulator


def observe(game):
    state = game.observe()
    return {
        **asdict(state),
        "legal_actions": game.legal_actions(),
        "done": state.done,
        "won": state.won,
    }


def card_piles(game, avoided_ids):
    state = game.snapshot()
    return {
        "discard": state.discard,
        "avoided": [card for card in state.dungeon if card in avoided_ids],
        "dungeon": state.dungeon,
    }


def replay(deal_id, deck, actions):
    game = Simulator(deck=deck)
    avoided_ids = set()
    observations = [observe(game)]
    piles = [card_piles(game, avoided_ids)]
    for turn, action in enumerate(actions, start=1):
        if action not in game.legal_actions():
            raise AssertionError(f"{deal_id}, turn {turn}, illegal action {action} in Python")
        if action == SKIP_ROOM:
            avoided_ids.update(game.observe().room)
        game.step(action)
        observations.append(observe(game))
        piles.append(card_piles(game, avoided_ids))
    return {"id": deal_id, "deck": deck, "actions": actions, "observations": observations, "piles": piles}


def main():
    public = json.loads((ROOT / "docs/puzzles.json").read_text())
    source = json.loads(DEALS.read_text())
    refs = {deal["episode"]: deal for deal in source["deals"]}
    assert len(refs) == len(source["deals"]) == len(public["puzzles"]) == 116
    assert public["schema_version"] == 1 and public["seed"] == source["seed"] == 52003
    assert set(refs) == {puzzle["id"] for puzzle in public["puzzles"]}

    deals = []
    for puzzle in public["puzzles"]:
        deal_id, deck = puzzle["id"], puzzle["deck"]
        ref = refs[deal_id]
        assert len(deck) == 44 and deck == ref["deck"], f"Deck mismatch for #{deal_id}"
        trace = replay(deal_id, deck, ref["known_deck_winning_actions"])
        assert trace["observations"][-1]["won"], f"No reference win for #{deal_id}"
        deals.append(trace)

    # The published winning paths do not cover all terminal cases.
    edges = [
        replay("empty-dungeon-skip", [1, 2, 3, 4], [8, 0, 1, 2, 3]),
        replay("full-health-potion-bonus", [1, 36, 37, 38], [0, 1, 2, 3]),
        replay("defeat-with-monster-left", [13, 12, 11], [0, 1]),
        replay("zero-score-defeat", [13, 2, 3], [0, 1, 2]),
    ]
    json.dump({"deals": deals, "edges": edges}, sys.stdout, separators=(",", ":"))


if __name__ == "__main__":
    main()
