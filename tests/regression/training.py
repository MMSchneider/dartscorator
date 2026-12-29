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

"""Check the real start page against a disposable Node listener and its SQLite file."""

import argparse
import sqlite3
from pathlib import Path
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright


def records(database):
    """Snapshot competitive rows, including active matches and the selected match roster."""
    tables = ("game_history", "game_player_stats", "player_averages", "game_throws",
              "signature_visits", "active_games", "selected_players", "players")
    connection = sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)
    try:
        return {table: connection.execute(f"SELECT * FROM {table}").fetchall()
                for table in tables}
    finally:
        connection.close()


def verify_training(page, origin):
    """Play as a guest via touch and simulated keypad events, then correct the last dart."""
    page.add_init_script("localStorage.setItem('dartscorator-ui-language','en')")
    page.goto(origin + "/index.html", wait_until="domcontentloaded")
    expect(page.locator("#pane-match")).to_be_visible()
    page.locator("#tab-match").press("ArrowRight")
    expect(page.locator("#tr-start")).to_be_enabled()
    page.select_option("#tr-player", "0")
    page.tap('[data-section="exercise"]')
    page.tap("#tr-exercise .tr-practise")
    for key in "NOJJJ":
        page.tap(f'#tr-keys [data-key="{key}"]')
    expect(page.locator("#tr-target")).to_have_text("19")
    expect(page.locator("#tr-result")).to_contain_text("3 hits")
    page.tap("#tr-keypad")
    expect(page.locator("#tr-keys")).to_be_hidden()
    page.evaluate("DartScoratorHomeQuickActions.handleKey('Q')")
    expect(page.locator("#tr-target")).to_have_text("20")
    expect(page.locator("#tr-result")).to_be_empty()
    page.evaluate("DartScoratorHomeQuickActions.handleKey('R')")
    expect(page.locator("#tr-result")).to_contain_text("3 hits")
    page.tap("#tr-keypad")
    page.tap("#tr-pause")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#tr-start")).to_contain_text("Resume training")
    page.tap("#tr-start")
    page.context.set_offline(True)
    page.evaluate("""() => [...'QRIIIHHM'].forEach(key =>
        window.DartScoratorHomeQuickActions.handleKey(key))""")
    expect(page.locator("#tr-summary")).to_contain_text("8 hits")
    page.context.set_offline(False)
    page.tap("#tr-undo")
    expect(page.locator("#tr-target")).to_have_text("18")
    page.tap('#tr-keys [data-key="H"]')
    expect(page.locator("#tr-summary")).to_contain_text("9 hits")
    page.tap("#tr-back")
    expect(page.locator("#tr-last")).to_contain_text("9 / 9")
    if page.locator("#tr-player option").count() > 1:
        page.select_option("#tr-player", index=1)
        expect(page.locator("#tr-last")).not_to_contain_text("9 / 9")
        page.click('[data-section="insights"]')
        expect(page.locator("#tr-analysis h3").first).to_be_visible()
        page.route("**/api/training?*", lambda route: route.abort())
        page.select_option("#tr-mode", "501")
        expect(page.locator("#tr-status")).to_contain_text("Match data unavailable")
        page.unroute("**/api/training?*")
        page.click("#tr-status button")
        expect(page.locator("#tr-analysis h3").first).to_be_visible()
        expect(page.locator("#tr-mode")).to_have_value("501")
    page.click("#tab-tournament")
    expect(page.locator("#pane-tournament")).to_be_visible()
    page.go_back()
    expect(page.locator("#tr-home")).to_be_visible()
    page.click("#tab-match")
    expect(page.locator("#pane-match")).to_be_visible()


