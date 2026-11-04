# DartScorator — Connect Four Darts
## Complete Implementation Specification for Claude

### 1. Project Context

Implement a new game type called **Connect Four Darts** (Vier gewinnt) in the existing DartScorator application.

DartScorator is an existing web-based darts scoring system supporting X01 games, Cricket, player accounts, statistics, multiple players, and remote matches. It also supports an ESP32-based DartPad with a numeric keypad.

**Important:** Before implementing anything, inspect the existing repository and understand its architecture, game management, frontend components, backend APIs, database, multiplayer communication, keypad handling, and styling.

The new game must integrate into the existing DartScorator system without affecting existing game modes.

Do not create a completely separate application.

### 2. Game Concept

Connect Four Darts combines traditional darts with the strategic board game Connect Four.

Players attempt to occupy four consecutive fields on a rectangular matrix.

A player wins a leg by connecting four fields:

- Horizontally
- Vertically
- Diagonally from top-left to bottom-right
- Diagonally from bottom-left to top-right

Unlike traditional Connect Four, there is no gravity. Players can claim any available matching field by hitting its corresponding target on a physical dartboard.

Each field contains a target number and, depending on configuration, a multiplier.

Examples:

- 20
- 5
- S18
- D20
- T19

A target can appear multiple times in the matrix.

This creates strategic opportunities because players can choose which matching field to occupy.

### 3. Game Configuration

Add Connect Four as a selectable game type in the existing game creation interface.

#### 3.1 Matrix dimensions

Allow configurable matrix dimensions:

- Rows: 4–8
- Columns: 4–8
- Default: 4 rows × 5 columns

The matrix must be generated dynamically.

The implementation should support extending these limits in the future.

#### 3.2 Target types

Provide three independent selection options:

- Singles
- Doubles
- Triples

All combinations are allowed.

Examples:

- Singles only
- Doubles only
- Triples only
- Singles + Doubles
- Singles + Triples
- Doubles + Triples
- Singles + Doubles + Triples

At least one target type must always remain enabled.

Default configuration: Singles only.

#### 3.3 Multipliers count as singles

Add an additional toggle:

**Count Doubles and Triples as Singles**

When enabled, a double or triple hit may qualify for the corresponding single-number field.

Example:

The matrix contains a field labeled 20.

The player hits:

- S20 → Valid
- D20 → Valid
- T20 → Valid

All three throws are treated as a hit on the number 20.

When disabled, the hit must match the configured target type exactly.

If doubles and triples are also available as independent targets, exact target matches should take precedence.

Example:

The matrix contains S20 and D20.

The player hits D20.

The exact D20 field should be considered first, rather than automatically interpreting the throw as S20.

Define this behavior clearly in the game engine to prevent ambiguous assignments.

**Strike several fields (option)**

The setting "Doubles and triples on singles" has three values: *No*, *One field* (the behavior above) and *Several fields*.

With *Several fields* a double or a triple that finds no field with exactly its own target claims more than one field of its number:

- a double claims up to two single fields (D20 claims two fields 20),
- a triple claims one double field plus one single field when the matrix has doubles, otherwise up to three single fields,
- if fewer fields are free, only those are claimed,
- if more fields are free than the dart may claim, the player chooses them one after the other (the already chosen field is no candidate of the next choice; Undo gives the chosen fields back),
- with triples on the matrix a triple adds nothing: it claims its own field, or one single like *One field* when no T field is free.

#### 3.3.1 The bull

The bull is a target like any number: the matrix can contain 25 (single) and D25 (double); there is no T25.

#### 3.4 Sets and legs

Support the same basic match structure as existing DartScorator games.

Leg configuration:

- 1 Leg
- Best of 3
- Best of 5
- Best of 7
- Best of 9

Set configuration:

- 1 Set
- Best of 3
- Best of 5
- Best of 7

Examples:

Best of 3 Legs means the first player winning 2 legs wins the set.

Best of 5 Sets means the first player winning 3 sets wins the match.

The starting player should alternate between legs.

After a leg is completed:

1. Show the leg winner.
2. Update the leg score.
3. Determine whether the set is complete.
4. Update the set score when applicable.
5. Prepare a new matrix for the next leg.
6. Alternate the starting player.

