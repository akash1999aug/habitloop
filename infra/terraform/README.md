# HabitLoop on AWS - Terraform

Infrastructure-as-code for the cloud deployment of HabitLoop: three-tier VPC, ECS Fargate services behind
an ALB, S3 + CloudFront for the web app, RDS PostgreSQL, DynamoDB, EventBridge + SQS + Lambda, Secrets
Manager and CloudWatch. Everything is created from this directory; the only inputs outside it are
`infra/events/rules.json` (event routing, shared with the local emulator) and
`infra/local/postgres/init-databases.sh` (database bootstrap, shared with docker compose).

```
infra/terraform
|-- bootstrap/                 S3 bucket for the Terraform state (run once, local state)
|-- environments/dev/          root module: wiring (main.tf), service catalogue (locals.tf, services.tf),
|                              variables, outputs, backend.hcl.example, terraform.tfvars.example,
|                              tests/plan.tftest.hcl + tests/services.tftest.hcl (offline plan tests, mocked providers)
`-- modules/
    |-- network/               VPC, 3 subnet tiers, IGW, NAT, route tables, NACLs, gateway endpoints, flow logs
    |-- vpc-endpoints/         optional PrivateLink interface endpoints (ecr, logs, secretsmanager, sqs, events, sts)
    |-- security/              security groups (alb, app/ecs, rds, endpoints)
    |-- ecr/                   private repositories (scan on push, immutable tags, lifecycle)
    |-- data/                  RDS PostgreSQL + DynamoDB tables
    |-- messaging/             EventBridge bus/archive/rules/targets (from rules.json) + SQS queues and DLQs
    |-- lambda/                partner-event-processor (container image, async retries, DLQ destination)
    |-- secrets/               Secrets Manager secrets (JWT key, tokens, DB users, origin secret)
    |-- ecs-cluster/           cluster, Container Insights, Service Connect namespace, capacity providers
    |-- ecs-service/           generic Fargate service (task def, roles, TG, listener rule, autoscaling, log metric filters)
    |-- alb/                   public Application Load Balancer, listeners, optional access logs / ACM
    |-- frontend/              S3 asset bucket + CloudFront (OAC, security headers, optional custom domain)
    |-- db-bootstrap/          one-off ECS task that creates the databases / roles on RDS
    |-- observability/         SNS topic, alarms, dashboard
    `-- iam-github-oidc/       optional deploy role for GitHub Actions (OIDC, no stored keys)
```

## 1. Architecture

```
                                  Internet
                                     |  HTTPS (TLS 1.2+, HSTS)
                              +--------------+
                              |  CloudFront  |  (global edge, HTTP/2 + HTTP/3, security headers)
                              +--+--------+--+
        /_app/immutable/*,       |        |  /api/*, /*  (SSR pages, form actions, /stream SSE)
        /favicon.svg, /robots.txt|        |  header X-Origin-Verify: <secret>
                         OAC     v        v
                       +------+  +------------------+      VPC 10.20.0.0/16
                       |  S3  |  | ALB  (public     |      public  10.20.0.0/24 10.20.1.0/24   ALB, NAT
                       +------+  | subnets, alb-sg) |      app     10.20.10.0/24 10.20.11.0/24 ECS tasks
                                 +--------+---------+      data    10.20.20.0/24 10.20.21.0/24 RDS (no internet)
                  path rules: /api/auth*,users*,tenants* -> user-service      :3001
                              /api/activities*           -> activity-service  :3002
                              /api/challenges*           -> challenge-service :3003
                              /api/integrations*         -> integration-service :3004
                              /api/analytics*            -> analytics-service :3005
                              /api/recommendations*      -> recommendation-service :3006
                              /*                         -> web (SvelteKit)   :3000
                                          |
                        +-----------------v------------------+  Service Connect: http://<service>:<port>
                        |  ECS Fargate services (app subnets) |<------------------------------------+
                        +--+-----------+-----------+----------+                                     |
                           |           |           |                                                |
                  PostgreSQL 5432   DynamoDB    EventBridge PutEvents                               |
                           v           v           v                                                |
                      +--------+  +--------+  +-----------------+  rules (from rules.json)  +-------+------+
                      |  RDS   |  | tables |  | bus habitloop-  |-------------------------->| SQS queues   |
                      +--------+  +--------+  | events + archive|   +--> Lambda processor   | (+ DLQs)     |
                                              +-----------------+   +--> CloudWatch Logs    +--------------+
```