def verify_plan(page, origin):
    """Complete an edited plan using the web keypad and a separate phone through the Node relay."""
    page.add_init_script("localStorage.setItem('dartscorator-ui-language','en')")
    page.goto(origin + "/index.html#training", wait_until="domcontentloaded")
    expect(page.locator("#tr-player")).to_be_enabled()
    page.select_option("#tr-player", "0")
    expect(page.locator("#tr-minutes")).to_have_value("10")
    expect(page.locator("#tr-budget")).to_have_text("15 visits")
    # Shuffling changes the preview only. Restore must recover the same personalised plan.
    preview = page.locator(".tr-sequence").inner_text()
    for _ in range(2):
        title = page.locator("#tr-title").inner_text()
        page.tap("#tr-random")
        expect(page.locator("#tr-title")).not_to_have_text(title)
        expect(page.locator("#tr-caption")).to_have_text("Random training")
        expect(page.locator("#tr-home")).to_be_visible()
        expect(page.locator("#tr-budget")).to_contain_text("15 visits")
    page.tap("#tr-reset")
    assert page.locator(".tr-sequence").inner_text() == preview
    page.select_option("#tr-minutes", "custom")
    page.fill("#tr-custom", "0")
    page.tap("#tr-start")
    expect(page.locator("#tr-home")).to_be_visible()
    page.fill("#tr-custom", "7")
    expect(page.locator("#tr-budget")).to_have_text("9 visits")
    page.select_option("#tr-minutes", "5")
    page.tap("#tr-options summary")
    page.select_option('[data-swap="1"]', "safe")
    page.tap("#tr-start")
    for key in "JJJIIIHHH":
        page.tap(f'#tr-keys [data-key="{key}"]')
    expect(page.locator("#tr-target")).to_have_text("32")
    page.tap('#tr-keys [data-key="Q"]')
    expect(page.locator("#tr-target")).to_have_text("18")
    page.tap("#tr-pause")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#tr-start")).to_contain_text("Resume training")
    expect(page.locator("#tr-duration")).to_be_hidden()
    expect(page.locator("#tr-random")).to_be_hidden()
    page.tap("#tr-start")
    page.tap('#tr-keys [data-key="R"]')
    expect(page.locator("#tr-name")).to_contain_text("No Bust")
    phone = page.context.browser.new_page()
    try:
        phone.goto(origin + "/keypad.html", wait_until="domcontentloaded")
        for key in "NFNJNK":
            phone.locator(f'[data-key="{key}"]').first.click()
        expect(page.locator("#tr-summary")).to_contain_text("3/3 finishes")
    finally:
        phone.close()
    page.tap("#tr-undo")
    expect(page.locator("#tr-target")).to_have_text("50")
    for _ in range(3):
        page.tap('#tr-keys [data-key="M"]')
    expect(page.locator("#tr-summary")).to_contain_text("2/3 finishes")
    page.tap("#tr-repeat")
    expect(page.locator("#tr-target")).to_have_text("20")
    page.evaluate("""() => [...'JJJIIIHHHNFNJNK'].forEach(key =>
        window.DartScoratorHomeQuickActions.handleKey(key))""")
    expect(page.locator("#tr-summary")).to_contain_text("Earlier results")
    page.tap("#tr-back")
    page.tap("#tr-repeat-plan")
    expect(page.locator("#tr-name")).to_contain_text("1/2")
    page.close()