The game ends when the required number of sets has been won.

### 4. Matrix Generation

The matrix should contain randomly distributed dartboard targets.

The distribution should be reasonably balanced.

Avoid generating matrices where certain targets occur disproportionately often unless necessary.

Example 5×5 matrix:

| 20 | 5 | 18 | 20 | 12 |
|---|---|---|---|---|
| 19 | 7 | 16 | 3 | 20 |
| 14 | 10 | 8 | 13 | 6 |
| 20 | 9 | 4 | 11 | 17 |
| 2 | 15 | 20 | 5 | 18 |

Duplicate targets are explicitly allowed.

The layout should remain fixed throughout a leg.

Generate a new layout when a new leg starts.

The generated layout must be stored as part of the game state so that reconnecting players see exactly the same matrix.

### 5. Dart Input and Field Selection

**This is the most important interaction requirement.**

All input must use the same DartScorator numeric keypad.

The matrix itself must not require clicking or touching.

This is especially important because DartScorator supports a separate ESP32 DartPad controller.

#### 5.1 Normal throw entry

The player enters their dart throw using the standard DartScorator keypad.

For example:

D20

The system searches the matrix for all matching, unoccupied fields.

#### 5.2 No matching available field

If no matching unoccupied field exists:

- Record the throw.
- Do not change the matrix.
- Consume one dart.
- Continue with the next dart or player.

#### 5.3 Exactly one matching field

If only one matching unoccupied field exists:

- Automatically claim the field.
- Change its color to the active player's color.
- Consume one dart.
- Continue immediately.

No additional input should be required.

#### 5.4 Multiple matching fields

If multiple matching fields are available:

1. Highlight all matching fields in green.
2. Display a numbered badge on each matching field.
3. Assign selection numbers in row-major order, starting with 1.
4. Switch the numeric keypad into **FIELD SELECTION MODE**.

Example:

The player throws 20.

Three unoccupied fields contain 20.

The matrix displays:

- First matching field → Green with badge 1
- Second matching field → Green with badge 2
- Third matching field → Green with badge 3

The keypad now expects a selection number.

If the player presses 2, the second matching field becomes occupied.

**Crucially, this second keypad input is not another dart throw.**

It is a field-selection command.

After selection:

- Claim the selected field.
- Remove all temporary highlights.
- Consume exactly one dart for the original throw.
- Return the keypad to normal throw-entry mode.
- Continue with the next dart.

The keypad must clearly indicate which mode is active.

Normal mode:

**ENTER DART**

Selection mode:

**SELECT FIELD — D20**

Only valid field selection numbers should be accepted.

The multiplier controls should be disabled during field selection.

Include an option to cancel an incorrect entry without consuming a dart.

If more than nine matching fields exist, the selection mechanism must support multi-digit selection numbers.

#### 5.5 Keypad state machine

Implement an explicit input state machine.

Recommended states:

- `THROW_ENTRY`
- `FIELD_SELECTION`
- `LEG_COMPLETE`
- `SET_COMPLETE`
- `MATCH_COMPLETE`

Example:

```text
THROW_ENTRY
    |
    | Player enters D20
    v
Find available matching fields
    |
    +-- 0 matches --> Record throw, advance dart
    |
    +-- 1 match ---> Automatically claim field
    |                 Advance dart
    |
    +-- Multiple matches
              |
              v
       FIELD_SELECTION
              |
              | Player presses 2
              v
       Claim selected field
              |
              v
       Check winning condition
              |
              v
       Advance dart or finish leg
```

Make the state machine independent of the input source.

The same behavior must work with:

- Web keypad
- Physical ESP32 DartPad
- Remote multiplayer input
- Existing keyboard shortcuts, where supported

### 6. Turn Management

Each player receives three darts per visit.

After three completed throws, the active player changes.

A completed throw may result in:

- A claimed field
- No matching field
- A missed dart

Selecting a matrix field does not consume an additional dart.

A player may win the leg before completing all three darts.

When this happens, stop the visit immediately.

### 7. Winning Conditions

After every successful field claim, check whether the player has four consecutive fields.

