# RestaurantOS — AWS `ap-south-1` Production Deployment & Rollback Runbook

**Status:** Infrastructure-as-Code & Production Dockerfiles **IMPLEMENTED** — **WAITING_FOR_OWNER_AUTHORIZATION & AWS CREDENTIALS** before provisioning paid cloud resources.

## 1. AWS `ap-south-1` (Mumbai) Production Architecture
Defined in `infra/aws/terraform/{main.tf,variables.tf}`:
- **VPC & Networking:** Public subnets (`ap-south-1a`, `ap-south-1b`) for HTTPS ALB only; private subnets for ECS Fargate (`api`, `web`, `admin`), RDS PostgreSQL 16, and ElastiCache Redis 7. Zero public database or Redis exposure.
- **Database:** Amazon RDS PostgreSQL 16.4 (`db.t4g.small` pilot, encrypted at rest, Multi-AZ in production, 14-day automated PITR backups, `deletion_protection = true`, master credentials managed in AWS Secrets Manager). Non-superuser `restaurantos_app` role (`NOBYPASSRLS`) used exclusively by the API runtime.
- **Redis Horizontal Scaling:** Amazon ElastiCache Redis 7 (`cache.t4g.micro`, in-transit TLS + at-rest encryption) backing `@socket.io/redis-adapter` and distributed rate limiting across multiple API instances.
- **Compute:** ECS Fargate containers built from multi-stage non-root Dockerfiles (`infra/docker/api.Dockerfile`, `web.Dockerfile`, `admin.Dockerfile`) with built-in `/api/v1/health/live` & `/api/v1/health/ready` probes.
- **Storage & Observability:** Private S3 bucket (`block_public_acls = true`) for assets/backups + CloudWatch Log Groups (30-day retention) + Container Insights.

## 2. Initial Monthly Cost Estimate (CHAPTER Pilot — `ap-south-1`)
*(Estimate only — actual AWS spend depends on usage and requires explicit owner approval)*
- RDS PostgreSQL 16 (`db.t4g.small`, Single-AZ staging / Multi-AZ prod): ~\$28–\$56/mo
- ElastiCache Redis 7 (`cache.t4g.micro`): ~\$14–\$28/mo
- ECS Fargate (API + Web + Admin right-sized tasks): ~\$35–\$60/mo
- ALB + Route53 + CloudWatch + S3: ~\$22–\$30/mo
- **Estimated Total:** ~\$100–\$175/month (optimize further during pilot with Single-AZ staging and reserved instances once stable).

## 3. Production Deployment Procedure
1. Provision secrets in AWS Secrets Manager following `infra/env/.env.production.example`.
2. Initialize & apply Terraform (`terraform init && terraform plan -var="environment=production"` → review → `terraform apply`).
3. Build & push container images (`api`, `web`, `admin`) tagged with exact Git SHA to Amazon ECR.
4. Run `prisma migrate deploy` as a one-off ECS task using `DATABASE_ADMIN_URL` (verify `restaurantos_app` has `rolsuper=f, rolbypassrls=f`).
5. Deploy ECS service rolling update; verify `GET /api/v1/health/ready` returns HTTP 200 with `database: UP` and `redis: UP`.

## 4. Rollback Procedure
- **Application Rollback:** Update ECS service to the previous known-good task definition revision (immutable SHA-tagged ECR image). Zero downtime via ALB health checks.
- **Database Rollback:** Forward-fix preferred for additive migrations; if destructive recovery is ever required, restore from the pre-deploy RDS snapshot or PITR timestamp per `docs/DISASTER_RECOVERY.md`.
