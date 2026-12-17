# Security policy

## Reporting a problem

Please report a security problem **privately**, not in an issue or a pull
request: open the repository's **Security** tab and choose
[**Report a vulnerability**](https://github.com/bunnery/bunnery/security/advisories/new).
Only the maintainers can read it.

It helps to say:

- which package and version, and which Bun version;
- what somebody could do with it;
- the smallest code that shows it.

Please give us time to publish a fix before you write about it. You are named in
the advisory, unless you would rather not be.

## Which versions get fixes

The latest version on npm. All `@bunnery/*` packages are released together at
one version, so move them all at once.

## Previews

`@bunnery/encryption` is a preview: nobody outside the project has reviewed it
yet. Reports about it are especially welcome, and
[the brief for a reviewer](docs/plans/encryption/outside-review.md) says where to
look first.