Request path: viewers only ever talk to CloudFront. CloudFront serves fingerprinted SvelteKit assets from a
private S3 bucket (Origin Access Control) and forwards everything else to the ALB with a secret header. The ALB
security group only accepts CloudFront's managed prefix list, and every listener rule additionally requires the
secret header (default action: fixed 403), so the services cannot be reached any other way.

## 2. Requirement -> Terraform mapping

| Requirement | Implemented by |
|---|---|
| **Amazon S3** hosts / globally distributes the frontend | `modules/frontend`: private versioned SSE bucket (public access blocked, `BucketOwnerEnforced`, TLS-only policy), CloudFront distribution (HTTP/2+3, `redirect-to-https`, response headers policy with HSTS / nosniff / frame DENY / referrer policy), OAC + bucket policy restricted to this distribution. SvelteKit SSR runs on ECS; static assets are offloaded to S3. |
| **Separate VPC segments** for public access, application, data | `modules/network`: `10.20.0.0/16`, 2 AZs, public / app / data subnets, separate route tables (data tier has no route at all), IGW for public only, NAT for app only, gateway endpoints for S3 + DynamoDB, optional interface endpoints (`modules/vpc-endpoints`) |
| **ALB** in public subnets routing to private backends | `modules/alb` (internet-facing, `drop_invalid_header_fields`, idle timeout 120 s, HTTP 80 / HTTPS 443 with `ELBSecurityPolicy-TLS13-1-2-2021-06`, default 403) + `aws_lb_listener_rule` / target group per service in `modules/ecs-service` |
| **ECS Fargate with Auto Scaling** | `modules/ecs-cluster` (Container Insights `enhanced`, FARGATE / optional FARGATE_SPOT, Service Connect namespace `habitloop.local`), `modules/ecs-service` (task def, circuit breaker + rollback, target tracking CPU 60 % / memory 75 %, SQS queue-depth step scaling for analytics + recommendation), catalogue in `environments/dev/locals.tf` + `services.tf` |
| **Amazon ECR** private repositories | `modules/ecr`: 8 repositories `habitloop/<image>`, scan on push, `IMMUTABLE` tags, AES256 (or KMS), lifecycle: keep 20 images, expire untagged after 7 days |
| **RDS PostgreSQL** transactional data | `modules/data`: PostgreSQL 17, gp3 20 GB encrypted, DB subnet group of the data subnets, `rds.force_ssl=1`, slow-query logging, CloudWatch log exports, 7-day backups, RDS-managed master secret; databases/roles created by `modules/db-bootstrap` |
| **DynamoDB** event-driven / analytics data | `modules/data`: `<prefix>-analytics` and `<prefix>-recommendations`, on-demand, PK/SK strings, TTL `ttl`, point-in-time recovery, SSE |
| **EventBridge + Lambda** integration processing | `modules/messaging` (custom bus, 7-day replay archive, rules + targets generated from `rules.json`, SQS/Lambda/CloudWatch Logs permissions), `modules/lambda` (container image, 256 MB / 15 s, X-Ray active, 2 async retries, on-failure -> `partner-event-processor-dlq`) |
| **SQS** queues + dead-letter queues | `modules/messaging`: 5 consumer queues (visibility 60 s, maxReceiveCount 5, SSE-SQS) each with a 14-day DLQ + stand-alone `partner-event-processor-dlq` |
| **Secrets Manager** + env-var configuration (ConfigMap equivalent) | `modules/secrets` (JWT RSA key, internal token, encryption key, per-service DB users, origin-verify secret); plain configuration is the task definition `environment` map built in `environments/dev/services.tf`; secrets are injected via `secrets.valueFrom` |
| **IAM roles, least privilege per service** | `modules/ecs-service`: per-service **execution role** (pull only its own repo, write only its own log group, read only its own secrets) and **task role** (user: `events:PutEvents`; activity/challenge/integration: + own queue; analytics/recommendation: + own queue and own table; web: none); `modules/lambda` role (PutEvents on one bus, SendMessage to one queue, logs, X-Ray); `modules/db-bootstrap` execution role; `modules/iam-github-oidc` for CI |
| **Security groups, NACLs, private subnets, HTTPS/TLS** | `modules/security` (alb-sg from the CloudFront prefix list, app-sg from alb-sg + itself, rds-sg from app-sg only, endpoints-sg), NACL per tier in `modules/network` (stateless rules documented inline), TLS: CloudFront TLS 1.2+ / HSTS, ALB TLS 1.3 policy, `rds.force_ssl`, `DB_SSL=true`, S3 TLS-only policies |
| **CloudWatch** logging, metrics, dashboards, alarms | log groups `/ecs/habitloop/<service>`, JSON log metric filters (namespace `HabitLoop`: AuthFailures, EventProcessingFailures, EventPublishFailures, WebhookSignatureFailures, UpstreamErrors, ServiceErrors) in `modules/ecs-service`; VPC flow logs in `modules/network`; `modules/observability`: SNS topic, ~50 alarms (API 5xx + latency p95, unhealthy targets, running tasks vs desired, service restarts via ECS task-stopped event, queue depth + age, DLQs, Lambda errors/throttles/duration, RDS CPU/storage/connections, DynamoDB throttling, auth failure spike, event processing failures) and the `<prefix>-overview` dashboard (API, ECS, Messaging, Data, Security, Logs Insights) |
| Terraform state | `bootstrap/`: private, versioned, encrypted S3 bucket; S3-native locking (`use_lockfile = true`) |
| CI/CD | `.github/workflows/ci.yml`, `deploy.yml`, `modules/iam-github-oidc`, `infra/scripts/*.sh` |

