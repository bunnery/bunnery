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
bun e2e/live.ts --help                                 # every setting, and how to get it
bun e2e/live.ts --env-template > ~/bunnery-live.env    # a template of every setting, to fill in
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
- `--env-template` prints a commented shell file of every setting (with
  `--only`, of those sections' and the driver's): one `export NAME=` line
  each, every value blank, and above it what the setting is, whether it is
  required, its format, an example (none for a secret) and how to get it.
  It calls nothing and needs no credential. See
  [Getting each setting](#getting-each-setting).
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
| `LIVE_LAMBDA_FUNCTION` | yes | The function's name: a container image whose handler reads its summon from the invoke payload (see [`lambda`](#lambda) below), 512 MB, a 5-minute timeout, asynchronous retries at 0. |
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
| `GOOGLE_APPLICATION_CREDENTIALS` | yes | The path of a service-account key file with `run.jobs.get`, `run.jobs.runWithOverrides`, `run.executions.get` and `run.executions.cancel` on the job. The path is printed; the file is read only by the provider. |
| `LIVE_GCP_PROJECT` | yes | The project id. |
| `LIVE_GCP_REGION` | yes | The region. |
| `LIVE_CLOUD_RUN_JOB` | yes | The job; its container `worker` runs the image above, `maxRetries` 0, a 10-minute task timeout. |

Bound: under $0.05, an estimate (about 10 tasks of 1 vCPU and 512 MiB for up
to 3 minutes each).

### `cloud-run-pool`: Cloud Run worker pools

| Setting | Required | What it is |
|---|---|---|
| `GOOGLE_APPLICATION_CREDENTIALS`, `LIVE_GCP_PROJECT`, `LIVE_GCP_REGION` | as for `cloud-run` | With `run.workerpools.get` and `run.workerpools.update` on the pool. |
| `LIVE_CLOUD_RUN_POOL` | yes | The pool, deployed with manual scaling at 0 instances, its container's `args` set to the static arguments `--dry-run --only cloud-run-pool` prints (its namespace is fixed, `bunnery-live-pool`, so they do not change between runs). |

Bound: under $0.05, an estimate. The run sets the count back to 0 at the
end, whatever happened.

### `aca`: Container Apps jobs

| Setting | Required | What it is |
|---|---|---|
| `AZURE_TENANT_ID` | yes | The service principal's tenant. |
| `AZURE_CLIENT_ID` | yes | Its client id. |
| `AZURE_CLIENT_SECRET` | yes (secret) | Its client secret. The principal needs read, start and stop on the job (Container Apps Jobs Operator, on the job). |
| `LIVE_AZURE_SUBSCRIPTION` | yes | The subscription id. |
| `LIVE_AZURE_RESOURCE_GROUP` | yes | The resource group. |
| `LIVE_ACA_JOB` | yes | The job: a manual trigger, replica retry limit 0, a 10-minute replica timeout, its container `worker` running the image above. |

Bound: under $0.02, an estimate (about 10 replicas of 0.25 vCPU and 0.5 GiB
for up to 3 minutes each).

### `render`: Render one-off jobs

| Setting | Required | What it is |
|---|---|---|
| `RENDER_API_KEY` | yes (secret) | An API key for one workspace, with Services at Read & write (which covers one-off jobs). It reaches every service in that workspace, so a workspace of its own for the run is safer. |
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
| `LIVE_SSH_HOST_KEY` | yes | The host's public key without its host name (`ssh-ed25519 AAAA…`), from a channel you trust. |
| `LIVE_SSH_BUN` | yes | Bun's absolute path on the host. |
| `LIVE_SSH_ENTRY` | yes | The worker file's absolute path on the host, with `LIVE_DRIVER_URL` available to it there. |

Bound: nothing beyond the host.

## Getting each setting

Each subsection below makes what one section needs, step by step, gives the
permissions as a policy to paste, and says how to undo it after the run. The
examples use placeholders: `123456789012` for the AWS account, `eu-west-1`,
`my-live-project`, `bunnery-live` and `bunnery-live-worker` for names. Use
your own.

**Where the values go.** Start from the template, fill it in as you go, and
load it only into the shell that runs the script:

```bash
cd packages/jobs
bun e2e/live.ts --env-template --only ecs,fly > ~/bunnery-live.env   # outside the repository
chmod 600 ~/bunnery-live.env
# … fill in each `export NAME=` line, following the steps below …
set -a; . ~/bunnery-live.env; set +a
bun --no-env-file e2e/live.ts --dry-run --only ecs,fly
bun --no-env-file e2e/live.ts --only ecs,fly
```

The script never reads that file. Delete it when you have undone the
section's credentials.

**Give each run its own resources.** Every step below makes something used
only by these checks (a user, an app, a project, a resource group, a
workspace, a host user), so the run's credentials reach nothing else and the
undo is a deletion.

**The worker image.** Most sections run the image in [The worker](#the-worker).
Build it and push it to the platform's registry (Amazon ECR, Google Artifact
Registry, Azure Container Registry or Fly's), and give its reference where a
step says `<worker image>`.

### The driver

1. Create a small managed Postgres (with TLS) or Redis (with TLS) that the
   internet can reach. A free tier is enough: the run makes a few namespaces
   and deletes them at the end.
2. Copy its connection URL. Postgres needs `?sslmode=require` (or
   `verify-ca`, `verify-full`); Redis needs `rediss://`.
3. It is `LIVE_DRIVER_URL`, in your template.
4. Put the same URL in each unit's own environment, as each section's steps
   say: the summon never carries it.
5. **Undo:** delete the database, or rotate its password.

### `ecs`

The run calls `RunTask` (FARGATE, then FARGATE_SPOT, with no tags),
`DescribeTasks`, `StopTask`, `DescribeClusters` and `DescribeTaskDefinition`,
and `sts:AssumeRole` when `LIVE_AWS_ROLE_ARN` is set.

1. **The cluster.**
   `aws ecs create-cluster --cluster-name bunnery-live --capacity-providers FARGATE FARGATE_SPOT`.
   That is `LIVE_ECS_CLUSTER`.
2. **The network.** Pick a public subnet of the cluster's VPC, one with a
   route to an internet gateway (VPC console, Subnets): `LIVE_ECS_SUBNET`. The
   task gets a public IP to reach the driver. Make a security group in that
   VPC with no inbound rule and outbound access to the driver's port:
   `aws ec2 create-security-group --group-name bunnery-live --description "bunnery live checks" --vpc-id <vpc>`.
   That is `LIVE_ECS_SECURITY_GROUP`.
3. **The roles.** An execution role, `bunnery-live-execution`, that
   `ecs-tasks.amazonaws.com` may assume, with the managed policy
   `AmazonECSTaskExecutionRolePolicy` (it pulls the image from ECR and writes
   the logs). The worker calls no AWS API, so a task role is optional; if you
   add one, name it `bunnery-live-task`.
4. **The task definition.** Register a Fargate task of 0.25 vCPU and 0.5 GB
   whose container is named `worker`, runs `<worker image>`, has
   `stopTimeout` 30 and `LIVE_DRIVER_URL` in its `environment` (or in
   `secrets`, from Secrets Manager, which the execution role must then be able
   to read):
   `aws ecs register-task-definition --cli-input-json file://task.json`.
   Its `family:revision`, e.g. `bunnery-live-worker:1`, is
   `LIVE_ECS_TASK_DEFINITION`.
5. **The run's user.** IAM console, Users, Create user `bunnery-live`, with no
   console access. Attach this inline policy (Add permissions, Create inline
   policy, JSON), with your region and account:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "RunTheTaskDefinitionOnTheCluster",
         "Effect": "Allow",
         "Action": "ecs:RunTask",
         "Resource": "arn:aws:ecs:eu-west-1:123456789012:task-definition/bunnery-live-worker:*",
         "Condition": {
           "ArnEquals": { "ecs:cluster": "arn:aws:ecs:eu-west-1:123456789012:cluster/bunnery-live" }
         }
       },
       {
         "Sid": "WatchAndStopTheTasks",
         "Effect": "Allow",
         "Action": ["ecs:DescribeTasks", "ecs:StopTask"],
         "Resource": "arn:aws:ecs:eu-west-1:123456789012:task/bunnery-live*/*"
       },
       {
         "Sid": "ReadTheClusterAndTheMissingOne",
         "Effect": "Allow",
         "Action": "ecs:DescribeClusters",
         "Resource": "arn:aws:ecs:eu-west-1:123456789012:cluster/bunnery-live*"
       },
       {
         "Sid": "ReadTaskDefinitions",
         "Effect": "Allow",
         "Action": "ecs:DescribeTaskDefinition",
         "Resource": "*"
       },
       {
         "Sid": "PassOnlyTheTaskRoles",
         "Effect": "Allow",
         "Action": "iam:PassRole",
         "Resource": [
           "arn:aws:iam::123456789012:role/bunnery-live-execution",
           "arn:aws:iam::123456789012:role/bunnery-live-task"
         ],
         "Condition": { "StringEquals": { "iam:PassedToService": "ecs-tasks.amazonaws.com" } }
       }
     ]
   }
   ```

   `DescribeClusters` names `bunnery-live*` so that the read-only check of a
   cluster that does not exist (`bunnery-live-bunnery-live-missing`) gets
   "missing" from ECS rather than "access denied" from IAM.
   `DescribeTaskDefinition` takes no resource, so it is `*`. `iam:PassRole`
   is limited to the task's own roles, and only towards ECS tasks.
6. **Its key.** Security credentials, Create access key, "Application running
   outside AWS" (or `aws iam create-access-key --user-name bunnery-live`).
   The key id is `AWS_ACCESS_KEY_ID`; the secret, shown once, is
   `AWS_SECRET_ACCESS_KEY`. `AWS_REGION` is the cluster's region. Leave
   `AWS_SESSION_TOKEN` blank, unless you use temporary credentials instead
   (`aws sts get-session-token` or `aws sts assume-role` prints all three).
7. **The assumed role (optional).** For the one summon on the `assumeRole`
   path, create a role `bunnery-live-assumed` whose trust policy lets the user
   assume it:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Principal": { "AWS": "arn:aws:iam::123456789012:user/bunnery-live" },
         "Action": "sts:AssumeRole"
       }
     ]
   }
   ```

   Attach the policy of step 5 to the role, and add this statement to the
   user's policy:
   `{ "Effect": "Allow", "Action": "sts:AssumeRole", "Resource": "arn:aws:iam::123456789012:role/bunnery-live-assumed" }`.
   The role's ARN is `LIVE_AWS_ROLE_ARN`.
