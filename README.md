# Digital Tabletops (Table Fork)

A fork of [Digital Tabletops](https://github.com/DigitalTableTops/digital-tabletops) by Digital TableTops, for playing in person on a TV laid flat on the table with an IR touch frame. Physical minis move their Foundry tokens, and this fork adds the features I wanted at my own table.

It uses the **original Digital TableTops touch program** (available from [digitaltabletops.com](https://digitaltabletops.com)) and the same WebSocket protocol, so nothing changes on that side.

### Built on the work of

- **[Digital Tabletops](https://github.com/DigitalTableTops/digital-tabletops) by Digital TableTops**: the original Foundry module and the touch program it talks to. This fork exists because of their work.
- **[SharedControl](https://github.com/sgshryock/shared-control) by Gordon Shryock**: the movement ruler's pathfinding is adapted from SharedControl's A* code, and its design follows SharedControl's path preview: shaded squares along the route, colour bands against the token's speed, and distances measured with Foundry's own grid rules. Used under the MIT License (see `THIRD_PARTY_NOTICES.md`).


https://github.com/user-attachments/assets/57507593-95b4-48e5-b742-61929f83d99b


## What this fork adds

- **Snap to grid for touch moves.** You can choose one of three modes:
  - *While moving*: the token jumps from square to square as the mini slides.
  - *When mini stops*: the token follows smoothly, then snaps once the mini has been still briefly.
  - *Off*: the original behaviour.

  **Snap stickiness** stops a mini resting near a grid line from flickering between squares because of IR sensor noise. A **jitter deadzone** does the same for the non-snapping modes.
- **Movement ruler.** While a mini moves its token, the ruler shades the shortest path around walls from where the move started, labelled `squares / Movement`. Green means within Movement, yellow means up to Movement + 3, red means up to Movement + 5, and dark red means beyond that. Both band widths are configurable. If the destination can't be reached, the ruler says "blocked". It clears a few seconds after the mini stops.
- **Walls block touch movement.** A token won't follow its mini through a wall that blocks movement. It waits at the last legal spot until the mini comes back.
- **Keep TV tokens unselected.** Any token the TV user selects is released straight away, so the TV keeps the combined vision of every token it owns.
- **Debug: trace TV selections** logs what selected a token on the TV.
- **Show welcome dialog to GM** can be turned off.

### Movement values

The ruler reads movement in grid squares:

- **Fragged Empire 2E** (`foundry-fe2`): the system's computed movement, which is Mobility plus effects.
- **Draw Steel** (`draw-steel`): `system.movement.value`.
- **Any token:** a flag override, which is useful when a PC's sheet lives outside Foundry:
  ```js
  canvas.tokens.controlled[0].document.setFlag("digital-tabletops-table", "movement", 4);
  ```

Other systems show distance only. To add one, extend `getMovement()` in `ruler.js`.

## Install

In Foundry, go to **Add-on Modules → Install Module** and paste this manifest URL:

```
https://github.com/kenpoh01/digital-tabletops/releases/latest/download/module.json
```

Then **disable the original Digital Tabletops** in your world and enable this one. Both use the same touch-program port, so don't run them together.

### Setup (same as the original)

1. Create a Foundry user named **TV** and log into it in its own browser window, fullscreen on the TV.
2. Run the Digital TableTops touch program on the same computer. Calibrate it with its window on the TV screen.
3. Give the TV user **Owner** on every PC actor whose vision the table should share.
4. Set the TV's physical width in the module settings. The "zoom to scale" button needs it.

## Releasing (for me)

1. Commit your changes.
2. Tag a version and push the tag: `git tag v1.1.1 && git push origin v1.1.1`. In GitHub Desktop, go to *History*, right-click the commit, choose *Create Tag…*, then push.
3. The **Release** workflow stamps the version into `module.json` and publishes `module.json` and `module.zip`. Foundry then offers the update.

## Credits and licence

- The original module and the touch program are by **Digital TableTops**. The upstream repository's `LICENSE` file is AGPLv3, and its `module.json` lists CC-BY-NC-4.0. The author has asked that the module not be commercialised, and this fork respects that.
- The movement ruler (`ruler.js`) adapts pathfinding code and the path-preview design from [SharedControl](https://github.com/sgshryock/shared-control) by Gordon Shryock, under the MIT License. Its copyright notice and licence text are in `THIRD_PARTY_NOTICES.md`.
- Fork changes were written with help from an AI assistant (Claude).
