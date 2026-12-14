variable "aws_region" {
  description = "Primary AWS region (Mumbai)"
  type        = string
  default     = "ap-south-1"
}

variable "environment" {
  description = "Deployment environment (staging or production)"
  type        = string
  default     = "staging"
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

variable "db_instance_class" {
  description = "Cost-optimized RDS instance class for pilot; scale up as tenant count grows"
  type        = string
  default     = "db.t4g.small"
}

variable "redis_node_type" {
  description = "ElastiCache Redis 7 node type"
  type        = string
  default     = "cache.t4g.micro"
}