8. **Undo:** `aws iam delete-access-key --user-name bunnery-live --access-key-id <id>`,
   then delete the user and its inline policy, the assumed role, the task
   definition (`aws ecs deregister-task-definition`, then
   `aws ecs delete-task-definitions`), the cluster (`aws ecs delete-cluster`)
   and the security group.

Not confirmed by the pages below: that a task definition without a task role
needs no `iam:PassRole` for it (the policy allows both roles either way).

### `lambda`

The run calls `Invoke` (asynchronous), `GetFunctionConfiguration` and
`GetFunctionEventInvokeConfig`, on the function by name, by ARN and by an
alias.

1. **A handler.** Lambda calls a handler with the invoke's payload, not a
   command line, and the summon arrives in the payload as
   `{ "bunJobsSummon": { "argv": [...] } }`. `worker.ts` reads its summon from
   its command line, so the function needs a handler of its own that reads
   `event.bunJobsSummon.argv`, passes it to `summonedFromArgs()`, and runs the
   workers with `runSummoned(workers, { mode: "in-invocation", deadline })`,
   as the package README's AWS Lambda section shows, on a runtime that runs
   Bun (a custom runtime in a container image). This directory does not
   provide that handler yet.
2. **The function.** Lambda console, Create function, Container image, name
   `bunnery-live-worker`, from that image: 512 MB, a 5-minute timeout,
   `LIVE_DRIVER_URL` in its environment variables. Then Configuration,
   Asynchronous invocation: retry attempts 0. Its name is
   `LIVE_LAMBDA_FUNCTION`; its ARN, on the same page (or
   `aws lambda get-function --function-name bunnery-live-worker --query Configuration.FunctionArn`),
   is `LIVE_LAMBDA_ARN`.
