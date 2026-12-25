# Compute providers

A **compute provider** is a package that teaches @bunnery/jobs to start compute on
a platform. A [`SummonController`](../../README.md#summoning-a-worker) watches
a queue, and when the queue has work and no worker it asks the provider to
start one: an ECS task, a Fly Machine, a Cloud Run job, a unit on a host of
your own. The worker it starts is an ordinary @bunnery/jobs worker, run with
`runSummoned`.

These pages ship in the package, so the copy in
`node_modules/@bunnery/jobs/docs/providers/` always matches the
version installed.

## Which page to read

| You are | Read |
| --- | --- |
| using a provider someone else wrote | [the user guide](./user-guide.md) |
| writing a provider for a platform | [the author guide](./author-guide.md) |
| looking up a type or a member | [the API reference](./reference.md) |
| deciding whether to trust one, or reviewing one | [the security page](./security.md) |

## What a provider is

A provider is made with `defineComputeProvider` from
`@bunnery/jobs/provider`. It is a function: call it with a config and
it answers a **configured provider**, which is what `SummonPolicy.summoner`
accepts. It declares:

- **an identity**: its package `name`, `version`, a short `kind`, and the
  plugin API versions it was written against (`apiVersion`);
- **a config schema**: any [Standard Schema](https://standardschema.dev), and
  the paths in the config that hold **secrets**;
- **facets**: what it can do. **summon** starts compute for a queue; its
  `capabilities` say how the platform behaves, and the controller reads them
  instead of knowing platforms by name. **execute** carries a remote
  worker's signed requests to its executor; its `capabilities` say what the
  transport can carry, and the worker reads them the same way.

There is no registry: a provider is an import, passed in where it is used.

Two providers ship with @bunnery/jobs: **`localCompute`**, which summons
workers as child processes on the host the controller runs on (see
[Summoning on this host](./user-guide.md#summoning-on-this-host-localcompute)),
and **`httpsExecute`** from `@bunnery/jobs/providers/https`, which reaches a
remote executor over HTTPS (see
[Passing it in](./user-guide.md#4-passing-it-in)).

A plain function also works, through `defineSummoner` from
`@bunnery/jobs/summon`: the same thing without the ceremony, for code
you own. A provider plugin is for code you publish.

## Status

**Experimental.** The plugin API is versioned per facet (`core` `0.1`,
`summon` `0.2`, `execute` `0.1`: `COMPUTE_PROVIDER_API`): any `0.x` minor may
change it, and the first controller handed a provider logs one `warn` per
process saying so (never for `defineSummoner`, which is your own code). Two
facets exist: **summon**, which starts compute for a queue, and **execute**,
which carries a remote worker's requests to its executor, in the exchange
shape (one signed request, one response).

## Elsewhere

- [Summoning a worker](../../README.md#summoning-a-worker), in the package
  README: the controller, the policy and the provider errors.
- [Summoned workers: `runSummoned`](../../README.md#summoned-workers-runsummoned):
  the worker's side of a summon.
- [The starter template](https://github.com/bunnery/bunnery/tree/develop/templates/compute-provider):
  a complete provider for a fictional platform, its fake and a green
  conformance test, to copy.
- [A custom provider, as an example](https://github.com/bunnery/bunnery/blob/develop/examples/jobs/02-queues/custom-provider.ts):
  a provider defined, tested with the conformance kit and used by a
  controller, in one runnable file.