def verify_library(page, origin):
    """Exercise all drill launchers and check that retries and discarded throws do not become results."""
    page.add_init_script("localStorage.setItem('dartscorator-ui-language','en')")
    page.goto(origin + "/index.html#training", wait_until="domcontentloaded")
    expect(page.locator("#tr-player")).to_be_enabled()
    page.select_option("#tr-player", "0")
    page.tap('[data-section="exercise"]')
    expect(page.locator("[data-single]")).to_have_count(20)
    page.select_option("#tr-group", "aim")
    expect(page.locator("[data-single]")).to_have_count(8)
    page.tap('[data-single="double"]')
    expect(page.locator("#tr-target")).to_have_text("D16")
    # Repeat the very same phone POST, as after a lost response. Only one S16 should be recorded.
    request = {"action": "press", "key": "F", "press_id": uuid4().hex}
    replies = [page.request.post(origin + "/php/remote_keys.php", form=request).json() for _ in range(2)]
    assert replies[0] == replies[1] and replies[0]["ok"]
    expect(page.locator("#tr-count")).to_contain_text("1 / 9")
    for key in "MNF":
        page.tap(f'#tr-keys [data-key="{key}"]')
    expect(page.locator("#tr-target")).to_have_text("D8")
    page.tap('#tr-keys [data-key="Q"]')
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#tr-start")).to_contain_text("Resume training")
    page.tap("#tr-start")
    expect(page.locator("#tr-target")).to_have_text("D16")
    page.tap('#tr-keys [data-key="R"]')
    expect(page.locator("#tr-count")).to_contain_text("1 hit")
    page.tap("#tr-pause")
    page.tap("#tr-restart")
    page.tap(".app-message-primary")
    expect(page.locator("#tr-count")).to_contain_text("0 / 9")
    page.tap("#tr-pause")
    page.tap("#tr-abandon")
    page.keyboard.press("Escape")
    expect(page.locator("#tr-start")).to_contain_text("Resume training")
    page.tap("#tr-abandon")
    page.tap(".app-message-primary")
    expect(page.locator("#tr-status")).to_contain_text("No result saved")
    page.tap('[data-section="exercise"]')
    page.select_option("#tr-group", "all")
    ids = page.locator("[data-single]").evaluate_all("(buttons) => buttons.map(b => b.dataset.single)")
    for drill in ids:
        page.tap(f'[data-single="{drill}"]')
        count = 30 if drill in ("clock", "sprint") else 3 if drill == "sudden" else 9
        page.evaluate("""count => {for (let i=0; i<count; i++)
            window.DartScoratorHomeQuickActions.handleKey("M");}""", count)
        expect(page.locator("#tr-summary")).to_contain_text("Session complete")
        page.tap("#tr-undo")
        expect(page.locator("#tr-live")).to_be_visible()
        page.tap('#tr-keys [data-key="M"]')
        page.tap("#tr-back")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#tr-player")).to_be_enabled()
    page.tap('[data-section="exercise"]')
    page.tap('[data-single="best"]')
    page.evaluate("""() => [...'JJJIIIHHH'].forEach(key =>
        window.DartScoratorHomeQuickActions.handleKey(key))""")
    expect(page.locator("#tr-summary")).to_contain_text("Beat 0")
    page.tap("#tr-repeat")
    expect(page.locator("#tr-count")).to_contain_text("171")
    page.close()


def verify_progress(page, origin):
    """Check comparable practice results, discarded runs, player scoping and exact replay after a step."""
    page.add_init_script("localStorage.setItem('dartscorator-ui-language','en')")
    page.goto(origin + "/index.html#training", wait_until="domcontentloaded")
    expect(page.locator("#tr-player")).to_be_enabled()
    page.select_option("#tr-player", "0")
    page.tap('#tr-home nav [data-section="history"]')
    expect(page.locator("#tr-comparison")).to_contain_text("Your first result")

    def enter(keys):
        """Send a sequence through the normal home keypad handler."""
        page.evaluate("keys => [...keys].forEach(k => DartScoratorHomeQuickActions.handleKey(k))", keys)

    page.tap('[data-section="exercise"]')
    page.tap('[data-single="double"]')
    enter("FMNFMMMMMM")
    page.tap("#tr-undo")
    enter("N4")
    page.tap("#tr-back")
    expect(page.locator("#tr-comparison")).to_contain_text("Baseline recorded")
    expect(page.locator("#tr-comparison tbody tr").first).to_contain_text("1 / 3")
    page.tap("#tr-next")
    enter("NFNFNFMMMMMM")
    page.tap("#tr-back")
    expect(page.locator("#tr-comparison")).to_contain_text("2 sessions")
    expect(page.locator("#tr-comparison tbody tr").first).to_contain_text("4 / 6")
    page.tap("#tr-next")
    enter("NF")
    page.tap("#tr-pause")
    page.tap("#tr-abandon")
    page.tap(".app-message-primary")
    expect(page.locator("#tr-recent")).to_contain_text("Abandoned sessions")
    expect(page.locator("#tr-comparison tbody tr").first).to_contain_text("4 / 6")
    if page.locator("#tr-player option").count() > 1:
        page.select_option("#tr-player", index=1)
        expect(page.locator("#tr-comparison")).to_contain_text("Your first result")
        page.select_option("#tr-player", "0")
        expect(page.locator("#tr-comparison")).to_contain_text("2 sessions")
    page.tap('[data-single="minimum"]')
    for index in range(3):
        expect(page.locator("#tr-target")).to_have_text("40+")
        enter("JJMJJMJJM")
        page.tap("#tr-back" if index == 2 else "#tr-repeat")
    expect(page.locator("#tr-comparison")).to_contain_text("45 points")
    page.tap("#tr-same")
    expect(page.locator("#tr-target")).to_have_text("40+")
    page.tap("#tr-pause")
    page.reload(wait_until="domcontentloaded")
    expect(page.locator("#tr-start")).to_contain_text("Resume training")
    page.tap("#tr-start")
    expect(page.locator("#tr-target")).to_have_text("40+")
    enter("JJMJJMJJM")
    page.tap("#tr-back")
    page.tap('#tr-home nav [data-section="history"]')
    page.tap("#tr-next")
    expect(page.locator("#tr-target")).to_have_text("45+")
    enter("MMMMMMMMM")
    page.tap("#tr-back")
    expect(page.locator("#tr-comparison")).to_contain_text("Baseline recorded")
    expect(page.locator("#tr-challenge option")).to_have_count(3)
    page.select_option("#tr-challenge", label="Minimum Score · 40+")
    expect(page.locator("#tr-comparison")).to_contain_text("4 sessions")
    page.close()