Check:

- Horizontal
- Vertical
- Diagonal down-right
- Diagonal down-left

Only fields owned by the same player count.

The winning four fields should be visually highlighted, preferably with a gold border.

Show a clear winner message.

Example:

**PLAYER 1 WINS THE LEG!**

**Draw (dead position).** The leg is a draw as soon as no line of four is possible any more - it does not matter whether fields are still free. A line is every group of four cells in a row, in a column or on a diagonal (also inside a longer row). A line is still possible while the cells of it that are taken belong to at most one player (an empty line is possible for everybody); a line with cells of two players is dead. When no line is possible, nobody can win, so the leg ends at once. A full matrix without four in a row is the special case.

Order of the checks after every claimed field: first four in a row (the win always has priority, also when the same field would leave no line), then the draw. A dart that claims several fields (strike several) stops with the first field that ends the leg; the remaining fields of that dart are not claimed.

Implement a clearly defined replay policy for drawn legs without incorrectly awarding a leg to either player.

### 8. Undo and Redo

Integrate with the existing DartScorator undo/redo functionality.

Undo must correctly restore:

- Field ownership
- Current player
- Dart number
- Pending selection
- Leg status
- Set status
- Match status

Undoing a throw should also reverse its field assignment.

Field selection must not appear as an additional physical dart in throw statistics.

### 9. User Interface Design

Use the visual style of the DartScorator simulator discussed previously.

The preferred design is:

- Dark navy background
- Dark blue panels
- Blue for Player 1
- Red for Player 2
- Green highlighting for matching available fields
- Numbered green selection badges
- Gold border around winning fields
- Rounded rectangular components
- Modern numeric keypad
- Clear visual separation of the matrix and keypad

The design should be responsive and work on desktop, tablet, Fire TV and ESP32 DartPad displays.

#### Suggested CSS color variables

```css
:root {
  --background: #101827;
  --panel: #19283c;
  --panel-raised: #1e293b;
  --cell-background: #2a3b51;
  --cell-border: #40536b;

  --text-primary: #f1f5f9;
  --text-secondary: #94a3b8;

  --player-blue: #1d4ed8;
  --player-blue-border: #60a5fa;

  --player-red: #be123c;
  --player-red-border: #fb7185;

  --selection-green: #166534;
  --selection-border: #86efac;
  --selection-badge: #bbf7d0;

  --winner-gold: #facc15;
}
```

#### Suggested HTML structure

This is a design reference. Adapt it to existing DartScorator components rather than creating unnecessary duplicates.

```html
<main class="connect-game">

  <header class="connect-header">
    <div class="game-brand">
      <span class="eyebrow">
        DARTSCORATOR / CONNECT FOUR
      </span>
      <h1>CONNECT FOUR</h1>
    </div>

    <div class="match-status">
      SET 1 · LEG 1
    </div>
  </header>

  <section class="match-score">

    <article class="player-card blue active">
      <div class="player-name">PLAYER 1</div>
      <div class="player-stats">
        <span>Sets: 0</span>
        <span>Legs: 0</span>
      </div>
    </article>

    <article class="player-card red">
      <div class="player-name">PLAYER 2</div>
      <div class="player-stats">
        <span>Sets: 0</span>
        <span>Legs: 0</span>
      </div>
    </article>

  </section>

  <section class="game-panel">

    <div class="panel-heading">
      <h2>PLAYING FIELD</h2>
      <span>4 × 5</span>
    </div>

    <div
      id="connectMatrix"
      class="connect-matrix"
      style="--columns: 5"
    >
      <!-- Cells are generated dynamically -->
    </div>

  </section>

  <section
    id="inputPrompt"
    class="input-prompt"
    aria-live="polite"
  >
    <strong>ENTER DART</strong>
    <span>Player 1 · Dart 1/3</span>
  </section>

  <section class="keypad-panel">

    <div class="panel-heading">
      <h2>DART KEYPAD</h2>
      <span id="keypadMode">THROW ENTRY</span>
    </div>

    <div class="multiplier-row">
      <button data-multiplier="S">SINGLE</button>
      <button data-multiplier="D">DOUBLE</button>
      <button data-multiplier="T">TRIPLE</button>
    </div>

    <div id="numericKeypad" class="numeric-keypad">
      <!-- Buttons 1 through 20 generated dynamically -->
    </div>

    <div class="keypad-actions">
      <button id="bullButton">25 / BULL</button>
      <button id="missButton">MISS / 0</button>
      <button id="undoButton">UNDO / BACK</button>
    </div>

  </section>

</main>
```