## 3. Prerequisites

* An AWS account and credentials with administrator-level access for the first deployment
  (`aws configure` / `AWS_PROFILE`). Region defaults to `us-east-1`.
* Terraform `>= 1.10` (tested with 1.17.2; the S3 backend lock file needs 1.10+), AWS CLI v2, Docker with
  BuildKit, Node.js 24 + npm, git, curl. On Windows run the scripts from Git Bash or WSL.
* Optional: a public Route 53 hosted zone if you want a custom domain and HTTPS between CloudFront and the ALB.

## 4. Deploy step by step

All commands run from the repository root.

**1. Create the state bucket (once).**

```bash
terraform -chdir=infra/terraform/bootstrap init
terraform -chdir=infra/terraform/bootstrap apply
terraform -chdir=infra/terraform/bootstrap output -raw backend_hcl > infra/terraform/environments/dev/backend.hcl
```

**2. Configure the environment.**

```bash
cp infra/terraform/environments/dev/terraform.tfvars.example infra/terraform/environments/dev/terraform.tfvars
# edit: alarm_email, optional domain settings, sizing ...
```

**3. Deploy everything (two phases are handled by the script).**

```bash
infra/scripts/deploy.sh --auto-approve        # drop --auto-approve to review both plans
```

What the script does (you can also run each step by hand, see below):

1. `terraform apply -target=module.ecr` - the registries must exist before images can be pushed;
2. `infra/scripts/push-images.sh` - builds and pushes the 8 images, tag = git short SHA;
3. `terraform apply -var image_tag=<sha>` - the full stack (about 10-15 minutes, CloudFront and RDS are the slow parts);
4. runs the **db-bootstrap** ECS task and waits for it (creates one database and one least-privilege role per service on RDS);
5. forces a new deployment of every ECS service (they could not reach their databases before step 4) and waits until stable;
6. builds the SvelteKit app, `aws s3 sync` of `frontend/web/build/client` (`_app/immutable/*` with a 1-year immutable cache header), CloudFront invalidation;
7. smoke-tests the public URL.

Manual equivalent:

```bash
cd infra/terraform/environments/dev
terraform init -backend-config=backend.hcl
terraform apply -target=module.ecr -var image_tag=$(git rev-parse --short=8 HEAD)
cd ../../.. && IMAGE_TAG=$(git rev-parse --short=8 HEAD) infra/scripts/push-images.sh && cd infra/terraform/environments/dev
terraform apply -var image_tag=$(git rev-parse --short=8 HEAD)
eval "$(terraform output -raw db_bootstrap_run_task_command)"          # one-off DB bootstrap (see output for the command)
aws ecs update-service --cluster $(terraform output -raw ecs_cluster_name) --service user-service --force-new-deployment   # ... for each service
```

**4. Smoke test.**

```bash
APP=$(terraform -chdir=infra/terraform/environments/dev output -raw app_url)
curl -sI  $APP/                      # 303 -> /onboarding - SvelteKit SSR through CloudFront -> ALB -> web
curl -s -o /dev/null -w '%{http_code}\n' $APP/onboarding            # 200 - sign in / register page
curl -s -o /dev/null -w '%{http_code}\n' $APP/api/activities        # 401 - routed to activity-service (needs a bearer token)
curl -s -o /dev/null -w '%{http_code}\n' $APP/api/analytics/me/summary    # 401 - analytics-service
curl -s -o /dev/null -w '%{http_code}\n' $APP/api/challenges        # 401 - challenge-service
curl -s -o /dev/null -w '%{http_code}\n' $APP/api/recommendations   # 401 - recommendation-service
curl -m 8 -s -o /dev/null -w '%{http_code}\n' http://$(terraform -chdir=infra/terraform/environments/dev output -raw alb_dns_name)/   # times out: ALB only accepts CloudFront
```

