# Soldering the ESP32-S3 keypad

**Use one diode per switch. Solder the striped end to the column wire.**
The unstriped end goes to the switch. The other switch terminal goes to the row wire.

```text
             normally open       1N4148
Row wire ────────o/ o─────────────|>|────── Column wire
                              anode  ↑
                                  stripe
```

The [firmware](dartKeyboard..cpp) uses Adafruit Keypad 1.3.2. It pulls the rows high internally and drives one column low at a time. Pressing a key lets current flow from row to column. Each diode blocks reverse current through other pressed keys, preventing phantom presses.

## Lay out the keys

For a full keypad, gather 28 normally open momentary switches, 28 through-hole [1N4148 diodes](https://www.vishay.com/docs/81857/1n4148.pdf), insulated wire in two colors, solder, an iron, cutters and a multimeter with diode mode. Disconnect USB and all other power. Leave the ESP32 disconnected from the matrix until the meter checks pass.

These are the **firmware key codes** for the ESP32-S3 LED and TFT builds. The numbers in parentheses are GPIO numbers. For example, code `J` scores 20 and connects R3 to C6.

| Front view | C1 (5) | C2 (6) | C3 (7) | C4 (8) | C5 (9) | C6 (10) | C7 (14) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 (16) | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
| R2 (18) | 8 | 9 | 0 | A | B | C | D |
| R3 (21) | E | F | G | H | I | J | K |
| R4 (17) | L | M | N | O | P | Q | R |

Mark the top edge and C1 before flipping the panel over. **With the top edge still up, C1 is on your right when soldering from the back.** If your faceplate uses a different layout, follow each key’s code to find its row and column.

## Solder the matrix

1. **Find the switch contacts.** Use continuity mode to find two terminals that connect only while pressed. On four-leg switches, some legs are permanently paired. On illuminated buttons, keep the LED terminals separate.
2. **Build one key first.** For key `1`, solder an R1 wire to one switch contact. Solder the unstriped lead of a diode to the other contact. Solder the striped lead to a C1 wire. Test it as described below.
3. **Run four row wires.** Use the first wire color to join one contact of all seven switches in each row. Leave a separate labeled tail for each row.
4. **Fit the remaining diodes.** Solder one unstriped lead to each remaining free switch contact. Keep the leads clear of adjacent contacts and trim excess wire after soldering.
5. **Run seven column wires.** Use the second color to join the four striped leads in each column. Leave a labeled tail for each column. Keep insulation intact wherever wires cross. A direct wire between a switch and its column would bypass the diode.

For example, these two branches share R1. Continue C1 down to the striped leads for `8`, `E` and `L`. Continue C2 down to `9`, `F` and `M`.

```text
R1 (GPIO 16) ──┬── [switch 1] ──|>|── C1 (GPIO 5)
               └── [switch 2] ──|>|── C2 (GPIO 6)
```

## Test before connecting the ESP32

Set the meter to **diode mode**. Test one key at a time with all others released.

| Probes | Key released | Key held |
| --- | --- | --- |
| Red on row, black on column | OL (open) | Typically 0.5–0.8 V |
| Black on row, red on column | OL | OL |

- A reading only with the probes reversed means the diode is backwards.
- OL both ways while pressed suggests an open joint, wrong wire or wrong switch contacts.
- Near zero both ways while pressed suggests a solder bridge across the diode.
- If a key conducts while released, check for permanently paired terminals or a short across the switch.

Repeat for all 28 positions. Check that adjacent rows are isolated from one another and adjacent columns are isolated from one another.

Connect the **11 labeled wires** to the GPIOs in the table. The switch matrix needs no separate ground or supply wire. Connect USB and use **Settings → Keypad → Start test** to check every key. If a whole row or column is wrong, check its shared wire and GPIO first.
