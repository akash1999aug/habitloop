# Cloud deployment (AWS)

This document explains how HabitLoop is deployed to AWS, how to verify each part of the deployment, and what
evidence documents it. The infrastructure is entirely **Terraform**
([infra/terraform](../infra/terraform/README.md)). One script deploys it, and GitHub Actions can take over
continuous delivery.

> **Status.** The Terraform code is complete and validated offline (`terraform fmt -check`, `terraform validate`
> and `terraform test`, which plans the whole stack against mocked providers), but it has **not yet been applied to
> an AWS account**. Section 4 therefore shows real screenshots of what was verified: the local equivalent of the
> stack (the same container images and event routing, with stand-ins for the managed services) and the Terraform
> checks. AWS console screenshots can be added after a real deployment
> ([checklist](../infra/terraform/README.md#10-screenshots-to-capture-for-the-cloud-deployment-documentation)).

## 1. What gets deployed

![Network architecture](diagrams/network-architecture.png)

| Layer | AWS resources |
|---|---|
| Edge | CloudFront distribution (HTTPS, HTTP/2+3, security headers) with two origins: a private **S3** bucket for the SvelteKit static assets (Origin Access Control) and the **ALB** for SSR pages, form actions, the `/stream` SSE endpoint and `/api/*`. The ALB origin is protected by a secret `X-Origin-Verify` header. |
| Network | VPC `10.20.0.0/16` across 2 AZs: **public** subnets (ALB, NAT), **application** subnets (ECS tasks), **data** subnets (RDS, no internet route). NACL per tier, flow logs, gateway endpoints for S3 and DynamoDB, optional interface endpoints. |
| Compute | **ECS on Fargate**, 7 services (web plus 6 microservices). ECS Service Connect (`habitloop.local`) for service-to-service calls; deployment circuit breaker with rollback; auto scaling on CPU and memory, plus **SQS queue depth** for analytics and recommendation. |
| Registry | **ECR**: 8 private repositories (7 services plus the Lambda), scan on push, immutable tags, lifecycle policies. |
| Data | **RDS PostgreSQL 17** (encrypted, `rds.force_ssl`, managed master secret, one database and one least-privilege role per service, created by the one-off `db-bootstrap` ECS task). **DynamoDB** `habitloop-dev-analytics` and `habitloop-dev-recommendations` (on-demand, TTL, point-in-time recovery). |
| Events | **EventBridge** bus `habitloop-events` with rules generated from [`infra/events/rules.json`](../infra/events/rules.json) (the same file the local emulator uses), an archive for replay, and a catch-all audit log group. **Lambda** `partner-event-processor` (container image, 2 async retries, on-failure DLQ). **SQS**: one queue and one DLQ per consuming service. |
| Security | **Secrets Manager** (JWT signing key, internal service token, integration encryption key, per-service DB users), **IAM** task, execution and Lambda roles with least privilege, security groups (ALB: CloudFront prefix list only; app; RDS: 5432 from app only), TLS everywhere. |
| Observability | **CloudWatch** log groups per service; metric filters on the JSON logs (auth failures, event-processing failures, webhook signature failures, upstream errors, service errors); about 50 alarms (ALB 5XX and p95 latency, unhealthy hosts, running tasks, task stops/restarts, queue depth and age, DLQ messages, Lambda errors/throttles/duration, RDS, DynamoDB throttles) → **SNS**; one dashboard. |
| Delivery | GitHub Actions: CI builds, tests and type-checks, validates Terraform and builds all 8 images. CD (OIDC role, no stored keys) pushes images, applies Terraform, syncs assets to S3 and invalidates CloudFront. |

## 2. Prerequisites

- An AWS account and credentials with admin rights for the first deployment (`aws sts get-caller-identity` works).
- AWS CLI v2, Terraform ≥ 1.10 (validated with 1.17.2), Docker with buildx, Node.js 24, Git Bash or a POSIX shell.
- Optional: a Route 53 hosted zone for a custom domain. Certificates are then issued automatically and the CloudFront → ALB hop also uses HTTPS.
- Rough cost while running (us-east-1): about USD 5–7 per day, mostly NAT gateway, ALB, Fargate tasks and RDS (see the cost table in the [Terraform README](../infra/terraform/README.md)). Tear down with `infra/scripts/destroy.sh`.

## 3. Deploy step by step

All commands run from the repository root.

```bash
# 1. Remote state bucket (once per account)
terraform -chdir=infra/terraform/bootstrap init
terraform -chdir=infra/terraform/bootstrap apply
terraform -chdir=infra/terraform/bootstrap output -raw backend_hcl > infra/terraform/environments/dev/backend.hcl

# 2. Environment settings
cp infra/terraform/environments/dev/terraform.tfvars.example infra/terraform/environments/dev/terraform.tfvars
#    set alarm_email (SNS), optionally domain_name + route53_zone_id, sizing, desired counts

# 3. Deploy
infra/scripts/deploy.sh --auto-approve
```

`deploy.sh` runs these phases:

| Phase | Command (inside the script) | Result |
|---|---|---|
| 1 | `terraform apply -target=module.ecr` | ECR repositories exist |
| 2 | `infra/scripts/push-images.sh` | 8 images built from the repo root and pushed with the git SHA tag |
| 3 | `terraform apply -var image_tag=<sha>` | the full stack (about 10–15 minutes; CloudFront and RDS are the slowest) |
| 4 | runs the `db-bootstrap` ECS task and waits | databases and least-privilege roles created on RDS |
| 5 | `aws ecs update-service --force-new-deployment` for each service | services restart, run their migrations and become healthy |
| 6 | builds the web app, `aws s3 sync build/client`, CloudFront invalidation | static assets served from S3 through CloudFront |
| 7 | smoke test (prints the status codes) | `GET /` → 303 (redirect to `/onboarding`), `GET /onboarding` → 200 |

### Verify

```bash
APP=$(terraform -chdir=infra/terraform/environments/dev output -raw app_url)
curl -sI "$APP/onboarding"                                              # 200 - SSR via CloudFront → ALB → web ("/" answers 303 → /onboarding)
curl -s -o /dev/null -w '%{http_code}\n' "$APP/api/recommendations"    # 401 - routed to recommendation-service
curl -m 8 -s -o /dev/null -w '%{http_code}\n' "http://$(terraform -chdir=infra/terraform/environments/dev output -raw alb_dns_name)/"   # times out: only CloudFront may reach the ALB

# full API walkthrough against AWS (creates its own tenant)
npx newman run docs/api/HabitLoop.postman_collection.json --env-var baseUrl="$APP"
```

Then open `$APP` in a browser and follow the [user walkthrough](walkthrough.md). Use the Postman AWS
environment, or run `docker compose --profile seed run --rm --no-deps -e API_BASE_URL=$APP seed`, to load the demo
community into AWS (`--no-deps` keeps the local stack from starting).

### Continuous delivery (optional)

1. Set `create_github_oidc_role = true` and `terraform_state_bucket` in `terraform.tfvars`, then run `terraform apply`.
2. In the GitHub repository settings, add:
   - the secret `AWS_DEPLOY_ROLE_ARN` (from the output `github_deploy_role_arn`)
   - the variables `TF_STATE_BUCKET`, `AWS_REGION` (optional) and `TF_VARS` (your `terraform.tfvars`)
3. From then on, `.github/workflows/deploy.yml` builds, pushes, applies and syncs on every push to `main` that changes
   deployable code (services, Lambda, frontend, packages, Terraform, event rules, the Postgres init script, the npm
   manifests or the workflow itself), and on manual dispatch. Until `TF_STATE_BUCKET` is set, its jobs are skipped.

### Operations

- **Logs:** CloudWatch → Log groups `/ecs/habitloop/<service>` and `/aws/lambda/habitloop-dev-partner-event-processor`. Logs Insights: `fields @timestamp, service, msg, event, requestId | filter level = "error"`.
- **Trace a request across services:** filter by `requestId`, which is propagated through HTTP calls and events.
- **Replay events:** EventBridge archive → *Start replay*. Consumers are idempotent.
- **Dead letters:** an alarm fires on any DLQ message. Inspect it in SQS and redrive it once fixed.
- **Rollback:** the ECS deployment circuit breaker rolls back automatically. To roll back by hand, re-run `deploy.sh` with an older `IMAGE_TAG`.
- **Client addresses (login throttling):** CloudFront and the ALB each append to `X-Forwarded-For`, so the services
  trust exactly two proxy hops (`TRUST_PROXY_HOPS=2`) and the web BFF reads the second entry from the right
  (`XFF_DEPTH=2`) and forwards it to the User Service. If you change the proxy chain (another CDN or proxy in front),
  adjust both values, then check that the `client` field of `auth.login_failed` warnings shows real viewer addresses
  (not a CloudFront or ALB address, and not a value you put into a spoofed `X-Forwarded-For` header).
- **API docs:** Swagger UI (`/api/<service>/docs`) is enabled in this demo environment. Set `enable_api_docs = false`
  in `terraform.tfvars` (it drives `SWAGGER_ENABLED`) to hide it in production, together with `enable_demo_tools = false`.
- **Teardown:** `infra/scripts/destroy.sh`.

## 4. Deployment evidence

All screenshots in this section are real, but **none of them is an AWS Console view: no AWS resources were created**.
They were captured on 2026-11-29 from a clean export of the repository running with `docker compose up --build`
(demo seed and a Newman run applied), and from the Terraform code that deploys the AWS stack. Each one is mapped to
the AWS service it stands in for.

- Rows 1, 2, 5, 6 and 13 are raw command output shown under the exact command.
- Rows 3, 7, 9, 11 and 14 are tables built by small helper scripts: HTTP requests, AWS SDK queries against the local
  stand-ins, the emulator's event log and the `.tf` files.
- Rows 8, 10 and 12 combine a raw command with such a table (`rules.json`, or JSON log lines with key fields shown).
- Row 4 is a browser screenshot.
- The first line of each capture says what was queried.

The gateway was published on port 18080, and the other host ports were moved too, because 8080 was already taken on
the capture machine (`GATEWAY_PORT`, `POSTGRES_PORT`, ... in `.env`).

| # | AWS service (Terraform module) | Local evidence | Screenshot |
|---|---|---|---|
| 1 | ECS on Fargate (`ecs-cluster`, `ecs-service`) | 13 containers. The 7 that run as ECS services on AWS (web and 6 microservices) use the same images; the rest stand in for ALB, RDS, DynamoDB, SQS, EventBridge and Lambda. Every container that defines a health check is healthy | [local-01](screenshots/deployment/local-01-services.png) |
| 2 | ECR (`ecr`) | the 8 images `push-images.sh` builds and pushes (6 services, web, Lambda), here tagged `local` instead of the git SHA | [local-02](screenshots/deployment/local-02-images.png) |
| 3 | ALB path rules (`alb`, `ecs-service`) | nginx gateway with the same `/api/<service>` path rules. Internal routes are never forwarded: nginx answers 404, and on AWS no ALB rule matches them, so the default action returns 403 | [local-03](screenshots/deployment/local-03-gateway-routing.png) |
| 4 | ALB rule → Recommendation Service | its Swagger UI loaded through the gateway at localhost:18080; the Servers list shows the documented default, 8080 | [local-04](screenshots/deployment/local-04-swagger-recommendations.png) |
| 5 | RDS PostgreSQL 17 (`data`, `db-bootstrap`) | one database and one role per Postgres-backed service (user, activity, challenge, integration; analytics and recommendation use DynamoDB). Each role is non-superuser without BYPASSRLS, and only the owner has CONNECT. The same init script runs in the db-bootstrap task | [local-05](screenshots/deployment/local-05-postgres-databases-roles.png) |
| 6 | RDS: tenant isolation | forced row-level security on the Activity Service tables. As the service's own role, a query sees 0 rows without a tenant, 19 for one tenant and 3 for another | [local-06](screenshots/deployment/local-06-postgres-rls.png) |
| 7 | DynamoDB (`data`) | DynamoDB Local with the same key schema, TTL attribute and on-demand billing as the Terraform tables (named `habitloop-dev-*` on AWS); items by type and one user summary item | [local-07](screenshots/deployment/local-07-dynamodb.png) |
| 8 | EventBridge rules (`messaging`) | the emulator loaded the 10 local rules of `infra/events/rules.json`. Terraform turns the same file into the 11 AWS rules (one is AWS-only) | [local-08](screenshots/deployment/local-08-eventbridge-rules.png) |
| 9 | EventBridge deliveries | event log of the emulator: matched rules and delivered targets, with 0 failed deliveries among the 200 most recent events. Only ActivityLogged events with a challengeId match `challenge-checkins-to-challenge` | [local-09](screenshots/deployment/local-09-eventbridge-events.png) |
| 10 | Lambda (`lambda`) | the partner-event-processor image on the AWS Lambda Runtime Interface Emulator: invocation records, the events it normalised, and the emulator's successful invocations. The emulator does not enforce memory; on AWS the function has 256 MB and a 15 s timeout | [local-10](screenshots/deployment/local-10-lambda.png) |
| 11 | SQS and DLQs (`messaging`) | ElasticMQ: 5 consumer queues and 6 DLQs, redrive after 5 receives, no message left in any queue | [local-11](screenshots/deployment/local-11-sqs.png) |
| 12 | CloudWatch Logs (`ecs-service`, `observability`) | structured JSON logs of all services: one request id followed from the Activity Service, through EventBridge and SQS, to the Challenge, Analytics and Recommendation services | [local-12](screenshots/deployment/local-12-request-trace.png) |
| 13 | Whole stack (all modules) | `terraform fmt`, `validate` and the plan tests. Among other things they check 7 ECS services, 8 ECR repositories, 11 EventBridge rules from `rules.json`, 5 consumer queues, two subnets per tier, HTTPS on the ALB with a domain, and each service's environment and Secrets Manager secrets | [iac-13](screenshots/deployment/iac-13-terraform-checks.png) |
| 14 | Whole stack (all modules) | the 158 resource blocks declared per module (the separate bootstrap stack for the state bucket is not included) | [iac-14](screenshots/deployment/iac-14-terraform-inventory.png) |

Some services have no meaningful local stand-in. They are evidenced only by the Terraform code, which
`terraform validate` accepts and the plan tests plan without errors, and by the inventory in row 14:
- CloudFront and S3 (`frontend`). Locally the gateway serves the web app; see the [walkthrough screenshots](walkthrough.md).
- The VPC with its NACLs, security groups and endpoints (`network`, `security`, `vpc-endpoints`); see the
  [network diagram](diagrams/network-architecture.png).
- Secrets Manager and IAM (`secrets`, `ecs-service`). Locally, secrets come from `.env`.
- The CloudWatch dashboard, alarms and SNS (`observability`).

### Gallery

**1. Local Docker Compose stack:** 13 containers, all up; every container with a health check is healthy.
![Docker Compose stack](screenshots/deployment/local-01-services.png)

**2. Local images:** the 8 images `push-images.sh` pushes to ECR.
![Images](screenshots/deployment/local-02-images.png)

**3. Local nginx gateway (ALB path-rule equivalent):** real requests; the OpenAPI title shows which service answered.
![Gateway routing](screenshots/deployment/local-03-gateway-routing.png)

**4. Recommendation Service API through the gateway:** its Swagger UI.
![Recommendation Service Swagger UI](screenshots/deployment/local-04-swagger-recommendations.png)

**5. Local PostgreSQL 17 (RDS equivalent):** one database and one least-privilege role per Postgres-backed service.
![Databases and roles](screenshots/deployment/local-05-postgres-databases-roles.png)

**6. Tenant isolation:** row-level security policies and their effect as the service's own role.
![Row-level security](screenshots/deployment/local-06-postgres-rls.png)

**7. DynamoDB Local:** tables, TTL, items by type and one analytics summary item.
![DynamoDB Local](screenshots/deployment/local-07-dynamodb.png)

**8. EventBridge emulator: rules:** loaded from `infra/events/rules.json`, including the challenge check-in filter.
![EventBridge emulator rules](screenshots/deployment/local-08-eventbridge-rules.png)

**9. EventBridge emulator: deliveries:** recent events with their matched rules and delivery results.
![EventBridge emulator events](screenshots/deployment/local-09-eventbridge-events.png)

**10. Lambda Runtime Interface Emulator:** partner-event-processor invocations, the normalised events and the emulator's invocations of the function.
![Lambda Runtime Interface Emulator](screenshots/deployment/local-10-lambda.png)

**11. ElasticMQ (SQS equivalent):** queues and dead-letter queues with their redrive policy.
![ElasticMQ queues](screenshots/deployment/local-11-sqs.png)

**12. Local JSON logs (CloudWatch Logs equivalent):** one request id across four services.
![Request trace](screenshots/deployment/local-12-request-trace.png)

**13. Terraform checks:** formatting, validation and whole-stack plan tests.
![Terraform checks](screenshots/deployment/iac-13-terraform-checks.png)

**14. Terraform inventory:** resources declared per module.
![Terraform inventory](screenshots/deployment/iac-14-terraform-inventory.png)

### After a real AWS deployment

Run `infra/scripts/deploy.sh` (section 3). Then capture every console screenshot listed in
[infra/terraform/README.md §10](../infra/terraform/README.md#10-screenshots-to-capture-for-the-cloud-deployment-documentation):
ECS, ECR, CloudFront, S3, ALB, RDS, DynamoDB, EventBridge, Lambda, SQS, Secrets Manager, IAM, CloudWatch, VPC,
security groups, SNS and the running application on the CloudFront URL. Add them to this section.

## 5. Security checklist (Terraform configuration)

Implemented in the Terraform code and planned by `terraform test`; not yet observed on a live account.

- [x] Only CloudFront is publicly reachable. The ALB accepts CloudFront's origin-facing prefix list plus a secret header; ECS tasks and RDS sit in private subnets.
- [x] The data tier has no route to the internet. RDS accepts 5432 only from the application security group, and SSL is enforced.
- [x] Secrets live only in Secrets Manager and are injected at task start. No secrets are in images or task definition plaintext.
- [x] One IAM task role per service, scoped to its own queue, table and the event bus. Execution roles can read only that service's secrets.
- [x] Encryption at rest everywhere (RDS, DynamoDB, S3, SQS, ECR) and TLS in transit.
- [x] ECR scan on push. Immutable image tags tie each deployment to a git SHA.
- [x] Alarms on authentication failures, webhook signature failures, 5XX responses, latency, queue depth, DLQs and task restarts.
