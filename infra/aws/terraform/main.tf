# RestaurantOS — AWS ap-south-1 (Mumbai) Production Infrastructure (Terraform)
# NOTE: No secrets are stored in this file. All credentials are injected via AWS Secrets Manager
# after explicit owner budget and AWS account authorization.

terraform {
  required_version = ">= 1.7.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.60"
    }
  }
}

provider "aws" {
  region = var.aws_region
  default_tags {
    tags = {
      Project     = "RestaurantOS"
      Environment = var.environment
      ManagedBy   = "Terraform"
    }
  }
}

# ---- Networking (VPC + Public ALB Subnets + Private DB/Redis/App Subnets) ----
resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_hostnames = true
  enable_dns_support   = true
}

resource "aws_subnet" "public_a" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = "10.20.1.0/24"
  availability_zone       = "${var.aws_region}a"
  map_public_ip_on_launch = true
}

resource "aws_subnet" "public_b" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = "10.20.2.0/24"
  availability_zone       = "${var.aws_region}b"
  map_public_ip_on_launch = true
}

resource "aws_subnet" "private_a" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.20.11.0/24"
  availability_zone = "${var.aws_region}a"
}

resource "aws_subnet" "private_b" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.20.12.0/24"
  availability_zone = "${var.aws_region}b"
}

# ---- Security Groups (Least-Privilege: DB & Redis Private Only) ----
resource "aws_security_group" "alb_sg" {
  name        = "restaurantos-${var.environment}-alb-sg"
  description = "HTTPS/HTTP ingress for ALB"
  vpc_id      = aws_vpc.main.id

  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "app_sg" {
  name        = "restaurantos-${var.environment}-app-sg"
  description = "ECS Fargate services (API/Web/Admin)"
  vpc_id      = aws_vpc.main.id

  ingress {
    from_port       = 3000
    to_port         = 4000
    protocol        = "tcp"
    security_groups = [aws_security_group.alb_sg.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "data_sg" {
  name        = "restaurantos-${var.environment}-data-sg"
  description = "Private RDS PostgreSQL 16 & ElastiCache Redis 7 — app_sg only"
  vpc_id      = aws_vpc.main.id

  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.app_sg.id]
  }
  ingress {
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [aws_security_group.app_sg.id]
  }
}

# ---- RDS PostgreSQL 16 (Private, Encrypted, Automated 14-day PITR Backups) ----
resource "aws_db_subnet_group" "postgres" {
  name       = "restaurantos-${var.environment}-pg-subnets"
  subnet_ids = [aws_subnet.private_a.id, aws_subnet.private_b.id]
}

resource "aws_db_instance" "postgres" {
  identifier                  = "restaurantos-${var.environment}-pg16"
  engine                      = "postgres"
  engine_version              = "16.4"
  instance_class              = var.db_instance_class
  allocated_storage           = 50
  max_allocated_storage       = 200
  storage_encrypted           = true
  db_name                     = "restaurantos"
  username                    = "restaurantos_admin"
  manage_master_user_password = true # Stored & rotated automatically in AWS Secrets Manager
  publicly_accessible         = false
  multi_az                    = var.environment == "production"
  db_subnet_group_name        = aws_db_subnet_group.postgres.name
  vpc_security_group_ids      = [aws_security_group.data_sg.id]
  backup_retention_period     = 14
  deletion_protection         = var.environment == "production"
  skip_final_snapshot         = var.environment != "production"
}

# ---- ElastiCache Redis 7 (Private, In-Transit TLS for Socket.IO Horizontal Scaling) ----
resource "aws_elasticache_subnet_group" "redis" {
  name       = "restaurantos-${var.environment}-redis-subnets"
  subnet_ids = [aws_subnet.private_a.id, aws_subnet.private_b.id]
}

resource "aws_elasticache_replication_group" "redis" {
  replication_group_id       = "restaurantos-${var.environment}-redis"
  description                = "RestaurantOS Redis 7 for Socket.IO horizontal scaling & rate limiting"
  engine                     = "redis"
  engine_version             = "7.1"
  node_type                  = var.redis_node_type
  num_cache_clusters         = var.environment == "production" ? 2 : 1
  parameter_group_name       = "default.redis7"
  port                       = 6379
  subnet_group_name          = aws_elasticache_subnet_group.redis.name
  security_group_ids         = [aws_security_group.data_sg.id]
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  automatic_failover_enabled = var.environment == "production"
}

# ---- S3 Private Storage (Encrypted Backups, Menu Images & Generated PDFs) ----
resource "aws_s3_bucket" "assets" {
  bucket_prefix = "restaurantos-${var.environment}-assets-"
}

resource "aws_s3_bucket_public_access_block" "assets" {
  bucket                  = aws_s3_bucket.assets.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# ---- ECS Fargate Cluster & CloudWatch Log Groups ----
resource "aws_ecs_cluster" "main" {
  name = "restaurantos-${var.environment}"
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/ecs/restaurantos-${var.environment}/api"
  retention_in_days = 30
}

resource "aws_cloudwatch_log_group" "web" {
  name              = "/ecs/restaurantos-${var.environment}/web"
  retention_in_days = 30
}
