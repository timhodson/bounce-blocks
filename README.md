# Bounce Blocks

A ball-bouncing block game for phones that works offline.

Play: https://timhodson.github.io/bounce-blocks/

On iPhone, open the link in Safari, tap Share, then **Add to Home Screen**. After that it runs offline. Progress saves after every turn.

The game is plain HTML and JavaScript in `site/`. Pushing to `main` deploys it to GitHub Pages.

## Checking performance

- **On a phone:** open the game with `#perf` on the end of the address, or tap **Level** 5 times quickly (for the home-screen app). A panel shows the frame rate, the slowest frame and the time the script spends on physics and on each drawing layer. Tap a layer to stop drawing it: if the frame rate recovers, that layer is the problem, even if its own time looks small (phones turn the drawing into pixels after the script has run).
- **On a computer:** `node tools/perf-check.js` plays set situations (big streams, lightning, bombs, each scene) in headless Chromium and prints the time per frame for each. Add `--layers` to see the cost of each drawing layer, or `--profile` to list the slowest functions and save a profile that Chrome DevTools can open. Name cases to run only those, e.g. `node tools/perf-check.js --layers lightning`. Headless Chromium draws without a graphics chip, so compare runs before and after a change rather than reading the figures as phone timings. Needs Playwright.
