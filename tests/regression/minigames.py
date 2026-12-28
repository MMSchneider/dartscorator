# Dart Scorator - Your darts night, on the big screen.
# Copyright (C) 2026 Mike Schneider
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""Verify Arcade and Royale gameplay, keypad input and checkpoint recovery against the native Node web app."""

import argparse
import json
import os
import socket
import sqlite3
import subprocess
import tempfile
from contextlib import closing
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from support import create_player, eventually, post


def verify_minigames(browser, origin, api, players):
    """Play one Power Pull through the dashboard and recover its undone final throw."""
    assert post(api, "/php/save_selected_players.php", [{"id": player} for player in players[:2]]) == {"success": True}
    errors = []
    with browser.new_context(base_url=origin) as desktop, browser.new_context(
        base_url=origin, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True
    ) as remote:
        page = desktop.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto("/index.html", wait_until="domcontentloaded")
        page.wait_for_function("() => document.querySelectorAll('#arcade-game option').length === 36")
        page.locator("#game-type").select_option("arcade")
        page.locator("#arcade-game").select_option("powerPull")
        page.locator("#arcade-minigames-open").click()
        expect(page.locator("#minigameSettingsModal")).to_be_visible()
        report = {"kind": "royale-simulation", "main": {"games": 100000, "minigames": {
            "played": 100, "skipped": 0, "games": [{"key": "powerPull", "played": 100,
                "draws": 2, "avgThrows": 20, "maxThrows": 40, "firstSeatWinRate": 0.5,
                "pointsAwarded": 490, "pointsTaken": 0}],
        }}}
        page.locator("#minigame-report").set_input_files({
            "name": "simulation.json", "mimeType": "application/json", "buffer": json.dumps(report).encode()
        })
        expect(page.locator("#minigame-report-output tr").last).to_contain_text("Power Pull")
        page.locator("#minigame-entry").select_option("powerPull")
        expect(page.locator(".minigame-admin-art svg")).to_be_visible()
        page.locator("[name='params.winDistance']").fill("20")
        page.locator("[name='params.fast']").check()
        page.locator("#minigame-test").click()
        page.locator("#minigame-test-stage").get_by_role("button", name="Ready").click()
        page.locator("[data-test-dart='20']").click()
        expect(page.locator("#minigame-test-stage")).to_have_attribute("data-stage", "done")
        page.locator("#minigame-save").click()
        expect(page.locator("#minigameSettingsModal")).to_be_hidden()
        page.locator("#start-game-button").click()
        page.wait_for_url("**/game.html?new=1")
        page.wait_for_function("() => gameData?.royale?.mini?.m.stage === 'intro'")
        assert page.evaluate("gameData.gameType === 'arcade' && gameData.royale.config.arcade.rounds === 1 && gameData.royale.mini.m.params.winDistance === 20")
        expect(page.locator("#royaleMinigameDialog")).to_be_visible()
        expect(page.locator("#ryMiniStage .mg-card-art svg")).to_be_visible()
        assert page.locator("#royaleMinigameDialog").bounding_box()["height"] >= page.viewport_size["height"] - 4
        page.locator("#ryMiniActions summary").click()
        page.locator("#ryMiniActions [data-act='mini-cancel']").click()
        confirm = page.get_by_role("dialog", name="Confirmation")
        expect(confirm).to_be_visible()
        confirm.get_by_role("button", name="Cancel", exact=True).click()
        expect(page.locator("#royaleMinigameDialog")).to_be_visible()
        page.locator("#ryMiniActions summary").click()
        page.locator("#ryMiniKeypadToggle").click()
        expect(page.locator("#ryMiniKeypad #buttonContainer")).to_be_visible()
        page.locator("#ryMiniKeypadToggle").click()

        keypad = remote.new_page()
        keypad.on("pageerror", lambda error: errors.append(str(error)))
        keypad.goto("/keypad.html", wait_until="domcontentloaded")
        expect(keypad.locator("#ok-action")).to_contain_text("Ready", timeout=20000)
        display = remote.new_page()
        display.on("pageerror", lambda error: errors.append(str(error)))
        display.goto("/display.html", wait_until="domcontentloaded")
        expect(display.locator("#ry-display")).to_contain_text("Power Pull", timeout=20000)
        keypad.locator("#ok-action").tap()
        page.wait_for_function("() => gameData.royale.mini.m.stage === 'play'")
        page.evaluate("processKeypadData('J')")
        page.wait_for_function("() => gameData.royale.mini.m.done")
        assert page.evaluate("gameData.royale.players[0].banked === 5")
        # A short viewport scrolls the result above a separate Continue row.
        page.set_viewport_size({"width": 844, "height": 390})
        outcome = page.locator("#ryMiniStage .mg-done-content")
        continue_button = page.locator("#ryMiniStage [data-act='continue']")
        expect(continue_button).to_be_in_viewport()
        body_bounds = outcome.bounding_box()
        assert body_bounds["y"] + body_bounds["height"] <= continue_button.bounding_box()["y"]
        expect(page.locator("#ryToast")).to_be_hidden()
        expect(keypad.locator("#ok-action")).to_contain_text("Continue", timeout=20000)
        keypad.locator(".actions [data-key='Q']").tap()
        page.wait_for_function("() => !gameData.royale.mini.m.done")
        assert page.evaluate("gameData.royale.players[0].banked === 0")

        # A fresh visit without ?new=1 resumes the current checkpoint and its redo history.
        page.evaluate("() => window.DartScoratorSaveBeforeExit()")
        page.goto("/game.html?resume=1", wait_until="domcontentloaded")
        page.wait_for_function("() => gameData?.royale?.mini?.m.stage === 'play'")
        expect(keypad.locator("#keypad-redo")).to_be_enabled(timeout=20000)
        keypad.locator("#keypad-redo").tap()
        page.wait_for_function("() => gameData.royale.mini.m.done && gameData.royale.players[0].banked === 5")
        expect(keypad.locator("#ok-action")).to_contain_text("Continue", timeout=20000)
        keypad.locator("#ok-action").tap()
        page.wait_for_function("() => gameData.pendingWin === 'game' && !gameData.gameFinished")
        expect(page.locator("#royaleMinigameDialog")).to_be_hidden()
        expect(page.locator("#rv-ok")).to_be_in_viewport()
        keypad.set_viewport_size({"width": 844, "height": 390})
        notice = keypad.locator("#notice")
        expect(notice).to_contain_text("1 New game")
        notice_bounds = notice.bounding_box()
        ok_bounds = keypad.locator("#ok-action").bounding_box()
        assert (notice_bounds["x"] + notice_bounds["width"] <= ok_bounds["x"]
                or notice_bounds["y"] + notice_bounds["height"] <= ok_bounds["y"])
        assert not errors, errors
        game_id = page.evaluate("gameData.gameId")
        keypad.locator('.pad [data-key="2"]').tap()
        expect(keypad.locator("#ok-action")).to_contain_text("Main menu")
        keypad.locator("#ok-action").tap()
        page.wait_for_url("**/index.html")
        return game_id


def verify_royale_interruption(browser, origin, api, players, drawer_wins=True):
    """Draw a Duel through the hardware decoder and verify rewards and who plays after the result."""
    config = {
        "preset": "custom", "rounds": 1, "cards": {"number": 1, "miniDuel": 1},
        "minigames": {
            "opponent": "manual",
            "duelReward": "steal" if drawer_wins else "standard",
            "params": {"powerPull": {"fast": True, "winDistance": 20}},
        },
    }
    assert post(api, "/php/save_selected_players.php", [{"id": player} for player in players]) == {"success": True}
    with browser.new_context(base_url=origin, viewport={"width": 1280, "height": 800}) as scorer:
        page = scorer.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto("/index.html", wait_until="domcontentloaded")
        config["minigames"]["enabled"] = page.evaluate(
            "() => Object.fromEntries(Minigames.list().map(({ key }) => [key, key === 'powerPull']))"
        )
        assert post(api, "/php/save_settings.php", {
            "gameType": "royale", "royaleConfig": config, "bullOff": False,
        }) == {"success": True}
        page.goto("/game.html?new=1", wait_until="domcontentloaded")
        page.wait_for_function("() => gameData?.royale?.phase === 'THROW'")
        expect(page.locator(".rb-rewards")).to_contain_text("Points added to pot")
        for label in ("Single 20 +1", "Double 20 +2", "Triple 20 +3"):
            expect(page.locator(".rb-rewards")).to_contain_text(label)
        display = scorer.new_page()
        display.set_viewport_size({"width": 1920, "height": 1080})
        display.goto("/display.html")
        expect(display.locator("#ry-display .rb-rewards")).to_contain_text("Double 20 +2")
        display.close()
        with browser.new_context(base_url=origin, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True) as phone:
            keypad = phone.new_page()
            keypad.goto("/keypad.html")
            expect(keypad.locator(".finish")).to_contain_text("Triple 20 +3")
        # Script the Continue deck while keeping the real DartPad decoder, engine and views.
        page.evaluate("""drawerWins => {
            const r = gameData.royale;
            r.deck = ['miniDuel', 'number:20', 'shield'];
            if (drawerWins) r.players[1].banked = 5;
            processKeypadData('J');
        }""", drawer_wins)
        page.wait_for_function("() => gameData.royale.phase === 'DECISION'")
        expect(page.locator(".rb-rewards")).to_have_count(0)
        page.evaluate("processKeypadData('R'); processKeypadData('R')")
        expect(page.locator(".rb-card")).to_have_attribute("data-type", "shield")
        expect(page.locator(".rb-pot .rb-protection")).to_have_text("Shield")
        assert page.evaluate("gameData.royale.players[0].stats.continues === 1 && gameData.royale.darts === 1")
        page.wait_for_function("() => performance.now() - gameData._lastKeypadDecision.at > 250")
        page.evaluate("processKeypadData('R'); processKeypadData('1')")
        assert page.evaluate("gameData.royale.pot === 1 && !gameData.royale.players[0].shield && gameData.royale.players[0].stats.shieldsUsed === 1")
        before = page.evaluate("() => { const r = gameData.royale; return [r.current, r.pot, r.level, r.streak]; }")
        page.evaluate("processKeypadData('R')")
        page.wait_for_function("() => gameData.royale.phase === 'CHOOSE_OPPONENT'")
        page.evaluate("processKeypadData", "2" if drawer_wins else "3")
        expect(page.locator("#ryMiniStage .mg-card-art svg")).to_be_visible()
        page.evaluate("processKeypadData('R')")
        if not drawer_wins:
            page.evaluate("processKeypadData('M')")
        page.evaluate("processKeypadData('J')")
        page.wait_for_function("() => gameData.royale.mini.m.done")
        if not drawer_wins:
            expect(page.locator("#ryMiniStage .mg-outcome")).to_contain_text("loses the pot (1) and ends their turn")
            page.evaluate("processKeypadData('R'); processKeypadData('R')")
            expect(page.locator("#royaleMinigameDialog")).to_be_hidden()
            expect(page.locator('[data-act="bank"]')).to_have_count(0)
            assert page.evaluate("""() => {
                const r = gameData.royale;
                return [r.current, r.phase, r.pot, r.darts, r.players[2].banked];
            }""") == [1, "THROW", 0, 4, 5]
            assert not errors, errors
            return
        expect(page.locator("#ryMiniStage .mg-res.is-winner .mg-res-person .rb-transfer")).to_have_text("+5")
        expect(page.locator("#ryMiniStage .mg-res.is-loser .mg-res-person .rb-transfer")).to_have_text("−5")
        page.evaluate("processKeypadData('R')")
        page.wait_for_function("() => gameData.royale.phase === 'DECISION'")
        assert page.evaluate("() => { const r = gameData.royale; return [r.current, r.pot, r.level, r.streak]; }") == before
        assert page.evaluate("gameData.royale.players[0].banked") == 5
        expect(page.locator('.rb-player[data-p="0"] .rb-transfer')).to_have_text("+5")
        expect(page.locator('.rb-player[data-p="1"] .rb-transfer')).to_have_text("−5")
        expect(page.locator('[data-act="bank"]')).to_contain_text("BANK 1")
        expect(page.locator('[data-act="continue"]')).to_be_visible()
        page.evaluate("processKeypadData('0'); processKeypadData('0')")
        expect(page.locator(".rb-transfer")).to_have_count(0)
        assert page.evaluate("gameData.royale.current === 1 && gameData.royale.darts === 3 && gameData.royale.players[1].stats.darts === 0")
        page.wait_for_function("() => performance.now() - gameData._lastKeypadDecision.at > 250")
        page.evaluate("processKeypadData('0'); processKeypadData('M')")
        assert page.evaluate("gameData.royale.events.filter(e => e.type === 'dart').slice(-2).every((e, i) => e.dart.n === [10, 0][i])")
        page.wait_for_function("() => gameData.pendingWin === 'game' && !gameData.gameFinished")
        page.evaluate("processKeypadData('2'); processKeypadData('R')")
        page.wait_for_url("**/index.html")
        assert not errors, errors


def verify_royale_gift(browser, origin, api, players):
    """Verify Gift, Steal and Thief on both boards, including the actual signed transfers."""
    config = {"rounds": 2, "reward": {"base": 5}, "minigames": {"frequency": "off"}}
    assert post(api, "/php/save_selected_players.php", [{"id": player} for player in players]) == {"success": True}
    assert post(api, "/php/save_settings.php", {
        "gameType": "royale", "royaleConfig": config, "bullOff": False,
    }) == {"success": True}
    with browser.new_context(base_url=origin, viewport={"width": 1280, "height": 800}) as scorer:
        page = scorer.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto("/game.html?new=1", wait_until="domcontentloaded")
        page.wait_for_function("() => gameData?.royale?.phase === 'THROW'")
        page.evaluate("""() => {
            const r = gameData.royale;
            r.deck = ['number:7', 'thief', 'steal10', 'number:20', 'gift'];
            r.players.forEach((p, i) => { p.banked = [20, 4, 1][i]; });
            processKeypadData('1234567890ABCDEFGHIJ'[r.challenge.target - 1]);
        }""")
        expect(page.locator('[data-act="bank"]')).to_contain_text("BANK 5")
        page.evaluate("processKeypadData('R')")
        expect(page.locator('.rb-card[data-type="gift"]')).to_contain_text("Give up to 10 pot points")
        expect(page.locator('.rb-events [data-type="gift"]')).to_contain_text("gives 5 to ZZ Arcade Three")
        expect(page.locator(".rb-target")).to_contain_text("No points to bank")
        expect(page.locator('[data-act="bank"]')).to_have_count(0)
        assert page.evaluate("gameData.royale.players.map(p => p.banked)") == [20, 4, 6]
        display = scorer.new_page()
        display.set_viewport_size({"width": 1920, "height": 1080})
        display.goto("/display.html")
        for board in (page, display):
            expect(board.locator('.rb-player[data-p="0"] .rb-pname .rb-transfer.is-loss')).to_have_text("−5")
            expect(board.locator('.rb-player[data-p="2"] .rb-pname .rb-transfer.is-gain')).to_have_text("+5")
            expect(board.locator(".rb-transfer")).to_have_count(2)
        with browser.new_context(base_url=origin, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True) as phone:
            keypad = phone.new_page()
            keypad.goto("/keypad.html")
            expect(keypad.locator("#ok-label")).to_have_text("Continue")
            expect(keypad.locator('.pad [data-key="M"].off')).to_be_visible()
        page.evaluate("processKeypadData('0')")
        assert page.evaluate("() => { const r = gameData.royale; return [r.current, r.pot, r.darts, r.phase]; }") == [0, 0, 1, "DECISION"]
        page.evaluate("processKeypadData('R')")
        expect(page.locator(".rb-card")).to_have_attribute("data-type", "number")
        assert page.evaluate("gameData.royale.players.map(p => p.banked)") == [20, 4, 6]
        for board in (page, display):
            expect(board.locator(".rb-transfer")).to_have_count(0)

        page.evaluate("processKeypadData('J')")
        page.locator('#ryActions [data-act="continue"]').click()
        expect(page.locator(".rb-player.is-option")).to_have_count(2)
        expect(page.locator(".rb-transfer")).to_have_count(0)
        page.locator('.rb-player.is-option[data-p="2"]').click()
        for board in (page, display):
            expect(board.locator('.rb-player[data-p="0"] .rb-pname .rb-transfer.is-gain')).to_have_text("+6")
            expect(board.locator('.rb-player[data-p="2"] .rb-pname .rb-transfer.is-loss')).to_have_text("−6")
            expect(board.locator(".rb-transfer")).to_have_count(2)
        page.locator('#ryActions [data-act="continue"]').click()
        for board in (page, display):
            expect(board.locator('.rb-player[data-p="0"] .rb-transfer.is-loss')).to_have_text("−5")
            expect(board.locator(".rb-transfer")).to_have_count(1)
        expect(page.locator('.rb-player[data-p="2"] .rb-score-delta')).to_be_hidden()
        page.locator('#ryActions [data-act="continue"]').click()
        for board in (page, display):
            expect(board.locator(".rb-transfer")).to_have_count(0)
        assert not errors, errors


def verify_royale_draws_and_order(browser, origin, api, players):
    """Use a real shuffled deck and verify DartPad draws and turn changes against the selected roster."""
    ordered = [players[2], players[0], players[1]]
    assert post(api, "/php/save_selected_players.php", [{"id": player} for player in ordered]) == {"success": True}
    config = {
        "preset": "custom", "rounds": 3, "attempts": 1, "rotation": "random",
        "cards": {"number": 1, "shield": 1, "miniDuel": 1},
    }
    assert post(api, "/php/save_settings.php", {
        "gameType": "royale", "royaleConfig": config, "bullOff": False,
    }) == {"success": True}
    with browser.new_context(base_url=origin, viewport={"width": 1280, "height": 800}) as scorer:
        page = scorer.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto("/game.html?new=1", wait_until="domcontentloaded")
        page.wait_for_function("() => gameData?.royale?.phase === 'THROW'")
        assert page.evaluate("gameData.royale.players.map(p => p.id)") == ordered
        page.evaluate("processKeypadData('M')")
        assert page.evaluate("gameData.keyserverPayload().playerName") == "ZZ Arcade One"
        page.evaluate("processKeypadData(gameData.royale.challenge.target === 1 ? '2' : '1')")
        assert page.evaluate("gameData.keyserverPayload().playerName") == "ZZ Arcade Two"

        hit = "processKeypadData('1234567890ABCDEFGHIJ'[gameData.royale.challenge.target - 1])"
        page.evaluate(hit)
        page.evaluate("processKeypadData('0')")
        assert page.evaluate("gameData.royale.round") == 2
        assert page.evaluate("gameData.keyserverPayload().playerName") == "ZZ Arcade Three"
        page.evaluate("processKeypadData('M')")
        assert page.evaluate("gameData.keyserverPayload().playerName") == "ZZ Arcade One"

        page.evaluate(hit)
        assert sorted(page.evaluate("gameData.royale.deck")) == ["miniDuel", "number:20", "shield"]
        page.evaluate("processKeypadData('R')")
        seen = set()
        for _ in range(3):
            card = page.evaluate("gameData.royale.card.type")
            seen.add(card)
            expect(page.locator(f'.rb-card[data-type="{card}"]')).to_be_visible()
            if card == "shield":
                assert page.evaluate("gameData.keyserverPayload().box1") == "SHLD"
            elif card == "number":
                page.evaluate(hit)
            else:
                page.evaluate("processKeypadData('3')")
                expect(page.locator("#royaleMinigameDialog")).to_be_visible()
                assert page.evaluate("gameData.keyserverPayload().box1") == "DUEL"
                page.evaluate("gameData.miniCancel(); gameData.miniContinue()")
            if {"shield", "miniDuel"} <= seen:
                break
            page.locator('[data-act="continue"]').click()
        assert {"shield", "miniDuel"} <= seen
        assert not errors, errors


def verify_royale_feedback(browser, origin, api, players):
    """Animate turn outcomes and used protections with either browser motion preference."""
    assert post(api, "/php/save_selected_players.php", [{"id": player} for player in players]) == {"success": True}
    assert post(api, "/php/save_settings.php", {
        "gameType": "royale", "royaleConfig": {"rounds": 3, "attempts": 1}, "bullOff": False,
    }) == {"success": True}
    for motion in ("no-preference", "reduce"):
        with browser.new_context(base_url=origin, reduced_motion=motion) as scorer:
            page = scorer.new_page()
            page.goto("/game.html?new=1", wait_until="domcontentloaded")
            page.wait_for_function("() => gameData?.royale?.phase === 'THROW' && document.getElementById('ryFx')")
            assert page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches") == (motion == "reduce")
            effect = page.locator("#ryFx")
            page.evaluate("""() => {
                processKeypadData('1234567890ABCDEFGHIJ'[gameData.royale.challenge.target - 1]);
                processKeypadData('0');
            }""")
            expect(effect).to_be_visible()
            expect(effect).to_contain_text("banks 1")
            expect(effect).to_have_css("animation-name", "ry-fx")

            page.evaluate("processKeypadData('M')")
            expect(effect).to_contain_text("busts")
            expect(effect).to_be_visible()
            expect(effect).to_have_css("animation-name", "ry-fx")
            expect(effect).to_be_hidden()

            page.evaluate("""() => {
                gameData.royale.deck = ['number:7', 'forcedPlay', 'tax', 'number:20', 'shield', 'secondChance'];
                const target = gameData.royale.challenge.target;
                gameData.handleThrow(target);
                for (let i = 0; i < 3; i++) gameData.continueTurn();
                processKeypadData('M');
            }""")
            expect(effect).to_have_class("ry-fx is-on fx-secondChance")
            expect(effect).to_contain_text("uses Second Chance and gets one more dart")
            expect(effect).to_have_css("animation-name", "ry-fx")
            assert page.evaluate("gameData.royale.phase") == "THROW"
            page.evaluate("processKeypadData('M')")
            expect(effect).to_have_class("ry-fx is-on fx-shieldUsed")
            expect(effect).to_contain_text("the shield saves the pot")
            expect(effect).to_have_css("animation-name", "ry-fx")
            assert page.evaluate("gameData.royale.pot") == 1
            page.evaluate("gameData.continueTurn()")
            expect(page.locator(".rb-pot .rb-score-delta")).to_have_text("−1")
            expect(page.locator(".rb-pot-value")).to_have_text("0")
            expect(page.locator(".ry .rb-card-big")).to_have_text("−3")
            page.evaluate("gameData.continueTurn(); gameData.continueTurn(); processKeypadData('7')")
            expect(effect).to_have_class("ry-fx is-on fx-forcedPlayCleared")
            expect(effect).to_contain_text("cleared Forced Play")
            expect(effect).to_have_css("animation-name", "ry-fx")

            page.evaluate("""() => {
                const r = gameData.royale;
                const opponent = r.players[(r.current + 1) % r.players.length];
                opponent.banked = 4;
                opponent.lock = true;
                r.deck.push('steal5');
                gameData.continueTurn();
            }""")
            expect(effect).to_have_class("ry-fx is-on fx-lockHeld")
            expect(effect).to_contain_text("The lock protects")
            expect(effect).to_have_css("animation-name", "ry-fx")
            expect(page.locator(".rb-transfer")).to_have_count(0)


def verify_royale_score_cards(browser, origin, api, players):
    """Verify score cues, offline card icons and footer containment at desktop and phone sizes."""
    assert post(api, "/php/save_selected_players.php", [{"id": player} for player in players]) == {"success": True}
    assert post(api, "/php/save_settings.php", {
        "gameType": "royale", "royaleConfig": {"rounds": 3, "attempts": 1, "reward": {"base": 8}}, "bullOff": False,
    }) == {"success": True}
    with browser.new_context(base_url=origin, viewport={"width": 1600, "height": 900}, reduced_motion="reduce") as scorer:
        scorer.route("**/font-awesome/**", lambda route: route.abort())
        page = scorer.new_page()
        page.goto("/game.html?new=1", wait_until="domcontentloaded")
        page.wait_for_function("() => gameData?.royale?.phase === 'THROW' && document.querySelector('.rb-pot-panel')")
        card = page.locator(".ry .rb-card")
        icon = card.locator("svg.rb-card-icon")
        expect(icon).to_be_visible()
        expect(card.locator(".rb-card-big")).to_have_text(str(page.evaluate("gameData.royale.challenge.target")))
        target_width = icon.bounding_box()["width"]
        assert target_width >= 45
        page.evaluate("""() => {
            gameData.royale.deck = ['shield', 'gift', 'tax', 'bonus:8'];
            gameData.handleThrow(gameData.royale.challenge.target);
        }""")
        panel = page.locator(".rb-pot-panel")
        pot = page.locator('[data-ry-score="pot"]')
        pot_value = pot.locator(".rb-pot-value")
        recipient = page.locator('[data-ry-score="1"]')
        recipient_name = page.locator('.rb-player[data-p="1"] .rb-pname')
        recipient_badge = recipient_name.locator(".rb-transfer")
        wide_card = card.bounding_box()
        wide_panel = panel.bounding_box()
        assert wide_panel["x"] < wide_card["x"]
        assert 0.9 < wide_card["width"] / wide_panel["width"] < 1.1
        assert page.evaluate("""() => {
            gameData.continueTurn();
            return document.querySelector('.rb-pot-value').textContent;
        }""") == "8"
        expect(pot).to_have_attribute("data-change", "gain")
        expect(pot.locator(".rb-score-delta")).to_have_text("+8")
        expect(pot_value).to_have_text("16")
        page.locator('[data-act="continue"]').click()
        expect(pot).to_have_attribute("data-change", "loss")
        expect(card.locator(".rb-card-big")).to_have_text("−3")
        expect(pot.locator(".rb-score-delta")).to_have_text("−3")
        expect(pot_value).to_have_text("13")
        page.locator('[data-act="continue"]').click()
        expect(pot.locator(".rb-score-delta")).to_have_text("−10")
        expect(recipient_badge).to_have_text("+10")
        expect(recipient.locator(".rb-score-delta")).to_be_hidden()
        pot_delta = pot.locator(".rb-score-delta").bounding_box()
        pot_digits = pot_value.bounding_box()
        assert pot_delta["x"] >= pot_digits["x"] + pot_digits["width"]
        expect(recipient.locator(".rb-banked")).to_have_text("10")
        expect(pot_value).to_have_text("3")
        expect(recipient).not_to_have_attribute("data-change", "gain")
        expect(recipient_badge).to_be_visible()

        footer = card.locator(".rb-card-text")
        expect(footer).to_have_text("Give up to 10 pot points to the lowest-scoring opponent")
        for width, height in ((1600, 900), (1024, 600), (390, 844)):
            page.set_viewport_size({"width": width, "height": height})
            face, text = card.bounding_box(), footer.bounding_box()
            assert face["x"] <= text["x"] < text["x"] + text["width"] <= face["x"] + face["width"] + 1
            assert face["y"] <= text["y"] < text["y"] + text["height"] <= face["y"] + face["height"] + 1
            assert footer.evaluate("(el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1")
            name, badge = recipient_name.bounding_box(), recipient_badge.bounding_box()
            assert name["x"] <= badge["x"] < badge["x"] + badge["width"] <= name["x"] + name["width"] + 1
        page.locator('[data-act="continue"]').click()
        expect(recipient_badge).to_have_count(0)
        expect(panel.locator(".rb-protection")).to_have_text("Shield")
        expect(card).to_have_attribute("data-type", "shield")
        expect(card.locator(".rb-card-big")).to_have_count(0)
        expect(icon).to_be_visible()
        mobile_icon = icon.bounding_box()
        assert mobile_icon["width"] >= 65
        assert mobile_icon["y"] + mobile_icon["height"] <= footer.bounding_box()["y"] + 1
        page.set_viewport_size({"width": 1600, "height": 900})
        assert icon.bounding_box()["width"] >= target_width * 1.8
        page.evaluate("gameData.undo()")
        expect(pot_value).to_have_text("3")
        expect(recipient_badge).to_have_text("+10")
        page.evaluate("() => window.DartScoratorSaveBeforeExit()")
        page.goto("/game.html?resume=1", wait_until="domcontentloaded")
        expect(recipient_badge).to_have_text("+10")


def main():
    """Start the compiled native app with isolated data and run both browser flows."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--node", default="node", help="Path to the project's Node.js executable")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory(prefix="dartscorator-minigames-") as directory, sync_playwright() as playwright:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        origin = f"http://127.0.0.1:{port}"
        path = Path(directory)
        database = path / "game.db"
        environment = os.environ | {
            "DARTSCORATOR_DB_PATH": str(database),
            "DARTS_DATA_DIR": directory,
            "DARTS_SOUND_LIBRARY_DIR": str(path / "sounds"),
            "DARTSCORATOR_CORE_HOST": "127.0.0.1",
            "DARTSCORATOR_CORE_PORT": str(port),
            "DARTSCORATOR_PUBLIC_WEB": "1",
        }
        with (path / "server.log").open("w+", encoding="utf-8") as log:
            server = subprocess.Popen(
                [args.node, "dist/core/src/server/main.js"], cwd=root, env=environment, stdout=log, stderr=log
            )
            try:
                api = playwright.request.new_context(base_url=origin)

                def healthy():
                    """Check the disposable HTTP listener while the app migrates the database."""
                    try:
                        return api.get("/api/health", timeout=1000).ok
                    except Exception:
                        return False

                eventually(healthy, bool, "native health check")
                browser = playwright.chromium.launch()
                try:
                    players = [create_player(api, f"ZZ Arcade {name}") for name in ("One", "Two", "Three")]
                    game_id = verify_minigames(browser, origin, api, players)

                    def journal():
                        """Read the Arcade result after the scorer's asynchronous finish request."""
                        with closing(sqlite3.connect(database)) as conn:
                            row = conn.execute("SELECT records FROM royale_minigame_records WHERE game_id = ?", (game_id,)).fetchone()
                        return json.loads(row[0]) if row else None

                    records = eventually(journal, bool, "Arcade journal committed to SQLite")
                    assert ["dart", 0, 20, "S"] in records[0]["game"]["inputs"]
                    verify_royale_interruption(browser, origin, api, players)
                    verify_royale_interruption(browser, origin, api, players, drawer_wins=False)
                    verify_royale_gift(browser, origin, api, players)
                    verify_royale_draws_and_order(browser, origin, api, players)
                    verify_royale_feedback(browser, origin, api, players)
                    verify_royale_score_cards(browser, origin, api, players)
                finally:
                    browser.close()
            except Exception:
                log.seek(0)
                print(log.read())
                raise
            finally:
                server.terminate()
                server.wait(timeout=10)
    print("Native Arcade, TV display, phone keypad, resume, archived result, and Royale gameplay and feedback passed.")


if __name__ == "__main__":
    main()