3. **The alias.**
   `aws lambda publish-version --function-name bunnery-live-worker`, then
   `aws lambda create-alias --function-name bunnery-live-worker --name live --function-version 1`
   (the version it printed). `live` is `LIVE_LAMBDA_ALIAS`.
4. **The run's user**, as in `ecs` steps 5 and 6, with this policy instead
   (or beside it, for both sections):

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Sid": "InvokeAndReadTheFunction",
         "Effect": "Allow",
         "Action": [
           "lambda:InvokeFunction",
           "lambda:GetFunctionConfiguration",
           "lambda:GetFunctionEventInvokeConfig"
         ],
         "Resource": "arn:aws:lambda:eu-west-1:123456789012:function:bunnery-live-worker*"
       }
     ]
   }
   ```

   The trailing `*` covers the alias (`function:bunnery-live-worker:live`)
   and the read-only check of a function that does not exist
   (`bunnery-live-worker-bunnery-live-missing`). The key fills
   `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` (blank
   for a user's own key) and `AWS_REGION` as for `ecs`.
5. **Undo:** delete the access key and the user, then the alias and the
   function (`aws lambda delete-function --function-name bunnery-live-worker`).

### `fly`

The run calls the Machines API on one app: `GET` a Machine, lease it, start
it, release the lease, create a Machine, stop a Machine.

1. **An app of its own.** `fly apps create bunnery-live`. That is
   `LIVE_FLY_APP`.
2. **The driver URL.** `fly secrets set -a bunnery-live LIVE_DRIVER_URL='<the URL>'`.
   App secrets reach every Machine of the app at boot, the ones the run
   creates included.
3. **Two stopped Machines.** Push the worker image to Fly's registry
   (`fly auth docker`, then `docker push registry.fly.io/bunnery-live:live`),
   then, twice:
   `fly machine create registry.fly.io/bunnery-live:live -a bunnery-live -r ams --vm-memory 256`.
   It creates each Machine stopped, with no services. `fly machine list -a bunnery-live`
   shows their ids: both, comma-separated, are `LIVE_FLY_MACHINES`. The
   region is `LIVE_FLY_REGION`.
4. **The token.** `fly tokens create deploy -a bunnery-live -x 24h -n bunnery-live`.
   A deploy token can manage and deploy that one app and nothing else; the
   expiry keeps it from outliving the run. It is `FLY_API_TOKEN`.
5. **Undo:** `fly tokens list -a bunnery-live`, then `fly tokens revoke <id>`;
   `fly apps destroy bunnery-live` removes the Machines and the secret.

### `cloud-run`

The run calls `jobs.get`, `jobs.run` with overrides, `executions.get` and
`executions.cancel`, and checks its permissions with `testIamPermissions`.

1. **The project.** `gcloud projects create my-live-project`, link a billing
   account, then
   `gcloud services enable run.googleapis.com --project my-live-project`.
   Its id is `LIVE_GCP_PROJECT`.
2. **The job.** Push the worker image to Artifact Registry, put the driver's
   URL in Secret Manager (`gcloud secrets create live-driver-url --data-file=-`),
   and create the job with its container named `worker`:
   `gcloud run jobs create bunnery-live-worker --region europe-west1 --max-retries 0 --task-timeout 10m --container worker --image <worker image> --set-secrets LIVE_DRIVER_URL=live-driver-url:latest`.
   The job's own service account (the default compute one, unless you name
   another with `--service-account`) needs `roles/secretmanager.secretAccessor`
   on that secret. The job is `LIVE_CLOUD_RUN_JOB`; the region is
   `LIVE_GCP_REGION`.
3. **The run's service account.**
   `gcloud iam service-accounts create bunnery-live --project my-live-project`.
4. **Its role.** A custom role with exactly what the run calls:

   ```bash
   gcloud iam roles create bunneryLiveJobs --project my-live-project \
     --title "bunnery live checks: Cloud Run jobs" \
     --permissions run.jobs.get,run.jobs.run,run.jobs.runWithOverrides,run.executions.get,run.executions.cancel
   gcloud run jobs add-iam-policy-binding bunnery-live-worker --region europe-west1 \
     --member serviceAccount:bunnery-live@my-live-project.iam.gserviceaccount.com \
     --role projects/my-live-project/roles/bunneryLiveJobs
   ```

   The predefined `roles/run.developer` covers it too, but reaches much more.
   `roles/run.jobsExecutorWithOverrides` lacks `run.jobs.get` and
   `run.executions.get`, which the run reads.
5. **Its key file.**
   `gcloud iam service-accounts keys create ~/.config/bunnery-live/gcp-key.json --iam-account bunnery-live@my-live-project.iam.gserviceaccount.com`.
   Keep it outside the repository. Its path is
   `GOOGLE_APPLICATION_CREDENTIALS`.
6. **Undo:** `gcloud iam service-accounts keys delete <key id> --iam-account …`,
   then delete the service account, the custom role, the job and the secret,
   or the whole project (`gcloud projects delete my-live-project`).

Not confirmed by the pages below: whether running a job with overrides also
needs `iam.serviceAccounts.actAs` on the job's own service account. If the
run's permission check reports it, grant `roles/iam.serviceAccountUser` on
that account to `bunnery-live@…`.

### `cloud-run-pool`

The run calls the pool's `get` and an update of its instance count
(`scaling.manualInstanceCount`, from 0 to 1 and back), and checks its
permissions with `testIamPermissions`.

1. **The project, the run's service account and its key file,** as in
   `cloud-run` steps 1, 3 and 5: `LIVE_GCP_PROJECT`, `LIVE_GCP_REGION`,
   `GOOGLE_APPLICATION_CREDENTIALS`. One service account can serve both
   sections.
2. **The static arguments.** `bun e2e/live.ts --dry-run --only cloud-run-pool`
   prints them, without any setting:
   `cloud-run-pool: deploy the pool with these static arguments: …`. They are
   the same for every pool and every run.
3. **The pool.** Deploy it with its container named `worker`, those
   arguments, the driver's URL and manual scaling:
   `gcloud run worker-pools deploy bunnery-live-pool --region europe-west1 --container worker --image <worker image> --args=<the static arguments, comma-separated> --set-secrets LIVE_DRIVER_URL=live-driver-url:latest --instances 1`.
   Then set it to 0 instances, as the run will (the provider's own call):

   ```bash
   curl -X PATCH -H "Authorization: Bearer $(gcloud auth print-access-token)" \
     -H "Content-Type: application/json" -d '{"scaling":{"manualInstanceCount":0}}' \
     "https://run.googleapis.com/v2/projects/my-live-project/locations/europe-west1/workerPools/bunnery-live-pool?updateMask=scaling.manualInstanceCount"
   ```

   The pool's name is `LIVE_CLOUD_RUN_POOL`.
4. **Its role.**

   ```bash
   gcloud iam roles create bunneryLivePool --project my-live-project \
     --title "bunnery live checks: Cloud Run worker pool" \
     --permissions run.workerpools.get,run.workerpools.update
   gcloud run worker-pools add-iam-policy-binding bunnery-live-pool --region europe-west1 \
     --member serviceAccount:bunnery-live@my-live-project.iam.gserviceaccount.com \
     --role projects/my-live-project/roles/bunneryLivePool
   ```

5. **Undo:** `gcloud run worker-pools delete bunnery-live-pool --region europe-west1`,
   the custom role, and the key and service account as for `cloud-run`.

Not confirmed by the pages below: whether `gcloud run worker-pools deploy`
takes `--instances 0` (its reference says a positive integer, hence the
`PATCH`), and whether updating a pool's instance count needs
`iam.serviceAccounts.actAs` on the pool's service account. If the run's
permission check reports it, grant `roles/iam.serviceAccountUser` on that
account.

### `aca`

The run gets a token for `https://management.azure.com/.default` and calls,
on the job: `GET` the job, `start`, `GET` an execution, and an execution's
`stop`.