def verify_dual(page, origin):
    """Alternate through a short checkout, reload, finish separately and mirror a shuffled plan."""
    page.add_init_script("localStorage.setItem('dartscorator-ui-language','en')")
    page.goto(origin + "/index.html#training", wait_until="domcontentloaded")
    page.select_option("#tr-player", "0")
    # Keep an unrelated solo draft open while committing the paired results.
    page.tap('[data-section="exercise"]')
    page.tap('[data-single="double"]')
    page.tap('#tr-keys [data-key="M"]')
    page.tap("#tr-pause")
    page.tap("#tr-dual")
    players = page.locator('[data-pick="player"]')
    choices = page.locator('[data-pick="mode"]')
    players.nth(1).select_option("0")
    expect(page.locator("#tr-pair-start")).to_be_disabled()
    players.nth(1).select_option("guest2")
    choices.first.select_option("safe")
    choices.nth(1).select_option("double")
    page.tap("#tr-pair-same")
    expect(choices.nth(1)).to_be_hidden()
    page.tap("#tr-pair-individual")
    expect(choices.nth(1)).to_have_value("double")
    page.tap("#tr-pair-start")
    target = page.locator('[data-state="active"] [data-part="target"]')

    def enter(keys):
        """Use the same dispatch as the phone and hardware bridge."""
        page.evaluate("keys => [...keys].forEach(k => DartScoratorHomeQuickActions.handleKey(k))", keys)

    # Keep throw fields below the board and wide enough for a triple on either side.
    card = page.locator('[data-state="waiting"]')
    board = card.locator('[data-part="board"]').bounding_box()
    boxes = card.locator('[data-part="boxes"]').bounding_box()
    assert boxes["y"] >= board["y"] + board["height"]
    assert boxes["width"] > card.bounding_box()["width"] * 0.8
    expect(card.locator('[data-part="feedback"]')).to_be_hidden()
    enter("NF")
    expect(target).to_have_text("D16")
    page.tap('#tr-keys [data-key="Q"]')
    expect(target).to_have_text("32")
    page.reload(wait_until="domcontentloaded")
    page.tap("#tr-pair-start")
    enter("RMMMNJMMMNK")
    expect(target).to_have_text("D4")
    expect(page.locator('[data-state="complete"]')).to_contain_text("3/3 finishes")
    page.tap("#tr-expand")
    expect(page.locator('[data-state="complete"]')).to_be_hidden()
    enter("Q")
    expect(target).to_have_text("50")
    enter("RMMM")
    page.tap("#tr-pair-undo")
    expect(target).to_have_text("D4")
    enter("M")
    page.tap("#tr-pair-save")
    page.tap("#tr-pair-same")
    choices.first.select_option("random")
    page.locator('[data-pick="minutes"]').first.fill("2")
    page.tap('#tr-pair-start')
    tasks = page.locator('[data-part="exercise"]')
    assert tasks.first.inner_text() == tasks.nth(1).inner_text()
    enter("M"*18)
    page.tap("#tr-pair-save")
    page.tap("#tr-solo")
    page.tap("#tr-start")
    expect(page.locator("#tr-count")).to_contain_text("1 / 9")
    for key, drill in [("0", "safe"), ("guest2", "double")]:
        entries = page.evaluate("key => JSON.parse(sessionStorage.getItem('dartscorator.starter.v1.'+key)).practice.progress.completed", key)
        assert len(entries) == 2 and entries[1]["groups"][0]["item"]["drill"] == drill

    # Beyond the page width cap, the board must still leave room for an unbroken target.
    page.tap("#tr-pause")
    page.tap("#tr-dual")
    page.tap("#tr-pair-individual")
    choices.first.select_option("bull")
    choices.nth(1).select_option("starter")
    page.tap("#tr-pair-start")
    page.tap("#tr-keypad")
    expect(page.locator("#tr-keys")).to_be_hidden()
    expect(target).to_have_text("Bull")
    for width, height in [(2560, 1280), (3840, 2160)]:
        page.set_viewport_size({"width": width, "height": height})
        for part in ["target", "label", "tip"]:
            for field in page.locator(f'#tr-pair-live [data-part="{part}"]').all():
                assert field.evaluate("""el => el.scrollWidth <= el.clientWidth &&
                    el.offsetHeight <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight))"""), (width, part)