Then open `$APP`, register a tenant, log a habit, connect a partner under *Integrations* and use *Simulate*:
the event flows integration-service -> EventBridge -> Lambda -> EventBridge -> SQS -> activity/integration
services -> analytics (SSE live update) -> recommendation.

**5. Continuous delivery (optional).** Set `create_github_oidc_role = true` (+ `terraform_state_bucket`) in
`terraform.tfvars`, apply, then add to the GitHub repository: secret `AWS_DEPLOY_ROLE_ARN` (output
`github_deploy_role_arn`), variables `TF_STATE_BUCKET`, optionally `AWS_REGION` and `TF_VARS` (content of your
`terraform.tfvars`). Pushes to `main` that change deployable code then build, push, apply and sync automatically.
The pipeline role can roll services and the Lambda image but is intentionally not allowed to create new
infrastructure - apply infrastructure changes yourself or add a policy through `additional_policy_arns`.

## 5. Operating the stack

| Task | Command |
|---|---|
| Redeploy without changes | `aws ecs update-service --cluster <cluster> --service <svc> --force-new-deployment` |
| Tail logs | `aws logs tail /ecs/habitloop/user-service --follow` |
| Errors of all services | CloudWatch dashboard `<prefix>-overview` -> *Recent errors* (Logs Insights) |
| Re-run / re-apply DB roles | run the `db_bootstrap_run_task_command` output again (idempotent; re-applies the passwords from Secrets Manager) |
| Rotate a secret | `terraform apply -replace='module.secrets.random_password.internal_api_token' -var image_tag=<tag>` then force-redeploy the consumers (details in `modules/secrets/main.tf`) |
| Inspect dead letters | SQS console -> `<prefix>-<name>-dlq` -> *Start DLQ redrive* once the cause is fixed |
| Replay events | EventBridge -> Archives -> `habitloop-events-archive` -> *Replay* |
| Scale manually | change `desired_count` / `autoscaling_*` variables (Application Auto Scaling owns the live count) |

Secrets live in Terraform state (generated by the `random` / `tls` providers); the state bucket is private,
versioned and encrypted - restrict who may read it.

## 6. Cost notes (us-east-1, approximate, running 24/7)

| Item | ~Cost |
|---|---|
| NAT gateway (1) | USD 33 / month + USD 0.045 per GB processed (`single_nat_gateway = false` doubles it per extra AZ) |
| Application Load Balancer | USD 16 / month + LCUs |
| Fargate: 6 services at 0.25 vCPU / 0.5 GB + web 0.5 vCPU / 1 GB (1 task each) | USD 70-75 / month (`enable_fargate_spot` saves ~70 % of it) |
| RDS `db.t4g.micro` + 20 GB gp3 | USD 14 / month (Multi-AZ doubles it) |
| Interface endpoints (`enable_interface_endpoints = true`: 7 endpoints x 2 AZs) | ~USD 100 / month - off by default, NAT is used instead |
| CloudWatch (Container Insights enhanced, logs, ~50 alarms, dashboard), Secrets Manager (9 secrets), flow logs | USD 15-25 / month |
| DynamoDB on-demand, SQS, EventBridge, Lambda, S3, CloudFront | a few USD for a demo workload |

Expect roughly **USD 5-7 per day** while the stack is up. Run `infra/scripts/destroy.sh` when you are done.

## 7. Teardown

```bash
infra/scripts/destroy.sh            # asks for confirmation; --yes to skip
```

The asset bucket and ECR repositories are emptied automatically, RDS is removed without a final snapshot and
secrets without a recovery window (dev defaults). Set `db_deletion_protection = false` and apply first if you
enabled protection. The state bucket from `bootstrap/` stays; remove it last with `force_destroy = true` + `terraform destroy`.

## 8. Validation without AWS credentials

```bash
cd infra/terraform
terraform fmt -recursive -check
cd environments/dev && terraform init -backend=false && terraform validate
terraform test          # full plan of the whole stack against mocked providers (module wiring, rules.json fan-out, cycles)
```

CI runs the same commands (`.github/workflows/ci.yml`). `.terraform.lock.hcl` is committed so provider versions
are reproducible.

## 9. Known limitations / decisions

* **HTTPS between CloudFront and the ALB needs a domain.** ACM cannot issue a certificate for `*.elb.amazonaws.com`.
  Without `alb_origin_domain_name` (+ `route53_zone_id` or `alb_certificate_arn`) CloudFront talks HTTP to the ALB
  over the AWS network, protected by the prefix-list security group and the secret header. Viewers always use HTTPS.
