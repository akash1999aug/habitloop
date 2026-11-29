# Cloud deployment (AWS)

This document explains how HabitLoop is deployed to AWS, how to verify each part of the deployment, and which
console screenshots document it. The infrastructure is entirely **Terraform**
([infra/terraform](../infra/terraform/README.md)). One script deploys it, and GitHub Actions can take over
continuous delivery.

> **Status.** The Terraform code is complete and validated offline: `terraform fmt -check`, `terraform validate`,
> and `terraform test`, which plans the whole stack against mocked providers. The application images are the
> same ones verified locally. The screenshots below are placeholders: run the deployment in your AWS account,
> then replace each file in `docs/screenshots/aws/` with a console screenshot of the same name. The gallery
> updates automatically.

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
   manifests or the workflow itself), and on manual dispatch.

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

## 4. Deployment evidence (console screenshots)

| # | Service | What the screenshot shows | File |
|---|---|---|---|
| 1 | ECS | cluster services: 7 services ACTIVE, desired = running | `aws-01-ecs-services.png` |
| 2 | ECS | one service: tasks, Service Connect, auto scaling policies | `aws-02-ecs-service-detail.png` |
| 3 | ECR | 8 repositories, tagged image, scan results, immutable tags | `aws-03-ecr.png` |
| 4 | CloudFront | origins (S3 + OAC, ALB + header), behaviors, HTTPS | `aws-04-cloudfront.png` |
| 5 | S3 | `_app/immutable/*` objects, Block Public Access, OAC-only policy | `aws-05-s3.png` |
| 6 | ALB | listener rules (path routing, default 403) | `aws-06-alb.png` |
| 7 | ALB | target groups, all targets healthy | `aws-07-target-groups.png` |
| 8 | RDS | PostgreSQL 17, encrypted, private, rds-sg, force SSL | `aws-08-rds.png` |
| 9 | DynamoDB | both tables: on-demand, TTL, PITR (+ item explorer) | `aws-09-dynamodb.png` |
| 10 | EventBridge | bus `habitloop-events`, 11 rules, targets, archive | `aws-10-eventbridge-rules.png` |
| 11 | Lambda | image config, async retries + DLQ destination, monitoring | `aws-11-lambda.png` |
| 12 | SQS | consumer queues + DLQs, redrive and access policy | `aws-12-sqs.png` |
| 13 | Secrets Manager | `habitloop/dev/*` secrets, task definition `valueFrom` | `aws-13-secrets-manager.png` |
| 14 | IAM | task + execution role of one service (least privilege) | `aws-14-iam.png` |
| 15 | CloudWatch | `habitloop-dev-overview` dashboard | `aws-15-cloudwatch-dashboard.png` |
| 16 | CloudWatch | alarms list, log groups, metric filters | `aws-16-cloudwatch-alarms.png` |
| 17 | VPC | resource map: 3 tiers × 2 AZs, route tables, NACLs, NAT, endpoints | `aws-17-vpc.png` |
| 18 | Security groups | alb-sg (CloudFront prefix list), app-sg, rds-sg | `aws-18-security-groups.png` |
| 19 | Application | HabitLoop on the CloudFront HTTPS URL, live dashboard update | `aws-19-app-on-cloudfront.png` |

### Gallery

![ECS services](screenshots/aws/aws-01-ecs-services.png)
![ECS service detail](screenshots/aws/aws-02-ecs-service-detail.png)
![ECR](screenshots/aws/aws-03-ecr.png)
![CloudFront](screenshots/aws/aws-04-cloudfront.png)
![S3](screenshots/aws/aws-05-s3.png)
![ALB rules](screenshots/aws/aws-06-alb.png)
![Target groups](screenshots/aws/aws-07-target-groups.png)
![RDS](screenshots/aws/aws-08-rds.png)
![DynamoDB](screenshots/aws/aws-09-dynamodb.png)
![EventBridge rules](screenshots/aws/aws-10-eventbridge-rules.png)
![Lambda](screenshots/aws/aws-11-lambda.png)
![SQS](screenshots/aws/aws-12-sqs.png)
![Secrets Manager](screenshots/aws/aws-13-secrets-manager.png)
![IAM](screenshots/aws/aws-14-iam.png)
![CloudWatch dashboard](screenshots/aws/aws-15-cloudwatch-dashboard.png)
![CloudWatch alarms](screenshots/aws/aws-16-cloudwatch-alarms.png)
![VPC](screenshots/aws/aws-17-vpc.png)
![Security groups](screenshots/aws/aws-18-security-groups.png)
![App on CloudFront](screenshots/aws/aws-19-app-on-cloudfront.png)

## 5. Security checklist (as deployed)

- [x] Only CloudFront is publicly reachable. The ALB accepts CloudFront's origin-facing prefix list plus a secret header; ECS tasks and RDS sit in private subnets.
- [x] The data tier has no route to the internet. RDS accepts 5432 only from the application security group, and SSL is enforced.
- [x] Secrets live only in Secrets Manager and are injected at task start. No secrets are in images or task definition plaintext.
- [x] One IAM task role per service, scoped to its own queue, table and the event bus. Execution roles can read only that service's secrets.
- [x] Encryption at rest everywhere (RDS, DynamoDB, S3, SQS, ECR) and TLS in transit.
- [x] ECR scan on push. Immutable image tags tie each deployment to a git SHA.
- [x] Alarms on authentication failures, webhook signature failures, 5XX responses, latency, queue depth, DLQs and task restarts.