def verify_coaching(page, origin):
    """Simulate slow local TTS and browser playback without requiring an installed voice or speaker."""
    page.add_init_script("""
        localStorage.setItem('dartscorator-ui-language','en');
        const original = window.fetch.bind(window);
        window.calls = [];
        window.played = [];
        window.Audio = class extends EventTarget {
            async play() { played.push(this.src); }
            pause() {}
            load() {}
            removeAttribute() {}
        };
        window.fetch = async (url, options) => {
            if (url === './php/audio/announceScoreAI.php') {
                return new Promise(resolve => calls.push({
                    signal:options.signal, text:options.body.get('text'),
                    deliver:()=>resolve(Response.json({file:'php/audio/announceScoreAI.php?clip='+'a'.repeat(32)}))
                }));
            }
            if (options?.cache === 'no-store' && url === './php/load_settings.php')
                return Response.json({speechType:'AI',speechLanguage:'English'});
            if (options?.cache === 'no-store' && url === './php/sounds.php?action=list')
                return Response.json({volume:80,name_tts_engine:'piper'});
            return original(url,options);
        };
    """)
    page.goto(origin + "/index.html#training", wait_until="domcontentloaded")
    expect(page.locator("#tr-player")).to_be_enabled()
    page.select_option("#tr-player", "0")
    expect(page.locator("#tr-speech")).not_to_be_checked()
    page.tap('[data-section="exercise"]')
    page.tap('[data-single="double"]')
    button = page.locator("#tr-voice")
    expect(button).to_have_attribute("aria-pressed", "false")
    assert page.evaluate("calls.length") == 0
    button.focus()
    page.keyboard.press("Space")
    expect(button).to_have_attribute("aria-pressed", "true")
    page.wait_for_function("calls.length === 1")
    assert page.evaluate("calls[0].text") == "Double 16."
    page.tap('#tr-keys [data-key="M"]')
    page.tap('#tr-keys [data-key="Q"]')
    assert page.evaluate("calls[0].signal.aborted")
    page.evaluate("calls[0].deliver()")
    page.tap("#tr-pause")
    expect(page.locator("#tr-speech")).to_be_checked()
    if page.locator("#tr-player option").count() > 1:
        page.select_option("#tr-player", index=1)
        expect(page.locator("#tr-speech")).not_to_be_checked()
        page.select_option("#tr-player", "0")
    page.tap("#tr-start")
    page.wait_for_function("calls.length === 2")
    page.evaluate("[...'MMMMMMMMM'].forEach(k => DartScoratorHomeQuickActions.handleKey(k))")
    expect(page.locator("#tr-summary")).to_be_visible()
    assert page.evaluate("calls[1].signal.aborted")
    page.evaluate("calls[1].deliver()")
    page.tap("#tr-repeat")
    page.wait_for_function("calls.length === 3")
    assert page.evaluate("played.length") == 0
    page.evaluate("calls[2].deliver()")
    page.wait_for_function("played.length === 1")
    page.tap("#tr-voice")
    expect(button).to_have_attribute("aria-pressed", "false")
    page.tap("#tr-pause")
    expect(page.locator("#tr-speech")).not_to_be_checked()


