# jose runtime bundle

Pages Git deployment for this project does not install dependencies because it
has no build command. Keep the two runtime exports self-contained so preview
and production can bundle Functions without changing shared build settings.

To rebuild after updating the pinned jose dependency and lockfile: run
`npm ci` and then `npx --yes esbuild@0.28.2 scripts/jose-runtime.mjs --bundle --format=esm --platform=browser --target=es2022 --minify --banner:js='// Generated from jose 6.2.3 (MIT); see jose-LICENSE.md.' --outfile=functions/_vendor/jose-runtime.mjs`.
Update the version in the banner and copy `node_modules/jose/LICENSE.md` to
`functions/_vendor/jose-LICENSE.md`. Run `node --test`, then smoke-test the
Pages Functions build without node_modules. The dependency is retained for
rebuilding and for test fixtures that sign tokens.