#### Suggested CSS implementation

```css
* {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: var(--background);
  color: var(--text-primary);
  font-family: system-ui, -apple-system,
    "Segoe UI", sans-serif;
}

.connect-game {
  width: min(100%, 800px);
  margin: 0 auto;
  padding: 18px;
  display: grid;
  gap: 14px;
}

.connect-header,
.panel-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.eyebrow {
  color: var(--text-secondary);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.12em;
}

.connect-header h1 {
  margin: 3px 0 0;
  font-size: 26px;
  letter-spacing: 0.02em;
}

.match-status {
  padding: 8px 12px;
  border-radius: 20px;
  background: #25423b;
  color: #a7f3d0;
  font-size: 12px;
  font-weight: 700;
}

.match-score {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.player-card {
  padding: 14px;
  border-radius: 12px;
  background: var(--panel-raised);
  border: 1px solid #334155;
}

.player-card.blue.active {
  background: #1d426b;
  border: 2px solid var(--player-blue-border);
}

.player-card.red.active {
  background: #59303e;
  border: 2px solid var(--player-red-border);
}

.player-name {
  font-weight: 700;
  font-size: 13px;
}

.player-stats {
  display: flex;
  gap: 15px;
  margin-top: 8px;
  font-size: 13px;
  color: #cbd5e1;
}

.game-panel,
.keypad-panel {
  background: var(--panel);
  border-radius: 13px;
  padding: 14px;
  display: grid;
  gap: 12px;
}

.panel-heading h2 {
  margin: 0;
  font-size: 13px;
  letter-spacing: 0.07em;
}

.panel-heading span {
  color: var(--text-secondary);
  font-size: 11px;
}

.connect-matrix {
  display: grid;
  grid-template-columns:
    repeat(var(--columns), minmax(0, 1fr));
  gap: 5px;
}

.matrix-cell {
  aspect-ratio: 1;
  min-width: 0;

  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;

  background: var(--cell-background);
  border: 1px solid var(--cell-border);
  border-radius: 8px;

  font-size: clamp(12px, 3vw, 20px);
  font-weight: 750;
}

.matrix-cell.player-blue {
  background: var(--player-blue);
  border-color: var(--player-blue-border);
}

.matrix-cell.player-red {
  background: var(--player-red);
  border-color: var(--player-red-border);
}

.matrix-cell.candidate {
  background: var(--selection-green);
  border: 3px solid var(--selection-border);
}

.matrix-cell.winning {
  outline: 3px solid var(--winner-gold);
  outline-offset: -3px;
}

.choice-badge {
  width: 25px;
  height: 25px;
  border-radius: 50%;

  display: grid;
  place-items: center;

  background: var(--selection-badge);
  color: #14532d;

  font-size: 13px;
  font-weight: 800;
  margin-bottom: 3px;
}

.input-prompt {
  padding: 14px;
  border-radius: 11px;
  background: var(--panel-raised);
  text-align: center;

  display: grid;
  gap: 5px;
}

.input-prompt strong {
  color: #bfdbfe;
}

.input-prompt span {
  color: #cbd5e1;
  font-size: 12px;
}

.input-prompt.selecting {
  background: #26452f;
  border: 1px solid #65c992;
}

.input-prompt.selecting strong {
  color: #bbf7d0;
}

button {
  min-height: 45px;
  border-radius: 9px;

  color: var(--text-primary);
  background: var(--cell-background);
  border: 1px solid #53647b;

  font: inherit;
  font-weight: 650;
  cursor: pointer;
  touch-action: manipulation;
}

button:disabled {
  opacity: 0.35;
  cursor: default;
}

button:focus-visible {
  outline: 3px solid #93c5fd;
  outline-offset: 2px;
}

.multiplier-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 7px;
}

.multiplier-row button.selected {
  background: var(--player-blue);
  border-color: #93c5fd;
}

.numeric-keypad {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 7px;
}

.numeric-keypad button.choice-key {
  background: var(--selection-green);
  border: 2px solid var(--selection-border);
}

.keypad-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 7px;
}

@media (max-width: 480px) {
  .connect-game {
    padding: 10px;
    gap: 10px;
  }

  .game-panel,
  .keypad-panel {
    padding: 10px;
  }

  .matrix-cell {
    border-radius: 5px;
  }

  .choice-badge {
    width: 19px;
    height: 19px;
    font-size: 11px;
  }
}
```