def verify_checkouts(page, origin):
    """Check optional guidance, evidence, replay and fixed keypad position on a phone."""
    page.add_init_script("localStorage.setItem('dartscorator-ui-language','en')")
    page.goto(origin + "/index.html#training", wait_until="domcontentloaded")
    expect(page.locator("#tr-player")).to_be_enabled()
    page.select_option("#tr-player", "0")
    page.tap('[data-section="exercise"]')
    page.tap('[data-single="double"]')
    expect(page.locator("#tr-guide")).to_be_hidden()

    def enter(keys):
        """Use physical key codes including undo, redo and misses."""
        page.evaluate("keys => [...keys].forEach(k => DartScoratorHomeQuickActions.handleKey(k))", keys)

    for i in range(4):
        enter("MMMN8N8N8MMM")
        page.tap("#tr-repeat" if i < 3 else "#tr-back")
    page.tap('[data-single="pressure"]')
    guide = page.locator("#tr-guidance")
    route = page.locator("#tr-route")
    expect(guide).to_have_value("standard")
    expect(route).to_have_text("S25 → D18")
    enter("NC")
    expect(route).to_have_text("S3 → D16")
    keys = page.locator("#tr-keys").bounding_box()
    assert keys["y"] + keys["height"] <= 800
    page.focus("#tr-pause")
    page.keyboard.press("Tab")
    expect(guide).to_be_focused()
    guide.select_option("personal")
    expect(guide).to_be_focused()
    expect(route).to_have_text("S19 → D8")
    expect(page.locator("#tr-basis")).to_contain_text("D8 12/12 · D16 0/12")
    expect(page.locator("#tr-boxes span").first).to_have_text("D13")
    enter("M")
    expect(route).to_be_empty()
    expect(page.locator("#tr-basis")).to_have_text("No finish this visit")
    assert page.locator("#tr-keys").bounding_box() == keys
    enter("QRQ")
    expect(route).to_have_text("S19 → D8")
    page.reload(wait_until="domcontentloaded")
    page.tap("#tr-start")
    expect(guide).to_have_value("personal")
    expect(route).to_have_text("S19 → D8")
    enter("J")
    expect(route).to_be_empty()
    enter("J")
    expect(route).to_have_text("S25 → D18")
    guide.select_option("off")
    expect(route).to_be_empty()
    expect(page.locator("#tr-basis")).to_be_empty()
    page.tap("#tr-pause")
    if page.locator("#tr-player option").count() < 2:
        return
    page.select_option("#tr-player", index=1)
    page.tap('[data-section="exercise"]')
    page.tap('[data-single="pressure"]')
    expect(guide).to_have_value("standard")
    guide.select_option("personal")
    enter("NC")
    expect(route).to_have_text("S3 → D16")


