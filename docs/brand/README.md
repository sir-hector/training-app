# Brand

The logo is a running track with you on it: an oval track, a fainter inner lane and the tartan dot.

| Colour             | Hex       | OKLCH                    | Used for                                                   |
| ------------------ | --------- | ------------------------ | ---------------------------------------------------------- |
| Navy               | `#1a2140` | `oklch(0.259 0.059 272)` | The track; `--primary` in light mode                       |
| Tartan             | `#d9432a` | `oklch(0.596 0.191 32)`  | The dot; `--brand`, `--ring`, `--chart-1` in light mode    |
| Tartan (dark mode) | `#ef6a50` | `oklch(0.683 0.17 33)`   | `--brand` in dark mode, where the darker tartan is too dim |
| Paper              | `#faf7f2` |                          | The track on dark backgrounds                              |
| Crimson            | `#b6143f` | `oklch(0.5 0.19 15)`     | `--destructive` in light mode: errors, delete, pain        |
| Crimson (dark)     | `#f55a7d` | `oklch(0.68 0.19 10)`    | `--destructive` in dark mode                               |

Crimson is not a brand colour. It is kept well away from the tartan in hue and lightness so a warning never looks like the brand.

## Files

- `logo-mark.svg`, `logo-mark-on-dark.svg`: the mark on light and on dark (README, documents).
- `app-icon.svg`: the full-bleed tile; iOS rounds its corners (`src/app/apple-icon.png`).
- `app-icon-rounded.svg`: the tile with rounded corners (`public/icons/icon-192.png`, `icon-512.png`).
- `app-icon-maskable.svg`: the tile with the mark inside Android's safe zone (`public/icons/icon-maskable-512.png`).
- `favicon-small.svg`: the tile without the inner lane, which disappears at 16px (`src/app/favicon.ico`, and `src/app/icon.svg`).

In the app the mark is `LogoMark` in `src/components/brand/logo.tsx`: the track takes the text colour, so it follows light and dark mode, and the dot is always `--brand`.

## Regenerating the PNG and ICO files

The PNGs and `favicon.ico` are rendered from these SVGs with sharp (already a dependency of Next.js):

```sh
node docs/brand/render-icons.mjs
```
