// Runs before every test file (bunfig.toml's `[test] preload`). It gives the
// tests settings of their own, made fresh for each run, so `bun test` needs no
// .env and never touches what yours points at.
// bunnery:test-imports
// bunnery:test-env
// Nest logs each module and route as an app starts; the tests keep to warnings.
Bun.env.LOG_LEVEL = "warn";