* **ALB security group opens one port** (80 without a certificate, 443 with one): the CloudFront prefix list counts
  ~55 rules against the default quota of 60 per security group. Request a quota increase and set
  `alb_ingress_ports = [80, 443]` to open both.
* One shared `app-sg` for all tasks (service isolation relies on authentication + the tier NACLs); egress is open at
  the security-group level and narrowed to 443 / 5432 / intra-VPC by the app-tier NACL.
* No AWS WAF, no custom CSP header (SvelteKit's inline scripts need nonces configured in the app).
* Container images are built for `linux/amd64` (`cpu_architecture = "X86_64"`); switch both the variable and
  `PLATFORM` of `push-images.sh` to use Graviton.
* The `db-bootstrap` task runs the unchanged `init-databases.sh` preceded by a small prelude
  (`modules/db-bootstrap/prelude.sh`): on RDS the master user is not a superuser and must be a member of a role before
  it can create a database owned by it.
* Resource names that come from `rules.json` (event bus `habitloop-events`, log group `/aws/events/habitloop`) are
  account-/region-global: one environment per account and region unless you override `event_bus_name`.
* `desired_count` is only the initial value; Application Auto Scaling owns the running count (`ignore_changes`).
* The stack was validated offline (`fmt`, `validate`, mocked `terraform test`); it has not been applied to a real account.

## 10. Screenshots to capture for the cloud deployment documentation

- [ ] **ECS**: cluster -> Services tab with all 7 services `ACTIVE`, desired = running; one service's *Deployments*, *Tasks*, *Configuration* (Service Connect) and *Auto scaling* tabs; Container Insights view
- [ ] **ECR**: repository list (8 repos) and one repository showing the tagged image, scan results, *immutable* setting and lifecycle rules
- [ ] **CloudFront**: distribution *General* (domain name, HTTP/3), *Origins* (S3 with OAC + ALB with custom header), *Behaviors* (immutable / api / default), *Security* (response headers policy)
- [ ] **S3**: frontend bucket (objects under `_app/immutable/`), *Permissions* (block public access ON, OAC-only policy), *Properties* (versioning, encryption)
- [ ] **ALB**: load balancer *Listeners and rules* (path rules + default 403), *Resource map*, target groups with all targets **healthy**; security group inbound rules (CloudFront prefix list)
- [ ] **RDS**: instance *Configuration* (PostgreSQL 17, encrypted, private, Multi-AZ setting), *Connectivity* (data subnets, rds-sg), parameter group (`rds.force_ssl`), CloudWatch log exports
- [ ] **DynamoDB**: both tables (on-demand, TTL `ttl`, point-in-time recovery, encryption) and an item explorer view of `*-analytics`
- [ ] **EventBridge**: bus `habitloop-events`, *Rules* list (11 rules) with a rule's event pattern + target, *Archives*, the `all-events-to-cloudwatch` log group with events
- [ ] **Lambda**: `partner-event-processor` *Configuration* (image, 256 MB, 15 s, env vars, async invocation: 2 retries + DLQ destination), *Monitor* tab (invocations / errors / duration), X-Ray trace
- [ ] **SQS**: queue list (5 consumer queues + 6 DLQs), one queue's *Dead-letter queue* and *Access policy* (events.amazonaws.com)
- [ ] **Secrets Manager**: secret list (`habitloop/dev/...` + the RDS-managed master secret) and an ECS task definition's *secrets* section (valueFrom ARNs, no plain values)
- [ ] **IAM**: a task role and execution role of one service with their least-privilege inline policies
- [ ] **CloudWatch**: the `habitloop-dev-overview` dashboard (all six sections), *Alarms* list in OK state, an alarm's configuration (e.g. queue depth or ALB p95 latency), *Log groups* `/ecs/habitloop/*`, Logs Insights query result, *Metrics* namespace `HabitLoop`
- [ ] **VPC**: VPC resource map, *Subnets* (public / app / data in two AZs), *Route tables* (data tier without internet route), *Network ACLs* per tier, *NAT gateway*, *Endpoints* (S3 / DynamoDB gateway), flow log group
- [ ] **Security groups**: alb-sg, app-sg, rds-sg, endpoints-sg inbound/outbound rules
- [ ] **SNS**: alarm topic with the e-mail subscription confirmed, and a received alarm / task-stopped notification
- [ ] **Application**: the running site on the CloudFront URL (HTTPS lock icon), dashboard page with live updates after a *Simulate* partner event