### 10. Game State and Persistence

Reuse the existing DartScorator architecture and database conventions.

The game state should include at least:

```javascript
{
  gameType: "connect_four",

  config: {
    rows: 4,
    columns: 5,

    singles: true,
    doubles: false,
    triples: false,

    multipliersCountAsSingles: true,

    legsPerSet: 3,
    setsPerMatch: 3
  },

  players: [],

  grid: [],

  currentPlayer: null,
  currentDart: 1,

  inputMode: "THROW_ENTRY",

  pendingHit: null,
  availableFieldIndices: [],

  currentLeg: 1,
  currentSet: 1,

  legScores: {},
  setScores: {},

  status: "ACTIVE",

  history: []
}
```

The server should remain authoritative for game state, especially in remote matches.

Use existing database migrations and API conventions.

Do not introduce a separate persistence technology.

### 11. Multiplayer Support

The game must work with DartScorator remote matches.

Both players should see:

- The same matrix
- The same field ownership
- The same active player
- The same leg and set scores
- The same pending field-selection state
- The same winning animation

Only the authorized active player or host should be able to submit throws, according to the existing remote-match permissions.

Avoid duplicate input processing when network messages are retried.

### 12. Testing Requirements

Implement tests for the following:

1. Four horizontal fields produce a win.
2. Four vertical fields produce a win.
3. Both diagonal directions produce wins.
4. Three consecutive fields do not produce a win.
5. Duplicate targets trigger field-selection mode.
6. Field selection uses the same keypad.
7. A selection input does not consume another dart.
8. One matching field is selected automatically.
9. Zero matching fields consume a dart without changing ownership.
10. Three darts correctly advance the active player.
11. Singles/Doubles/Triples configurations work.
12. The multiplier-as-single option works.
13. Undo restores the complete previous state.
14. Best-of-Legs and Best-of-Sets calculations are correct.
15. The starting player alternates between legs.
16. Game state survives reconnects.
17. Invalid or duplicate selection commands are rejected.
18. The matrix displays correctly with different dimensions.

### 13. Implementation Instructions

Please proceed as follows:

1. Inspect the existing DartScorator repository.
2. Identify the relevant frontend, backend, database, and shared components.
3. Explain briefly how Connect Four will integrate with the existing architecture.
4. Implement the complete game mode.
5. Reuse existing functions and components wherever appropriate.
6. Follow the current project conventions for JavaScript, CSS, database migrations, APIs, and multiplayer communication.
7. Do not break existing game modes.
8. Test the game locally using the project's existing development setup.
9. Fix any issues introduced by the implementation.
10. Summarize all changed files and explain how to test the new game.

Do not commit or push changes unless explicitly requested.

### 14. Important Design Principles

- **Keep gameplay fast.** Avoid unnecessary confirmation steps.
- **The numeric keypad is the primary input device.**
- **Never require touching a matrix field.**
- Automatically claim unambiguous targets.
- Use the same keypad for duplicate-field selection.
- Keep the interface visually clean and readable from a distance.
- Preserve the current DartScorator user experience.
- Maintain consistency between the web interface and the ESP32 DartPad.
- Implement rules in testable game logic rather than embedding them in UI event handlers.
- Avoid flickering or intermediate incorrect states during leg transitions.

The final result should feel like a native DartScorator game mode, not a separate prototype.

**Implement the feature end-to-end, including configuration, gameplay, keypad interaction, winning logic, Sets/Legs, persistence, and UI.**