def verify_patterns(page, origin):
    """Compare measured counts with the selected player's bins and keep estimated samples separate."""
    page.add_init_script("localStorage.setItem('dartscorator-ui-language','en')")
    page.goto(origin + "/index.html#training", wait_until="domcontentloaded")
    expect(page.locator("#tr-player")).to_be_enabled()
    page.tap('#tr-home nav [data-section="insights"]')
    seen = set()
    for player in page.request.get(origin + "/api/training").json()["players"]:
        key = str(player["id"])
        data = page.request.get(origin + "/api/training?player=" + key).json()
        estimates = data["estimatedRepeats"]
        if not data["recorded"] or bool(estimates) in seen:
            continue
        seen.add(bool(estimates))
        page.select_option("#tr-player", "0")
        expect(page.locator(".tr-patterns")).to_have_count(0)
        page.select_option("#tr-player", key)
        page.tap(".tr-patterns > summary")
        number = page.locator("#tr-number")
        expect(number).to_have_value("20")
        for selected, fields in [("20", [5, 20, 1]), ("19", [3, 19, 7])]:
            number.focus()
            number.select_option(selected)
            expect(number).to_be_focused()
            expect(page.locator("#tr-observed span")).to_have_text([f"Number {n}" for n in fields])
            counts = [sum(b["hits"] for b in data["bins"] if b["segment"] == n) for n in fields]
            expect(page.locator("#tr-observed strong")).to_have_text([f"{n:,}" for n in counts])
        if not estimates:
            expect(page.locator("#tr-estimates")).to_have_count(0)
            continue
        expect(page.locator("#tr-estimates section")).to_have_count(len(estimates))
        expect(page.locator("#tr-estimates section").first).to_be_hidden()
        page.focus("#tr-estimates > summary")
        page.keyboard.press("Enter")
        for index, group in enumerate(estimates):
            section = page.locator("#tr-estimates section").nth(index)
            expect(section).to_be_visible()
            fields = [5, 20, 1] if group["number"] == 20 else [3, 19, 7]
            expect(section.locator("strong")).to_have_text(
                [f'{group["counts"].get(str(n), 0):,}' for n in fields])
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def verify_recommendations(page, origin):
    """Check all saved profiles with measured priorities against the live analytics response."""
    page.add_init_script("localStorage.setItem('dartscorator-ui-language','en')")
    page.goto(origin + "/index.html#training", wait_until="domcontentloaded")
    expect(page.locator("#tr-player")).to_be_enabled()
    titles = {"ladder": "Checkout Ladder", "safe": "No Bust", "minimum": "Minimum Score",
              "first": "First Blood", "nine": "Nine Darts"}
    for player in page.request.get(origin + "/api/training").json()["players"]:
        key = str(player["id"])
        data = page.request.get(origin + "/api/training?player=" + key).json()
        if not data["priorities"]:
            continue
        page.select_option("#tr-player", key)
        lead = data["priorities"][0]
        expect(page.locator("#tr-title")).to_have_text(titles[lead["drill"]])
        expect(page.locator("#tr-priorities article")).to_have_count(len(data["priorities"]))
        if lead["drill"] == "ladder":
            sample = lead["observed"]
            expect(page.locator("#tr-reason")).to_contain_text(f'{sample["total"]}/{sample["visits"]}')
            expect(page.locator("#tr-reason")).not_to_contain_text("D16")
        for i, item in enumerate(data["priorities"]):
            page.tap(f'[data-focus="{i}"]')
            expect(page.locator("#tr-name")).to_contain_text(titles[item["drill"]])
            page.evaluate("""() => [...'MMMMMMMMM'].forEach(key =>
                window.DartScoratorHomeQuickActions.handleKey(key))""")
            expect(page.locator("#tr-summary")).to_contain_text(titles[item["drill"]])
            page.tap("#tr-back")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin")
    parser.add_argument("database", type=Path)
    parser.add_argument("--channel")
    args = parser.parse_args()
    before = records(args.database)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.channel)
        verify_training(browser.new_page(has_touch=True, viewport={"width": 360, "height": 800}), args.origin)
        verify_plan(browser.new_page(has_touch=True, viewport={"width": 360, "height": 800}), args.origin)
        verify_library(browser.new_page(has_touch=True, viewport={"width": 360, "height": 800}), args.origin)
        verify_progress(browser.new_page(has_touch=True, viewport={"width": 360, "height": 800}), args.origin)
        verify_dual(browser.new_page(has_touch=True, viewport={"width": 1100, "height": 720}), args.origin)
        verify_coaching(browser.new_page(has_touch=True, viewport={"width": 360, "height": 800}), args.origin)
        verify_checkouts(browser.new_page(has_touch=True, viewport={"width": 360, "height": 800}), args.origin)
        verify_patterns(browser.new_page(has_touch=True, viewport={"width": 360, "height": 800}), args.origin)
        verify_recommendations(browser.new_page(has_touch=True), args.origin)
        for context in browser.contexts:
            context.close()
        browser.close()
    assert records(args.database) == before, "Training changed competitive data"
