# House Call — a curling duel

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/yuc528663-lgtm/makefun-curling-game/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/yuc528663-lgtm/makefun-curling-game/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

An original top-down curling game built for the make.fun
[Make the best curling game](https://make.fun/bounty/best-curling-game-20261228-2125)
bounty. Four ends against a computer skip, eight stones a side per end,
hammer, sweeping, guards, takeouts and draws — plain canvas and WebAudio,
no libraries, no network, no build step.

## Play

Serve the folder and open the game:

```sh
node serve.ts        # then open http://localhost:8080
```

Or open `game/index.html` in a desktop browser.

- **Aim** with the mouse or ↑ / ↓ — the dotted line predicts the curl.
- **Hold and release** (mouse or Space) to set power and throw.
- **Q / E** chooses which way the stone curls.
- **Sweep** by holding the mouse or S while your stone slides: it runs
  farther and straighter, but the sweep meter drains.
- **P** pause · **M** mute · **R** new match.

Closest stone to the button counts; every stone of that team nearer than
the opponent's best scores a point. A blank end keeps the hammer with the
same team. Stones that stop short of the far hog line, or slide out of the
sheet, are removed.

The CPU skip reads the house each throw: it peels your counting stone,
guards its own counter, or draws to the button, with human-sized error.

## Layout

- `game/` — the static game (`index.html` + `src/main.js`)
- `screenshots/` — 1-play, 2-start, 3-end (`?shot=play|start|end&seed=1`)
- `main.ts` — hands the game in: copies `game/` and `screenshots/` to
  `/output` and writes `dossier.json` with `vendor/makefun-game.ts`

MIT licensed. All art, names and sounds are original and generated in code.
