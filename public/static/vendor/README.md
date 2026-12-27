# Files from other projects

`maplibre-6.23.1/` is [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) 6.23.1, copied as is from the `dist` folder of its npm package. It's under the 3-Clause BSD license (see `LICENSE.txt` in that folder).

It lives here so the site needs no build step and doesn't load code from someone else's server. To update it, put the same three files from a newer release in a new folder named for that version, and change `MAP_FILES` in `app.js`.
