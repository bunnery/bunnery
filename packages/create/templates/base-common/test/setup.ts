// Runs before every test file (bunfig.toml's `[test] preload`), and before
// `bun run gen:client` reads the routes. It gives them settings of their own,
// made fresh for each run, so neither needs a .env or touches what yours
// points at.
// bunnery:test-imports
// bunnery:test-env
