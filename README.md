<img src="docs/icons/icon.svg" width="64" height="64" alt="">

# Micky GT

A 3D race car game that runs in a phone's browser. Eight cars, a 2.96 km circuit, no install.

**Play: https://mattqgoldberg.github.io/micky/**

![Race view](docs/icons/cover.jpg)

## Controls

| | Phone | Keyboard |
|---|---|---|
| Steer | Hold and slide on the left (or buttons, or tilt) | Arrows / A D |
| Gas, brake | Pedals on the right | Up / W, Down / S / Space |
| Camera, pause | Top right | C, P |
| Reset car | Pause menu | R |
| Manual shift | + and − | E, Q |

Holding the brake at a standstill selects reverse. Gamepads work too.

## Development

```
npm install
npm run dev     # local server with rebuild on change
npm run build   # bundles src/ into docs/game.js
```

`docs/` is the published site (GitHub Pages, `master` branch). `src/track.js`, `physics.js`, `ai.js` and `race.js` have no rendering code, so races can be simulated in Node.

## Credits

- Car: [Car Concept](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept) by Eric Chadwick and Unity Fan, © 2024 Darmstadt Graphics Group GmbH, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Modified: simplified, recoloured, logos removed, aero parts added.
- Sky, surface textures, trees and grass: [Poly Haven](https://polyhaven.com), CC0. Trees were baked to sprites.
- Typeface: [Barlow](https://github.com/jpt/barlow), SIL Open Font License.
- Rendering: [Three.js](https://threejs.org), MIT.
- Sounds are synthesised in code. All sponsors and drivers are fictional.
