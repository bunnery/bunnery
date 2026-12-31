# Live checks of the summon providers

`e2e/live.ts` runs @bunnery/jobs' first-party summon providers against real
accounts: ECS, Lambda, Fly Machines, Cloud Run (jobs and worker pools),
Container Apps jobs, Render one-off jobs, and SSH with `systemd-run`. For
each one it validates the configuration, summons a real worker through a
real `BunJobs`, waits for the worker to claim and finish a job, and records
the time to the first claim and what the platform answered.

It is not published (`e2e/` is outside the package's `files`) and it is not
part of `bun test`. It is run by hand, by the account's owner, before a
release that ships a provider.

## What it never does

- **It reads no file of settings.** Settings and credentials come only from
  the environment of the one run. A run refuses unless Bun was started with
  `--no-env-file`, so that no `.env` file can supply one.
- **It signs in to nothing on its own.** Each credential below is passed to
  its provider explicitly, so no default chain looks further (no
  `~/.aws`, no metadata server, no managed identity).
- **It touches only what you named:** the cluster, function, app and
  Machines, job, pool, service and host in the settings. It creates nothing
  but the units a summon starts there. Its error checks are a read-only
  `validate()` of a name with `-bunnery-live-missing` appended, which no one
  has.
- **It prints no secret.** Every line goes through a redactor: each secret
  setting's value in all its encoded forms, bearer tokens, JWTs, a URL's
  userinfo, signatures, and AWS account ids (alone and inside ARNs).
- **It refuses a plan over `--budget`** (default $1), before calling
  anything.

## Running it

```bash
cd packages/jobs
bun e2e/live.ts --help                                 # every setting
bun e2e/live.ts --dry-run                              # the plan and its cost; calls nothing
bun e2e/live.ts --dry-run --only ecs                   # one section: what it needs
bun --no-env-file e2e/live.ts --only ecs,fly           # a run
bun --no-env-file e2e/live.ts --budget 0.10            # every configured section, at most $0.10
```

- `--only <a,b>` names the sections: `ecs`, `lambda`, `fly`, `cloud-run`,
  `cloud-run-pool`, `aca`, `render`, `ssh`. Without it, every section whose
  required settings are all set runs. A section named by `--only` and not
  configured is refused, with the settings it lacks.
- `--dry-run` prints every call each section would make and its cost bound,
  and calls nothing. It needs no credential.
- `--budget <usd>` refuses a plan whose bound is higher. The bounds are
  estimates from the platforms' published rates, rounded up; check the
  pricing pages before a run.

Exit codes: `0` every step ok; `1` a step failed, or the run was stopped
(Ctrl-C finishes the step, then stops what the run started; a second Ctrl-C
exits at once); `2` refused before anything was called.

**At the end of every run**, whatever happened, it asks each platform for
the state of every unit the run started, stops any still pending or
running, sets a worker pool back to 0 instances, and deletes each namespace
it made on the driver (those exact namespaces, nothing else). It then lists
anything it could not confirm stopped, for you to stop by hand.

## The worker

Every summoned unit runs [`worker.ts`](./worker.ts). Copy that one file into
the image (or onto the host) as `worker.ts`, beside an install of
`@bunnery/jobs`, and make `bun worker.ts` the entry point: the summon
arguments follow it on the command line. It reads `LIVE_DRIVER_URL` from the
**unit's own environment**, which you set on the task definition, function,
Machine, job, pool or service; the summon never carries it. A minimal image:

```dockerfile
FROM oven/bun:1.4
WORKDIR /app
RUN bun add @bunnery/jobs
COPY worker.ts .
ENTRYPOINT ["bun", "worker.ts"]
```

## The settings

Each run needs the driver. Secrets are marked; only their presence is ever
printed.

| Setting | Required | What it is |
|---|---|---|
| `LIVE_DRIVER_URL` | always (secret) | The driver for this run, reachable from the cloud over TLS: `postgres://…?sslmode=require` (or `verify-ca`, `verify-full`) or `rediss://…`. A free managed database is enough. Every namespace the run makes is deleted at the end. |

### `ecs`: ECS RunTask

| Setting | Required | What it is |
|---|---|---|
| `AWS_ACCESS_KEY_ID` | yes (secret) | The access key id of the run's IAM principal: `ecs:RunTask`, `ecs:DescribeTasks`, `ecs:StopTask`, `ecs:DescribeClusters`, `ecs:DescribeTaskDefinition`, and `iam:PassRole` on the task's roles. |
| `AWS_SECRET_ACCESS_KEY` | yes (secret) | Its secret access key. |
| `AWS_SESSION_TOKEN` | no (secret) | A session token, for temporary credentials. |
| `AWS_REGION` | yes | The region. |
| `LIVE_AWS_ROLE_ARN` | no | A second role to assume (`sts:AssumeRole`), for one summon on the `assumeRole` path. |
| `LIVE_ECS_CLUSTER` | yes | A cluster with the FARGATE and FARGATE_SPOT capacity providers. |
| `LIVE_ECS_TASK_DEFINITION` | yes | `family:revision`; its container `worker` runs the image above, 0.25 vCPU, 0.5 GB, `stopTimeout` 30. |
| `LIVE_ECS_SUBNET` | yes | A subnet with outbound access to the driver (a public IP is assigned). |
| `LIVE_ECS_SECURITY_GROUP` | yes | A security group for the task. |

Bound: under $0.05 (about 12 tasks of 0.25 vCPU and 0.5 GB for up to 3
minutes each).

### `lambda`: Lambda Invoke

| Setting | Required | What it is |
|---|---|---|
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_REGION` | as for `ecs` | A principal with `lambda:InvokeFunction`, `lambda:GetFunctionConfiguration` and `lambda:GetFunctionEventInvokeConfig` on the function. |
| `LIVE_LAMBDA_FUNCTION` | yes | The function's name: a container image running the worker, 512 MB, a 5-minute timeout, asynchronous retries at 0. |
| `LIVE_LAMBDA_ARN` | yes | The same function's ARN. |
| `LIVE_LAMBDA_ALIAS` | yes | An alias of it, e.g. `live`. |

Bound: under $0.02 (about 10 invocations of 512 MB for up to 2 minutes).

### `fly`: Fly Machines

| Setting | Required | What it is |
|---|---|---|
| `FLY_API_TOKEN` | yes (secret) | A deploy token for the app (`fly tokens deploy`). |
| `LIVE_FLY_APP` | yes | The app. |
| `LIVE_FLY_REGION` | yes | The region for the Machines create mode makes, e.g. `ams`. |
| `LIVE_FLY_MACHINES` | yes | Two stopped Machine ids of the app, comma-separated, created from the image above with no `services`. Create mode uses the first one's image. |

Bound: under $0.02 (about 10 Machine runs of shared-cpu-1x, 256 MB, for up
to 3 minutes each). Stopped Machines cost only their root file system.

### `cloud-run`: Cloud Run jobs

| Setting | Required | What it is |
|---|---|---|
| `GOOGLE_APPLICATION_CREDENTIALS` | yes | The path of a service-account key file with `run.jobs.runWithOverrides`, `run.executions.get` and `run.executions.cancel` (`roles/run.developer`). The path is printed; the file is read only by the provider. |
| `LIVE_GCP_PROJECT` | yes | The project id. |
| `LIVE_GCP_REGION` | yes | The region. |
| `LIVE_CLOUD_RUN_JOB` | yes | The job; its container `worker` runs the image above, `maxRetries` 0, a 10-minute task timeout. |

Bound: under $0.05, an estimate (about 10 tasks of 1 vCPU and 512 MiB for up
to 3 minutes each).

### `cloud-run-pool`: Cloud Run worker pools

| Setting | Required | What it is |
|---|---|---|
| `GOOGLE_APPLICATION_CREDENTIALS`, `LIVE_GCP_PROJECT`, `LIVE_GCP_REGION` | as for `cloud-run` | With `run.workerpools.get` and `run.workerpools.update` on the pool. |
| `LIVE_CLOUD_RUN_POOL` | yes | The pool, deployed with manual scaling at 0 instances, its container's `args` set to the static arguments a run prints (its namespace is fixed, `bunnery-live-pool`, so they do not change between runs). |

Bound: under $0.05, an estimate. The run sets the count back to 0 at the
end, whatever happened.

### `aca`: Container Apps jobs

| Setting | Required | What it is |
|---|---|---|
| `AZURE_TENANT_ID` | yes | The service principal's tenant. |
| `AZURE_CLIENT_ID` | yes | Its client id. |
| `AZURE_CLIENT_SECRET` | yes (secret) | Its client secret. The principal needs read, start and stop on the job. |
| `LIVE_AZURE_SUBSCRIPTION` | yes | The subscription id. |
| `LIVE_AZURE_RESOURCE_GROUP` | yes | The resource group. |
| `LIVE_ACA_JOB` | yes | The job: a manual trigger, replica retry limit 0, a 10-minute replica timeout, its container `worker` running the image above. |

Bound: under $0.02, an estimate (about 10 replicas of 0.25 vCPU and 0.5 GiB
for up to 3 minutes each).

### `render`: Render one-off jobs

| Setting | Required | What it is |
|---|---|---|
| `RENDER_API_KEY` | yes (secret) | An API key. It reaches every service its owner can see, so a workspace of its own for the run is safer. |
| `LIVE_RENDER_SERVICE` | yes | The base service (`srv-…`): a background worker built from a repository holding `worker.ts` and `@bunnery/jobs`, with `LIVE_DRIVER_URL` in its environment. Jobs run `bun worker.ts` on its last build. |
| `LIVE_RENDER_PLAN` | no | A plan other than the service's, for one more summon. |

Bound: under $0.02, an estimate (about 6 jobs for up to 3 minutes each).

### `ssh`: SSH with systemd-run

| Setting | Required | What it is |
|---|---|---|
| `LIVE_SSH_KEY_FILE` | yes | The private key's path, passed to `ssh`. The script never reads it. |
| `LIVE_SSH_HOST` | yes | A Linux host with systemd that you control. |
| `LIVE_SSH_PORT` | no | Its port (default 22). |
| `LIVE_SSH_USER` | yes | The login user, with lingering on (`loginctl enable-linger <user>`). |
| `LIVE_SSH_HOST_KEY` | yes | The host's public key, as `ssh-keyscan` prints it, from a channel you trust. |
| `LIVE_SSH_BUN` | yes | Bun's absolute path on the host. |
| `LIVE_SSH_ENTRY` | yes | The worker file's absolute path on the host, with `LIVE_DRIVER_URL` available to it there. |

Bound: nothing beyond the host.

## What each section runs

`bun e2e/live.ts --dry-run` prints it. In short, for each section:

1. `validate()`, and a read-only `validate()` of a resource that does not
   exist, recording the error the platform gives;
2. single summons (three on the main variant, one on each other: FARGATE_SPOT,
   the assumed role, Lambda by ARN and by alias, Fly wake and create mode, the
   other Render plan), each waiting until the worker has claimed and finished
   its job, with the time to the first claim;
3. a shared unit: one group of two queues, `count: 2` on ECS, Cloud Run jobs
   and Container Apps, one unit elsewhere (not on the worker pool);
4. a summon cancelled at once, then the state it leaves (where the provider
   has `cancel()`).

## Not covered by the script

These checks from the plan need a hand run, since they change the platform's
setup or need conditions the script should not force:

- Lambda's `validate()` warning for asynchronous retries above 0 (change the
  function's setting and run `--only lambda` again);
- the ECS overrides cap, a second `clientToken` with other parameters, and a
  role without `iam:PassRole`;
- Fly: a held lease's answer, `start` on a started Machine, a token for
  another app;
- the worker pool: a scale-up from 1 to 2 with a busy instance, `at-capacity`
  at `maxInstances`, a stale etag, a redeploy with a changed argument, the
  restart takeover;
- Container Apps with a schedule trigger, and the `secretRef` check on the
  job's `env`;
- SSH: a wrong host key, the forced-command key, `multiplex`, a short
  `maxLifetime`;
- every quota or capacity answer (they are recorded when seen, never forced).

The README of @bunnery/jobs says each provider is not yet checked against a
live account; that stays true until this script has been run.