1. **A resource group of its own.**
   `az group create --name bunnery-live --location westeurope`. That is
   `LIVE_AZURE_RESOURCE_GROUP`; `az account show --query id -o tsv` is
   `LIVE_AZURE_SUBSCRIPTION`.
2. **The environment and the job.** Push the worker image to a registry the
   job can pull from, then:

   ```bash
   az containerapp env create --name bunnery-live --resource-group bunnery-live --location westeurope
   az containerapp job create --name bunnery-live-worker --resource-group bunnery-live \
     --environment bunnery-live --trigger-type Manual \
     --replica-timeout 600 --replica-retry-limit 0 --replica-completion-count 1 --parallelism 1 \
     --container-name worker --image <worker image> --cpu 0.25 --memory 0.5Gi \
     --secrets live-driver-url='<the URL>' --env-vars LIVE_DRIVER_URL=secretref:live-driver-url
   ```

   The job is `LIVE_ACA_JOB`.
3. **The run's service principal**, with the built-in role Container Apps Jobs
   Operator ("Read, start, and stop Container Apps jobs") on the job alone:

   ```bash
   JOB_ID=$(az containerapp job show --name bunnery-live-worker --resource-group bunnery-live --query id -o tsv)
   az ad sp create-for-rbac --name bunnery-live --role "Container Apps Jobs Operator" --scopes "$JOB_ID"
   ```

   It prints `appId` (`AZURE_CLIENT_ID`), `password` (`AZURE_CLIENT_SECRET`,
   shown once) and `tenant` (`AZURE_TENANT_ID`). The secret lasts a year
   unless you pass `--years`.

   For less than the built-in role (it also reads role assignments, manages
   classic alert rules and may join the environment), a custom role with
   these actions, assignable at the job:
   `microsoft.app/jobs/read`, `microsoft.app/jobs/start/action`,
   `microsoft.app/jobs/execution/read`, `microsoft.app/jobs/executions/read`
   and `microsoft.app/jobs/stop/execution/action`.
