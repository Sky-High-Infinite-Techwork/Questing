# The tiny map

The middle of Afton, with the letters and icons the map styles use. Tests, local work and the test site read it, so none of them needs the network. The whole folder is at most 2 MB.

- `area.pmtiles`: made by `server/maps/build-area.ts`. The "Map area" workflow runs it on GitHub. Its date, size and SHA-256 are in `area.build.json`. Map data © OpenStreetMap contributors, under the [ODbL](https://www.openstreetmap.org/copyright). Tiles by Protomaps.
- `fonts/`: Noto Sans, under the Open Font License in `fonts/OFL.txt`.
- `sprites/`: icons made from Mapzen's, under the MIT license in `sprites/LICENSE.md`.

The fonts and icons are copied unchanged from [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets) at commit `028c18f713baecad011301ff7a69acc39bcc2ae7`, from `fonts/` and `sprites/v4/`. That folder has no license file for the icons, so `sprites/LICENSE.md` is the one from [tangrams/icons](https://github.com/tangrams/icons), where they began.

To make a new map file, change the build script in a pull request, download `tiny-map` from the workflow's run, and commit both files here.