4. **Undo:** `az ad sp delete --id <appId>`, then
   `az group delete --name bunnery-live`.

Not confirmed by the pages below: that the API's stop of one execution
(`…/executions/{name}/stop`) is the operation
`microsoft.app/jobs/stop/execution/action`; the built-in role covers it
either way (`Microsoft.App/jobs/*/action`).

### `render`

The run calls `GET` the service, `POST` a one-off job, `GET` the job and
cancel it.

1. **A workspace of its own** (Workspace menu, New workspace), so the key
   reaches nothing else.
2. **The base service.** New, Background Worker, from a repository holding
   `worker.ts` and the Dockerfile in [The worker](#the-worker), with the
   Docker runtime and `LIVE_DRIVER_URL` in its environment. Wait for its
   first build. Its id (`srv-…`, in its URL and Settings) is
   `LIVE_RENDER_SERVICE`. Jobs run `bun worker.ts` on its last build.
3. **The key.** Account Settings, API Keys, Create API key: a name, the run's
   workspace, and Services at **Read & write**, the only level that covers
   one-off jobs (Read cannot start one). Nothing else is needed. Generate it
   and copy it at once, since it is shown once: `RENDER_API_KEY`.
4. **Another instance type (optional).** `LIVE_RENDER_PLAN` names one, for
   one more summon on it; leave it blank to skip it.
5. **Undo:** delete the key (API Keys, the trash icon), then the service, or
   the workspace.

### `ssh`

The run connects with `ssh` (`BatchMode=yes`, `IdentitiesOnly=yes`, the
pinned host key alone), then runs `systemd-run --user`, `systemctl --user`
and `loginctl show-user` as the login user.

1. **A key of its own**, on the machine that runs the script:
   `ssh-keygen -t ed25519 -f ~/.ssh/bunnery-live -C bunnery-live`, with no
   passphrase, or with one and the key loaded into `ssh-agent`. Its path is
   `LIVE_SSH_KEY_FILE`.
2. **A user of its own on the host** (a Linux host with systemd):
   `sudo useradd -m bunnery`, then add `~/.ssh/bunnery-live.pub` to
   `/home/bunnery/.ssh/authorized_keys` (mode 600, owned by `bunnery`). The
   user is `LIVE_SSH_USER`; the host is `LIVE_SSH_HOST`, and its port
   `LIVE_SSH_PORT` (blank for 22).
3. **Lingering**, so the user's units outlive the login:
   `sudo loginctl enable-linger bunnery`.
4. **The host key, from a channel you trust.** On the host itself:
   `cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub`. From the network,
   `ssh-keyscan -t ed25519 <host> | cut -d' ' -f2-` prints the same line, but
   only trust it over a network you trust. The line, without the host name,
   is `LIVE_SSH_HOST_KEY`.
5. **Bun and the worker**, as that user:
   `curl -fsSL https://bun.sh/install | bash`, then `command -v bun`
   (`LIVE_SSH_BUN`, e.g. `/home/bunnery/.bun/bin/bun`). Copy `worker.ts` into
   `/home/bunnery/live/`, run `bun add @bunnery/jobs` there, and give the
   user's units the driver URL:
   `systemctl --user set-environment LIVE_DRIVER_URL='<the URL>'` (lost when
   the user manager restarts; `~/.config/environment.d/` keeps it). The
   file's path is `LIVE_SSH_ENTRY`.
6. **Undo:** remove the key's line from `authorized_keys` and
   `~/.ssh/bunnery-live*`, then `sudo loginctl disable-linger bunnery` and
   `sudo userdel -r bunnery`.

### The pages these steps follow

- AWS: [Amazon ECS actions, resources and condition keys](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonelasticcontainerservice.html),
  [AWS Lambda actions, resources and condition keys](https://docs.aws.amazon.com/service-authorization/latest/reference/list_awslambda.html).
- Fly: [`fly tokens create deploy`](https://docs.fly.io/flyctl/tokens-create-deploy),
  [`fly tokens revoke`](https://docs.fly.io/flyctl/tokens-revoke),
  [`fly machine create`](https://docs.fly.io/flyctl/machine-create),
  [secrets](https://docs.fly.io/apps/secrets).
- Google Cloud: [Cloud Run IAM roles](https://docs.cloud.google.com/run/docs/reference/iam/roles),
  [`gcloud run jobs create`](https://docs.cloud.google.com/sdk/gcloud/reference/run/jobs/create),
  [`gcloud run worker-pools deploy`](https://docs.cloud.google.com/sdk/gcloud/reference/run/worker-pools/deploy),
  [`gcloud run worker-pools update`](https://docs.cloud.google.com/sdk/gcloud/reference/run/worker-pools/update).
- Azure: [built-in roles for containers](https://learn.microsoft.com/en-us/azure/role-based-access-control/built-in-roles/containers#container-apps-jobs-operator),
  [Microsoft.App operations](https://learn.microsoft.com/en-us/azure/role-based-access-control/permissions/compute#microsoftapp),
  [`az ad sp`](https://learn.microsoft.com/en-us/cli/azure/ad/sp?view=azure-cli-latest),
  [`az containerapp job`](https://learn.microsoft.com/en-us/cli/azure/containerapp/job?view=azure-cli-latest).
- Render: [API keys](https://render.com/docs/api-keys),
  [one-off jobs](https://render.com/docs/one-off-jobs).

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
